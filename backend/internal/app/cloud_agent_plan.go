package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strings"

	"yingce/backend/internal/model"
)

type cloudAgentPlanItem struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Status string `json:"status"`
}

func cloudAgentPendingPlanItems(plan []cloudAgentPlanItem) []string {
	pending := make([]string, 0, len(plan))
	for _, item := range plan {
		if item.Status != "done" {
			pending = append(pending, item.Title)
		}
	}
	return pending
}

const cloudAgentPlanBlockMarker = "\n\n## 本轮待办清单\n\n"

func stripCloudAgentPlanBlock(system string) string {
	if i := strings.Index(system, cloudAgentPlanBlockMarker); i >= 0 {
		return system[:i]
	}
	return system
}

func isCloudAgentRuntimeContextMessage(message map[string]any) bool {
	if stringField(message, "role") != "user" {
		return false
	}
	return stringField(message, cloudAgentContextSourceKey) == "runtime"
}

func stripCloudAgentRuntimeContext(messages []map[string]any) []map[string]any {
	if len(messages) == 0 || !isCloudAgentRuntimeContextMessage(messages[len(messages)-1]) {
		return messages
	}
	var context cloudAgentRuntimeContext
	content := strings.TrimPrefix(stringField(messages[len(messages)-1], "content"), cloudAgentRuntimeContextMarker)
	if json.Unmarshal([]byte(content), &context) != nil || context.Kind != cloudAgentContextPlan {
		return messages
	}
	return messages[:len(messages)-1]
}

func attachCloudAgentPlan(canonical *canonicalAgentRequest, plan []cloudAgentPlanItem) {
	if canonical == nil {
		return
	}
	canonical.SystemPrompt = stripCloudAgentPlanBlock(canonical.SystemPrompt)
	canonical.Messages = stripCloudAgentRuntimeContext(canonical.Messages)
	if len(plan) == 0 {
		return
	}
	canonical.Messages = append(slices.Clone(canonical.Messages), cloudAgentRuntimeMessage(cloudAgentRuntimeContext{Kind: cloudAgentContextPlan, Items: plan}))
}

// 即使模型只回复正文，也不能把尚未提交计划的手动计划轮标为成功。
func cloudAgentRequirePlan(run *model.CloudAgentExecution, state *cloudAgentRuntime, pi bool) bool {
	if !state.Request.PlanMode || len(state.Plan) > 0 || state.PendingConfirmationFingerprint != "" {
		return false
	}
	if state.ActionNudged || cloudAgentStepBudgetExhausted(state) {
		run.Status, run.FailureMessage = "failed", "未提交执行计划，请重试本轮"
		state.event(run.ID, "run_failed", map[string]any{"text": run.FailureMessage, "reason": "plan_missing"})
		return true
	}
	state.ActionNudged = true
	const title = "请先调用 plan_update 提交执行计划，等待用户确认"
	if pi {
		state.PiResumePrompt = cloudAgentPiPlanNudgePrompt(state, title)
	} else {
		state.Canonical.Messages = append(state.Canonical.Messages, cloudAgentPlanNudgeMessage(state, title))
	}
	return true
}

func cloudAgentPlanNudgeMessage(state *cloudAgentRuntime, pendingTitle string) map[string]any {
	return cloudAgentRuntimeMessage(cloudAgentRuntimeContext{
		Kind: cloudAgentContextPendingPlan, PendingTitle: pendingTitle,
		LatestUserMessage: cloudAgentLatestUserInstruction(state.Canonical.Messages),
	})
}

// cloudAgentPiPlanNudgePrompt 是 Pi 完成闸的待办催办续跑提示词。Pi 会话投影不保留
// 消息来源标记，审批恢复提示词也以 user 角色进入历史，所以本轮用户要求取运行请求本身。
func cloudAgentPiPlanNudgePrompt(state *cloudAgentRuntime, pendingTitle string) string {
	return stringField(cloudAgentRuntimeMessage(cloudAgentRuntimeContext{
		Kind: cloudAgentContextPendingPlan, PendingTitle: pendingTitle,
		LatestUserMessage: state.Request.Prompt,
	}), "content")
}

