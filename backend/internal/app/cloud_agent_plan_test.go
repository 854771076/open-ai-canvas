package app

import (
	"strings"
	"testing"

	agenttool "yingce/backend/internal/agent/tool"
	"yingce/backend/internal/model"
)

func TestCloudAgentPlanUpdateAndPending(t *testing.T) {
	state := &cloudAgentRuntime{}
	call := cloudAgentCall{ID: "plan-1"}
	call.Function.Name = "plan_update"
	call.Function.Arguments = `{"items":[{"id":"1","title":"生成镜头1","status":"doing"},{"id":"2","title":"生成镜头2","status":"pending"}]}`
	result, err := cloudAgentApplyPlanUpdate(state, call)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := result.(map[string]any)
	pending, _ := body["pendingTitles"].([]string)
	if len(state.Plan) != 2 || len(pending) != 2 || pending[0] != "生成镜头1" {
		t.Fatalf("plan not applied: %+v pending=%v", state.Plan, pending)
	}
	if preview, ok := cloudAgentPlanApprovalPreview(&cloudAgentRuntime{Request: CloudAgentRequest{PermissionMode: "request_approval"}}, call); !ok || preview.Kind != "plan" || len(preview.Items) != 2 {
		t.Fatalf("first-plan approval preview missing: %+v ok=%v", preview, ok)
	}
}

func TestCloudAgentPlanRequiresFirstApprovalOnlyInRequestApproval(t *testing.T) {
	call := cloudAgentCall{ID: "plan-1"}
	call.Function.Name = "plan_update"
	call.Function.Arguments = `{"items":[{"id":"1","title":"生成镜头1","status":"pending"},{"id":"2","title":"生成镜头2","status":"pending"}]}`
	auto := &cloudAgentRuntime{Request: CloudAgentRequest{PermissionMode: "auto"}}
	if _, ok := cloudAgentPlanApprovalPreview(auto, call); ok {
		t.Fatal("auto 模式不应为首次清单弹审批")
	}
	readOnly := &cloudAgentRuntime{Request: CloudAgentRequest{PermissionMode: "read_only"}}
	if _, ok := cloudAgentPlanApprovalPreview(readOnly, call); ok {
		t.Fatal("只读模式不应为首次清单弹审批")
	}
	need := &cloudAgentRuntime{Request: CloudAgentRequest{PermissionMode: "request_approval"}}
	if _, ok := cloudAgentPlanApprovalPreview(need, call); !ok {
		t.Fatal("request_approval 首次 ≥2 项清单应当弹审批")
	}
	need.Plan = []cloudAgentPlanItem{{ID: "1", Title: "已有", Status: "doing"}}
	if _, ok := cloudAgentPlanApprovalPreview(need, call); ok {
		t.Fatal("清单已存在时不应再弹首次审批")
	}
}

func TestCloudAgentManualPlanApproval(t *testing.T) {
	call := cloudAgentCall{ID: "plan"}
	call.Function.Name = "plan_update"
	call.Function.Arguments = `{"items":[{"id":"1","title":"计算","status":"done"}]}`
	for _, permission := range []string{"auto", "request_approval", "read_only"} {
		state := &cloudAgentRuntime{Request: CloudAgentRequest{PermissionMode: permission, PlanMode: true}}
		if preview, ok := cloudAgentPlanApprovalPreview(state, call); !ok || len(preview.Items) != 1 {
			t.Fatalf("%s 单步也应先确认", permission)
		}
		if _, err := cloudAgentApplyPlanUpdate(state, call); err == nil {
			t.Fatal("不允许直接执行未确认的计划")
		}
		state.Approval = &cloudAgentApproval{Decision: "approve", Call: call}
		if _, err := cloudAgentApplyPlanUpdate(state, call); err != nil || state.Plan[0].Status != "pending" {
			t.Fatalf("初次确认不能直接完成: %v", err)
		}
		state.Approval = nil
		if _, ok := cloudAgentPlanApprovalPreview(state, call); ok {
			t.Fatal("更新进度不应重复审批")
		}
	}
}

func TestCloudAgentManualPlanGatesAutoWrite(t *testing.T) {
	s, db, page := cloudAgentDramaPageFixture(t)
	req := cloudAgentDramaPageRequest(page, "manual-plan", "auto")
	req.PlanMode = true
	root, err := s.CreateCloudAgentRun("user", req, "")
	if err != nil {
		t.Fatal(err)
	}
	run, state := agentInterjectionState(t, s, root.ID)
	if !root.PlanMode || !strings.Contains(state.Canonical.SystemPrompt, `"planMode":true`) {
		t.Fatal("运行详情或模型上下文丢失手动计划标识")
	}
	run.Status, state.ActiveTaskID = "running", ""
	write := func(id string) cloudAgentCall {
		return cloudAgentStoryboardCall(t, agenttool.DramaShotUpdate, id, map[string]any{"expectedRevision": 7, "fields": map[string]any{"dialogue": "confirmed"}})
	}
	plan := cloudAgentCall{ID: "manual-plan"}
	plan.Function.Name = "plan_update"
	plan.Function.Arguments = `{"items":[{"id":"1","title":"修改台词","status":"pending"}]}`
	state.Calls = []cloudAgentCall{write("before"), plan, write("after")}
	interjectionSaveState(t, s, db, run, &state)
	advance := func() {
		t.Helper()
		run, state = agentInterjectionState(t, s, root.ID)
		if err := s.advanceCloudAgentTool(run, &state); err != nil {
			t.Fatal(err)
		}
		run, state = agentInterjectionState(t, s, root.ID)
	}
	advance()
	shot, err := s.repo.DramaShot(page.ProjectID, page.ShotID)
	if err != nil || shot.Dialogue == "confirmed" {
		t.Fatalf("确认前不应写入: %v", err)
	}
	advance()
	if run.Status != "waiting_approval" || state.Approval == nil || state.Approval.Preview.Kind != "plan" {
		t.Fatalf("未暂停等待确认: %s", run.Status)
	}
	state.Approval.Decision, run.Status = "approve", "running"
	interjectionSaveState(t, s, db, run, &state)
	advance()
	advance()
	shot, err = s.repo.DramaShot(page.ProjectID, page.ShotID)
	if err != nil || shot.Dialogue != "confirmed" || len(state.Plan) != 1 {
		t.Fatalf("确认后应按原权限写入: %v, %s", err, run.Status)
	}
}

func TestCloudAgentManualPlanMissing(t *testing.T) {
	req := agentTestRequest()
	req.PlanMode, req.GoalMode = true, true
	if validateCloudAgentRequest(&req) == nil {
		t.Fatal("计划和目标模式互斥")
	}
	req.GoalMode = false
	for _, pi := range []bool{true, false} {
		state := &cloudAgentRuntime{Request: req}
		run := &model.CloudAgentExecution{Status: "running"}
		if !cloudAgentRequirePlan(run, state, pi) || !state.ActionNudged || (state.PiResumePrompt != "") != pi {
			t.Fatal("首次缺计划应催办")
		}
		if !cloudAgentRequirePlan(run, state, pi) || run.Status != "failed" {
			t.Fatal("再次缺计划应停止")
		}
	}
}