// cloudAgentPiResumePromptNudgesPlan 判断恢复提示词是否为完成闸写下的待办催办。
func cloudAgentPiResumePromptNudgesPlan(state *cloudAgentRuntime) bool {
	if state == nil || !state.ActionNudged || !strings.HasPrefix(state.PiResumePrompt, cloudAgentRuntimeContextMarker) {
		return false
	}
	var context cloudAgentRuntimeContext
	if json.Unmarshal([]byte(strings.TrimPrefix(state.PiResumePrompt, cloudAgentRuntimeContextMarker)), &context) != nil {
		return false
	}
	return context.Kind == cloudAgentContextPendingPlan
}

func cloudAgentPlanApprovalPreview(state *cloudAgentRuntime, call cloudAgentCall) (cloudAgentApprovalPreview, bool) {
	if state.Approval != nil || len(state.Plan) != 0 || (!state.Request.PlanMode && state.Request.PermissionMode != "request_approval") {
		return cloudAgentApprovalPreview{}, false
	}
	var args struct {
		Items []cloudAgentPlanItem `json:"items"`
	}
	if err := decodeCloudAgentJSONObject(call.Function.Arguments, &args); err != nil {
		return cloudAgentApprovalPreview{}, false
	}
	items := make([]cloudAgentApprovalPreviewItem, 0, len(args.Items))
	for _, entry := range args.Items {
		title := strings.TrimSpace(entry.Title)
		if title == "" {
			continue
		}
		items = append(items, cloudAgentApprovalPreviewItem{Operation: "plan_step", Summary: truncateRunes(title, 240)})
	}
	if len(items) == 0 || len(items) < 2 && !state.Request.PlanMode {
		return cloudAgentApprovalPreview{}, false
	}
	return cloudAgentApprovalPreview{
		Kind:        "plan",
		Title:       "确认执行计划",
		Description: fmt.Sprintf("本轮计划共 %d 步。确认后按当前权限执行，拒绝则结束本轮。", len(items)),
		Items:       items,
	}, true
}

func cloudAgentApplyPlanUpdate(state *cloudAgentRuntime, call cloudAgentCall) (any, error) {
	var args struct {
		Items []cloudAgentPlanItem `json:"items"`
	}
	if err := decodeCloudAgentJSONObject(call.Function.Arguments, &args); err != nil {
		return nil, BadAuthRequest("工具参数必须是只含支持字段的JSON对象")
	}
	if len(args.Items) > 20 {
		return nil, BadAuthRequest("待办清单最多 20 项")
	}
	firstPlan := state.Request.PlanMode && len(state.Plan) == 0
	if firstPlan && (len(args.Items) == 0 || state.Approval == nil || state.Approval.Decision != "approve") {
		return nil, BadAuthRequest("请先提交非空执行计划并等待用户确认")
	}
	seen := map[string]bool{}
	for i := range args.Items {
		args.Items[i].ID = strings.TrimSpace(args.Items[i].ID)
		args.Items[i].Title = strings.TrimSpace(args.Items[i].Title)
		if args.Items[i].ID == "" || args.Items[i].Title == "" {
			return nil, BadAuthRequest("待办的 id 和 title 不能为空")
		}
		if seen[args.Items[i].ID] {
			return nil, BadAuthRequest("待办 id 重复：" + args.Items[i].ID)
		}
		seen[args.Items[i].ID] = true
		if firstPlan {
			args.Items[i].Status = "pending"
		}
		switch args.Items[i].Status {
		case "pending", "doing", "done":
		default:
			args.Items[i].Status = "pending"
		}
	}
	if state.Request.GoalMode {
		old := make(map[string]string, len(state.Plan))
		for _, item := range state.Plan {
			old[item.ID] = item.Status
			if cloudAgentContainsString(state.Goal.RemovableIDs, item.ID) {
				if seen[item.ID] {
					return nil, BadAuthRequest("请移除用户已取消的验收项：" + item.ID)
				}
			} else if !seen[item.ID] {
				return nil, BadAuthRequest("目标清单不能删除已有验收项，请保留原 id 并更新状态：" + item.ID)
			}
		}
		state.Goal.bindActions(&state.Request, old, args.Items)
		state.Goal.RemovableIDs = nil
		for _, item := range args.Items {
			if status, exists := old[item.ID]; !exists || status == "done" && item.Status != "done" {
				state.Goal.NeedsRevision = false
				break
			}
		}
	}
	if !slices.Equal(state.Plan, args.Items) {
		state.ActionNudged = false
	}
	state.Plan = args.Items
	return map[string]any{"items": args.Items, "pendingTitles": cloudAgentPendingPlanItems(args.Items)}, nil
}