func TestCloudAgentInheritedPlanReachesFirstModelRequest(t *testing.T) {
	s, db, root := reliableAgentRoot(t)
	run, state := agentInterjectionState(t, s, root.ID)
	state.Plan = []cloudAgentPlanItem{{ID: "1", Title: "生成镜头2视频", Status: "doing"}}
	state.ConfirmationRounds = 1
	state.ConfirmationFingerprints = []string{strings.Repeat("a", 64)}
	state.PendingConfirmationFingerprint = state.ConfirmationFingerprints[0]
	if err := cloudAgentSave(run, &state); err != nil {
		t.Fatal(err)
	}
	if err := db.Save(run).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.Task{}).Where("id = ?", root.ID).Updates(map[string]any{
		"status": model.TaskStatusSucceeded, "result_json": `{"text":"先停在这里"}`,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.CloudAgentExecution{}).Where("id = ?", root.ID).Update("status", "completed").Error; err != nil {
		t.Fatal(err)
	}
	next := agentTestRequest()
	next.IdempotencyKey = "agent-plan-inherit-key"
	next.Prompt = "继续做镜头2"
	child, err := s.CreateCloudAgentRun("user", next, root.ID)
	if err != nil {
		t.Fatal(err)
	}
	var task model.Task
	if err := db.First(&task, "id = ?", child.ID).Error; err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(task.InputJSON, "plan_state") || !strings.Contains(task.InputJSON, "生成镜头2视频") {
		t.Fatalf("继承清单没有进入第一拍模型请求: %s", task.InputJSON)
	}
	_, childState := agentInterjectionState(t, s, child.ID)
	if strings.Contains(childState.Canonical.SystemPrompt, "本轮待办清单") {
		t.Fatal("运行态系统提示不应长期钉死上一轮的清单快照，后续应按当前 Plan 重拼")
	}
	if len(childState.Plan) != 1 || childState.Plan[0].Title != "生成镜头2视频" {
		t.Fatalf("运行态没有继承清单: %+v", childState.Plan)
	}
	if childState.ConfirmationRounds != 1 {
		t.Fatalf("运行态没有继承确认轮次: %d", childState.ConfirmationRounds)
	}
	wired := cloudAgentCanonicalWithPlan(&childState)
	if strings.Contains(wired.SystemPrompt, "生成镜头2视频") || strings.Contains(wired.SystemPrompt, "本轮待办清单") {
		t.Fatalf("清单不得写进系统提示，否则会打爆前缀缓存: %s", wired.SystemPrompt)
	}
	if len(wired.Messages) == 0 {
		t.Fatal("后续调用缺少会话")
	}
	last := wired.Messages[len(wired.Messages)-1]
	if stringField(last, "role") != "user" || !strings.Contains(stringField(last, "content"), "生成镜头2视频") {
		t.Fatalf("后续调用没有把当前清单挂在末尾消息: %+v", last)
	}
}

func TestCloudAgentAskUserRequiresChoices(t *testing.T) {
	call := cloudAgentCall{ID: "ask-1"}
	call.Function.Name = "ask_user"
	call.Function.Arguments = `{"question":"用哪个模型？","options":[{"label":"A"},{"label":"B","detail":"更稳"}]}`
	result, err := cloudAgentAskUser(call)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := result.(map[string]any)
	if body["question"] != "用哪个模型？" || body["phase"] != "question" {
		t.Fatalf("ask_user result = %+v", body)
	}
	call.Function.Arguments = `{"question":"只有一个选项","options":[{"label":"A"}]}`
	if _, err := cloudAgentAskUser(call); err == nil {
		t.Fatal("ask_user accepted a single option")
	}
}

func TestCloudAgentAskUserMarksRecommendedChoice(t *testing.T) {
	call := cloudAgentCall{ID: "ask-recommended"}
	call.Function.Name = "ask_user"
	call.Function.Arguments = `{"question":"先做哪一步？","options":[{"label":"直接开始"},{"label":"先出分镜","recommended":true},{"label":"先定风格"}]}`
	result, err := cloudAgentAskUser(call)
	if err != nil {
		t.Fatal(err)
	}
	body := result.(map[string]any)
	options, ok := body["options"].([]map[string]any)
	if !ok || len(options) != 3 {
		t.Fatalf("options = %#v", body["options"])
	}
	if options[1]["recommended"] != true {
		t.Fatalf("推荐标记丢失: %+v", options[1])
	}
	if _, has := options[0]["recommended"]; has {
		t.Fatalf("未推荐的选项不应带 recommended 字段: %+v", options[0])
	}
	// 推荐标记不参与确认点指纹：同一组选项换个推荐项不算重复确认。
	plain := []map[string]any{{"label": "A"}, {"label": "B"}}
	marked := []map[string]any{{"label": "A"}, {"label": "B", "recommended": true}}
	if cloudAgentConfirmationPointFingerprint("先做哪一步", plain, nil) != cloudAgentConfirmationPointFingerprint("先做哪一步", marked, nil) {
		t.Fatal("recommended 标记不应改变确认点指纹")
	}
}

func TestCloudAgentAskUserAcceptsDynamicForm(t *testing.T) {
	call := cloudAgentCall{ID: "ask-form-1"}
	call.Function.Name = "ask_user"
	call.Function.Arguments = `{"question":"确认创作方向","questionId":"canvas-setup","fields":[{"id":"genre","title":"题材","type":"single_select","options":[{"id":"comedy","label":"搞笑"},{"id":"other","label":"其他"}],"defaultValue":"comedy","allowCustom":true},{"id":"aspectRatio","title":"画幅","type":"segmented","options":[{"id":"9:16","label":"9:16"},{"id":"16:9","label":"16:9"}],"defaultValue":"9:16"},{"id":"notes","title":"补充说明","type":"textarea","placeholder":"可选"}]}`
	result, err := cloudAgentAskUser(call)
	if err != nil {
		t.Fatal(err)
	}
	body := result.(map[string]any)
	if body["kind"] != "form" || body["questionId"] != "canvas-setup" {
		t.Fatalf("dynamic form payload = %+v", body)
	}
	fields, ok := body["fields"].([]map[string]any)
	if !ok || len(fields) != 3 {
		t.Fatalf("dynamic form fields = %#v", body["fields"])
	}
}

func TestCloudAgentAskUserAcceptsMultiSelectField(t *testing.T) {
	call := cloudAgentCall{ID: "ask-multi-select"}
	call.Function.Name = "ask_user"
	call.Function.Arguments = `{"question":"确认视频输出","fields":[{"id":"outputs","title":"输出内容","type":"multi_select","options":[{"id":"video","label":"视频","recommended":true},{"id":"cover","label":"封面"}],"defaultValue":["video"]}]}`
	result, err := cloudAgentAskUser(call)
	if err != nil {
		t.Fatal(err)
	}
	body := result.(map[string]any)
	fields, ok := body["fields"].([]map[string]any)
	if !ok || len(fields) != 1 {
		t.Fatalf("multi_select fields = %#v", body["fields"])
	}
	if fields[0]["type"] != "multi_select" {
		t.Fatalf("multi_select type was lost: %+v", fields[0])
	}
	if values, ok := fields[0]["defaultValue"].([]string); !ok || len(values) != 1 || values[0] != "video" {
		t.Fatalf("multi_select defaultValue = %#v", fields[0]["defaultValue"])
	}
}