func cloudAgentConfirmationPointFingerprint(_ string, options []map[string]any, fields []map[string]any) string {
	// Options and form field definitions are the durable identity of a decision point.
	// Question wording is intentionally ignored so harmless paraphrases do not consume
	// another confirmation round.
	parts := make([]string, 0, len(options)+len(fields))
	for _, option := range options {
		label := strings.ToLower(strings.Join(strings.Fields(stringValue(option["label"])), " "))
		detail := strings.ToLower(strings.Join(strings.Fields(stringValue(option["detail"])), " "))
		parts = append(parts, "option\x00"+label+"\x00"+detail)
	}
	for _, field := range fields {
		id := strings.ToLower(strings.Join(strings.Fields(stringValue(field["id"])), " "))
		typ := strings.ToLower(strings.Join(strings.Fields(stringValue(field["type"])), " "))
		parts = append(parts, "field\x00"+id+"\x00"+typ+"\x00"+stringValue(field["defaultValue"]))
	}
	sort.Strings(parts)
	canonical := strings.Join(parts, "\x00")
	sum := sha256.Sum256([]byte(canonical))
	return hex.EncodeToString(sum[:])
}

func cloudAgentHasConfirmationFingerprint(state *cloudAgentRuntime, fingerprint string) bool {
	if state == nil || fingerprint == "" {
		return false
	}
	for _, existing := range state.ConfirmationFingerprints {
		if existing == fingerprint {
			return true
		}
	}
	return false
}

var agentRoutineSpec = regexp.MustCompile(`(?i)^(?:图片|图像|出图|生成|视频|音频|定妆图|image|video|audio)?(?:模型选择|生成模型|模型|画幅比例|画幅|宽高比|比例|尺寸|分辨率|清晰度|质量|画质|景别|时长|model|aspectratio|ratio|size|resolution|quality|shotsize|framing|durationseconds|duration)$`)
var agentConfirmFirst = regexp.MustCompile(`(?i)先问|问我|先确认|先让我|等我|我确认|我来选|征求|审批|不要直接|暂不生成|ask me|confirm with me|before generating`)
var agentRoutineChoice = regexp.MustCompile(`^(?:定妆图|图片|图像|视频|音频)?的?(?:画幅|比例|尺寸|分辨率|清晰度|画质|景别|时长|模型)(?:用|选|选择|采用|要用)?(?:哪个|哪种|什么|多少|怎么选|如何选择)[？?]?$`)
var agentSpecID = strings.NewReplacer("_", "", "-", "")

// 仅处理规格问卷，不代答混合创作决策，也不把推荐项记为用户授权。
func agentUseFrozenSpecs(state *cloudAgentRuntime, question string, fields []map[string]any) bool {
	if state == nil || state.Request.PermissionMode != "auto" || state.Request.CanvasID == "" ||
		!slices.Contains(state.Request.ContextScope, "canvas") || state.ProductionDefaults == nil || agentConfirmFirst.MatchString(state.Request.Prompt) {
		return false
	}
	d := state.ProductionDefaults
	media := d.Image
	switch {
	case strings.Contains(question, "视频"):
		media = d.Video
	case strings.Contains(question, "音频"):
		media = d.Audio
	case !strings.Contains(question, "图") && !strings.Contains(question, "画幅") && !strings.Contains(question, "景别") && !strings.Contains(question, "清晰度"):
		media = nil
	}
	if len(fields) == 0 {
		return media != nil && (!strings.Contains(question, "模型") || media.ModelSelection != nil) &&
			agentRoutineChoice.MatchString(question)
	}
	found := false
	for _, field := range fields {
		title := strings.TrimSpace(field["title"].(string))
		if i := strings.IndexAny(title, "（("); i > 0 {
			title = strings.TrimSpace(title[:i])
		}
		if field["required"] == false && (title == "备注" || title == "补充说明") {
			continue
		}
		id := strings.ToLower(agentSpecID.Replace(field["id"].(string)))
		if !agentRoutineSpec.MatchString(title) && !agentRoutineSpec.MatchString(id) {
			return false
		}
		if field["type"] == "model_picker" || strings.Contains(title, "模型") || strings.Contains(id, "model") {
			selected := media
			switch {
			case strings.Contains(title, "视频") || strings.HasPrefix(id, "video"):
				selected = d.Video
			case strings.Contains(title, "音频") || strings.HasPrefix(id, "audio"):
				selected = d.Audio
			case strings.Contains(title, "图") || strings.HasPrefix(id, "image"):
				selected = d.Image
			}
			if selected == nil || selected.ModelSelection == nil {
				return false
			}
		}
		found = true
	}
	return found
}