func TestCloudAgentAskUserTracksConfirmationRoundsAndDefaults(t *testing.T) {
	call := cloudAgentCall{ID: "ask-1"}
	call.Function.Name = "ask_user"
	call.Function.Arguments = `{"question":"选哪个方向？","options":[{"label":"A"},{"label":"B"}]}`
	state := &cloudAgentRuntime{}
	result, err := cloudAgentAskUser(call, state)
	if err != nil {
		t.Fatal(err)
	}
	body := result.(map[string]any)
	if body["phase"] != "question" || body["round"] != 1 || state.ConfirmationRounds != 1 || state.PendingConfirmationFingerprint == "" {
		t.Fatalf("first ask_user payload/state = %+v / %+v", body, state)
	}
	call.Function.Arguments = `{"question":"哪一个方向更合适？","options":[{"label":"B"},{"label":"A"}]}`
	result, err = cloudAgentAskUser(call, state)
	if err != nil {
		t.Fatal(err)
	}
	body = result.(map[string]any)
	if body["phase"] != "defaulted" || body["defaulted"] != true || body["reason"] != "repeated_confirmation_point" || state.ConfirmationRounds != 1 {
		t.Fatalf("repeated ask_user payload/state = %+v / %+v", body, state)
	}
	call.Function.Arguments = `{"question":"换一个说法","options":[{"label":"A"},{"label":"C"}]}`
	result, err = cloudAgentAskUser(call, state)
	if err != nil {
		t.Fatal(err)
	}
	body = result.(map[string]any)
	if body["phase"] != "question" || body["round"] != 2 || state.ConfirmationRounds != cloudAgentMaxConfirmationRounds {
		t.Fatalf("second confirmation payload/state = %+v / %+v", body, state)
	}
	call.Function.Arguments = `{"question":"最后一个方向","options":[{"label":"D"},{"label":"E"}]}`
	result, err = cloudAgentAskUser(call, state)
	if err != nil {
		t.Fatal(err)
	}
	body = result.(map[string]any)
	if body["phase"] != "defaulted" || body["defaulted"] != true || body["reason"] != "confirmation_round_limit" || state.ConfirmationRounds != cloudAgentMaxConfirmationRounds {
		t.Fatalf("exhausted ask_user payload/state = %+v / %+v", body, state)
	}
}
func TestCloudAgentPlanNudgePrefersLatestUserInstruction(t *testing.T) {
	state := &cloudAgentRuntime{
		Canonical: canonicalAgentRequest{Messages: []map[string]any{{"role": "user", "content": "改成 16:9"}}},
	}
	content := stringField(cloudAgentPlanNudgeMessage(state, "生成镜头2视频"), "content")
	if !strings.Contains(content, "改成 16:9") || !strings.Contains(content, "生成镜头2视频") || !strings.Contains(content, "pending_plan") {
		t.Fatalf("nudge missing user-first prefix: %s", content)
	}
}

func TestCloudAgentPendingPlanPreventsTextOnlyCompletion(t *testing.T) {
	s, db, root := reliableAgentRoot(t)
	run, err := s.repo.CloudAgent("user", root.ID)
	if err != nil {
		t.Fatal(err)
	}
	state, err := cloudAgentDecode(run)
	if err != nil {
		t.Fatal(err)
	}
	state.Plan = []cloudAgentPlanItem{{ID: "1", Title: "生成镜头1", Status: "doing"}}
	if err := cloudAgentSave(run, &state); err != nil {
		t.Fatal(err)
	}
	if err := db.Save(run).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.Task{}).Where("id = ?", root.ID).Updates(map[string]any{
		"status": model.TaskStatusSucceeded, "result_json": `{"text":"先看到这里"}`,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.advanceCloudAgentByID("user", root.ID); err != nil {
		t.Fatal(err)
	}
	run, state = agentInterjectionState(t, s, root.ID)
	if run.Status != "running" {
		t.Fatalf("未完成清单时不该收尾，status=%s", run.Status)
	}
	found := false
	for _, message := range state.Canonical.Messages {
		content, _ := message["content"].(string)
		if strings.Contains(content, "生成镜头1") && strings.Contains(content, "pending_plan") {
			found = true
		}
	}
	if !found {
		t.Fatalf("没有催办未完成项: %+v", state.Canonical.Messages)
	}
	if state.Canonical.ToolChoice != "auto" {
		t.Fatal("旧计划催办不得强制工具调用")
	}
	// An unchanged plan gets one reminder, not an endless loop of paid steps.
	if err := s.advanceCloudAgentByID("user", root.ID); err != nil {
		t.Fatal(err)
	}
	_, state = agentInterjectionState(t, s, root.ID)
	if err := db.Model(&model.Task{}).Where("id = ?", state.ActiveTaskID).Updates(map[string]any{
		"status": model.TaskStatusSucceeded, "result_json": `{"text":"按最新要求停止生成，保留草稿。"}`,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.advanceCloudAgentByID("user", root.ID); err != nil {
		t.Fatal(err)
	}
	run, state = agentInterjectionState(t, s, root.ID)
	if run.Status != "completed" || state.Plan[0].Status == "done" {
		t.Fatalf("应允许结束对话而不伪造计划完成: status=%s plan=%+v", run.Status, state.Plan)
	}
}