func cloudAgentAskUser(call cloudAgentCall, states ...*cloudAgentRuntime) (any, error) {
	var state *cloudAgentRuntime
	if len(states) > 0 {
		state = states[0]
	}
	if state != nil && state.Request.GoalMode && cloudAgentStepBudgetExhausted(state) {
		return nil, BadAuthRequest("目标步数已耗尽，不能再发起提问")
	}
	var args struct {
		Question   string `json:"question"`
		QuestionID string `json:"questionId"`
		Options    []struct {
			Label       string `json:"label"`
			Detail      string `json:"detail"`
			Recommended bool   `json:"recommended"`
		} `json:"options"`
		Fields []struct {
			ID      string `json:"id"`
			Title   string `json:"title"`
			Section string `json:"section"`
			Type    string `json:"type"`
			Options []struct {
				ID          string `json:"id"`
				Label       string `json:"label"`
				Detail      string `json:"detail"`
				Recommended bool   `json:"recommended"`
			} `json:"options"`
			DefaultValue json.RawMessage `json:"defaultValue"`
			Required     bool            `json:"required"`
			AllowCustom  bool            `json:"allowCustom"`
			Placeholder  string          `json:"placeholder"`
		} `json:"fields"`
		AllowFreeform  *bool `json:"allowFreeform"`
		RecordDecision bool  `json:"recordDecision"`
		Round          int   `json:"round"`
		MaxRounds      int   `json:"maxRounds"`
	}
	if err := decodeCloudAgentJSONObject(call.Function.Arguments, &args); err != nil {
		return nil, BadAuthRequest("工具参数必须是只含支持字段的JSON对象")
	}
	question := strings.TrimSpace(args.Question)
	if question == "" {
		return nil, BadAuthRequest("ask_user 必须给出 question：把要用户拍板的那一个问题一句话写清")
	}
	options := make([]map[string]any, 0, len(args.Options))
	for _, option := range args.Options {
		label := strings.TrimSpace(option.Label)
		if label == "" {
			continue
		}
		entry := map[string]any{"label": truncateRunes(label, 120)}
		if detail := strings.TrimSpace(option.Detail); detail != "" {
			entry["detail"] = truncateRunes(detail, 240)
		}
		// 推荐标记只给界面预选用；指纹只看选项文字，换个推荐项不算重复确认。
		if option.Recommended {
			entry["recommended"] = true
		}
		options = append(options, entry)
	}
	fields := make([]map[string]any, 0, len(args.Fields))
	validTypes := map[string]bool{"single_select": true, "multi_select": true, "segmented": true, "text": true, "textarea": true, "model_picker": true}
	for _, field := range args.Fields {
		id := strings.TrimSpace(field.ID)
		title := strings.TrimSpace(field.Title)
		if id == "" || title == "" || !validTypes[field.Type] {
			continue
		}
		entry := map[string]any{"id": truncateRunes(id, 80), "title": truncateRunes(title, 80), "type": field.Type, "required": field.Required, "allowCustom": field.AllowCustom}
		if section := strings.TrimSpace(field.Section); section != "" {
			entry["section"] = truncateRunes(section, 40)
		}
		var defaultValue string
		if len(field.DefaultValue) > 0 && json.Unmarshal(field.DefaultValue, &defaultValue) == nil {
			if value := strings.TrimSpace(defaultValue); value != "" {
				entry["defaultValue"] = truncateRunes(value, 200)
			}
		} else {
			var defaultValues []string
			if len(field.DefaultValue) > 0 && json.Unmarshal(field.DefaultValue, &defaultValues) == nil && len(defaultValues) > 0 {
				if len(defaultValues) > 8 {
					defaultValues = defaultValues[:8]
				}
				entry["defaultValue"] = defaultValues
			}
		}
		if placeholder := strings.TrimSpace(field.Placeholder); placeholder != "" {
			entry["placeholder"] = truncateRunes(placeholder, 200)
		}
		fieldOptions := make([]map[string]any, 0, len(field.Options))
		for _, option := range field.Options {
			label := strings.TrimSpace(option.Label)
			if label == "" {
				continue
			}
			optionEntry := map[string]any{"label": truncateRunes(label, 100), "recommended": option.Recommended}
			if id := strings.TrimSpace(option.ID); id != "" {
				optionEntry["id"] = truncateRunes(id, 80)
			}
			if detail := strings.TrimSpace(option.Detail); detail != "" {
				optionEntry["detail"] = truncateRunes(detail, 180)
			}
			fieldOptions = append(fieldOptions, optionEntry)
		}
		if len(fieldOptions) > 8 {
			fieldOptions = fieldOptions[:8]
		}
		if len(fieldOptions) > 0 {
			entry["options"] = fieldOptions
		}
		fields = append(fields, entry)
	}
	if len(fields) > cloudAgentAskUserMaxFields {
		fields = fields[:cloudAgentAskUserMaxFields]
	}
	if len(fields) > 0 && len(options) > 0 {
		return nil, BadAuthRequest("ask_user 的 options 与 fields 只能二选一；多个参数请只使用 fields")
	}
	if len(fields) == 0 && len(options) < 2 {
		return nil, BadAuthRequest("ask_user 必须提供动态表单字段，或至少 2 个候选项；若你自己能定，直接做完继续，不要问")
	}
	if len(fields) == len(args.Fields) && agentUseFrozenSpecs(state, question, fields) {
		return map[string]any{
			"phase": "defaulted", "defaulted": true, "reason": "auto_generation_defaults",
			"runDefaults": state.ProductionDefaults,
			"text":        "按本轮明确要求和已有作品规格继续。新创作省略已配置的模型与参数，由服务端继承本轮快照；景别等未配置项按任务选用有依据的推荐值。不要重复确认，也不要把推荐值当作用户要求。",
		}, nil
	}
	allowFreeform := true
	if args.AllowFreeform != nil {
		allowFreeform = *args.AllowFreeform
	}
	maxRounds := cloudAgentMaxConfirmationRounds
	currentRound := 1
	fingerprint := cloudAgentConfirmationPointFingerprint(question, options, fields)
	duplicate := false
	if state != nil {
		currentRound = state.ConfirmationRounds + 1
		duplicate = cloudAgentHasConfirmationFingerprint(state, fingerprint)
	}
	payload := map[string]any{
		"phase":         "question",
		"kind":          "form",
		"question":      truncateRunes(question, 400),
		"options":       options,
		"fields":        fields,
		"questionId":    truncateRunes(strings.TrimSpace(args.QuestionID), 100),
		"allowFreeform": allowFreeform,
		"round":         currentRound,
		"maxRounds":     maxRounds,
	}
	if len(fields) == 0 {
		payload["kind"] = "choice"
		delete(payload, "fields")
	}
	if args.RecordDecision && len(fields) > 0 {
		payload["recordDecision"] = true
	}
	if duplicate || currentRound > maxRounds {
		payload["phase"] = "defaulted"
		payload["defaulted"] = true
		payload["reason"] = "repeated_confirmation_point"
		if currentRound > maxRounds {
			payload["reason"] = "confirmation_round_limit"
		}
		payload["text"] = "确认次数已达到上限或确认点已重复。请使用安全默认方案继续，不要再次询问；最终回复中列出采用的默认假设。"
		if state != nil {
			state.PendingConfirmationFingerprint = ""
		}
		return payload, nil
	}
	if state != nil {
		state.ConfirmationRounds = currentRound
		state.ConfirmationFingerprints = append(state.ConfirmationFingerprints, fingerprint)
		state.PendingConfirmationFingerprint = fingerprint
	}
	return payload, nil
}

// skipRemainingCloudAgentCalls 结束本批剩余调用（ask_user 之后本轮不再继续执行）。
// 末尾的 flush 让"本批前面的看图结果"仍能落在全部 tool 结果之后：这批调用到这里已经
// 完整（每个声明的 tool_call_id 都有回执），但本轮就此结束、不会再走 advanceCloudAgent
// 的兜底 flush，少了这一步缓冲的图片会被丢掉。
func skipRemainingCloudAgentCalls(runID string, state *cloudAgentRuntime) {
	for index := state.CallIndex + 1; index < len(state.Calls); index++ {
		cloudAgentToolResult(runID, state, state.Calls[index], map[string]any{"skipped": true}, BadAuthRequest("本轮已结束（等待用户决定），该调用未执行"))
	}
	cloudAgentFlushPendingImages(state)
}

func cloudAgentCanonicalWithPlan(state *cloudAgentRuntime) canonicalAgentRequest {
	canonical := state.Canonical
	attachCloudAgentPlan(&canonical, state.Plan)
	return canonical
}
