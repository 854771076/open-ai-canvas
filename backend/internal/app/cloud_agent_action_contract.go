package app

import (
	"strings"

	agenttool "yingce/backend/internal/agent/tool"
)

type cloudAgentActionContract struct {
	RequiredTool string `json:"requiredTool,omitempty"`
	Label        string `json:"label,omitempty"`
}

func cloudAgentActionContractFor(prompt string, page *CloudAgentPageContext) cloudAgentActionContract {
	text := strings.Join(strings.Fields(strings.TrimSpace(prompt)), "")
	if text == "" {
		return cloudAgentActionContract{}
	}
	if cloudAgentActionContractQuestion(text) || cloudAgentActionContractNegated(text) {
		return cloudAgentActionContract{}
	}
	if cloudAgentActionContractDirectDramaWrite(text) {
		return cloudAgentActionContract{RequiredTool: agenttool.DramaProjectCreate, Label: "把正文写入短剧制作台"}
	}
	if cloudAgentActionContractDirectDramaCreate(text) {
		return cloudAgentActionContract{RequiredTool: agenttool.DramaProjectCreate, Label: "创建短剧作品"}
	}
	if page != nil && page.Kind == "drama" && cloudAgentActionContractDirectEpisodeCreate(text) {
		return cloudAgentActionContract{RequiredTool: agenttool.DramaEpisodeCreate, Label: "新增短剧集"}
	}
	return cloudAgentActionContract{}
}

func cloudAgentActionContractQuestion(text string) bool {
	for _, marker := range []string{"能不能", "可不可以", "可以吗", "能否", "可否", "是否", "怎么", "如何", "为什么", "什么是", "了解", "介绍", "建议", "想法", "方向"} {
		if strings.Contains(text, marker) {
			return true
		}
	}
	return strings.HasSuffix(text, "吗") || strings.HasSuffix(text, "？") || strings.HasSuffix(text, "?")
}

func cloudAgentActionContractNegated(text string) bool {
	for _, marker := range []string{
		"不要写入", "别写入", "不写入", "无需写入", "不用写入",
		"不要创建", "别创建", "不创建", "无需创建", "不用创建",
		"不要添加", "别添加", "不添加", "无需添加", "不用添加",
	} {
		if strings.Contains(text, marker) {
			return true
		}
	}
	return false
}

func cloudAgentActionContractDirectDramaWrite(text string) bool {
	if !strings.Contains(text, "短剧") || !strings.Contains(text, "写入") {
		return false
	}
	return strings.Contains(text, "制作台") || strings.Contains(text, "制作") || strings.Contains(text, "项目")
}

func cloudAgentActionContractDirectDramaCreate(text string) bool {
	if !strings.Contains(text, "短剧") {
		return false
	}
	if strings.Contains(text, "做成短剧") || strings.Contains(text, "导入短剧") || strings.Contains(text, "生成短剧") {
		return true
	}
	return strings.Contains(text, "创建") || strings.Contains(text, "新建") || strings.Contains(text, "建立")
}

func cloudAgentActionContractDirectEpisodeCreate(text string) bool {
	return (strings.Contains(text, "集") || strings.Contains(text, "章")) && (strings.Contains(text, "新增") || strings.Contains(text, "添加") || strings.Contains(text, "新建") || strings.Contains(text, "增加") || strings.Contains(text, "写入") || strings.HasPrefix(text, "加"))
}

// 一旦绑定清单 id，后续改标题或自报 done 都不能绕过回执校验。
func (goal *cloudAgentGoalProgress) bindActions(req *CloudAgentRequest, old map[string]string, items []cloudAgentPlanItem) {
	tool := req.ActionContract.RequiredTool
	if tool == "" {
		return
	}
	if goal.Actions == nil {
		goal.Actions = make(map[string]cloudAgentGoalAction)
	}
	for _, item := range items {
		if cloudAgentContainsString(goal.RemovableIDs, item.ID) {
			continue
		}
		status, existed := old[item.ID]
		fresh := old != nil && (!existed || status == "done" && item.Status != "done")
		if _, bound := goal.Actions[item.ID]; bound && !(fresh && goal.NewAction == tool) {
			continue
		}
		if item.Title != req.ActionContract.Label && cloudAgentActionContractFor(item.Title, req.PageContext).RequiredTool != tool {
			continue
		}
		goal.Actions[item.ID] = cloudAgentGoalAction{Tool: tool}
		if fresh {
			goal.NewAction = ""
		}
	}
}

func (state *cloudAgentRuntime) recordGoalReceipt(tool string, result map[string]any) {
	goal := &state.Goal
	goal.bindActions(&state.Request, nil, state.Plan)
	object, title := stringField(result, "projectId"), stringField(result, "title")
	if tool == agenttool.DramaEpisodeCreate {
		object, title = stringField(result, "episodeId"), stringField(result, "episodeTitle")
	}
	key := tool + ":" + object
	if object == "" || cloudAgentContainsString(goal.UsedObjects, key) {
		return
	}
	// 名称匹配优先；没有可识别名称时只允许唯一进行中的项或唯一候选项。
	best, score := "", 0
	for _, item := range state.Plan {
		action := goal.Actions[item.ID]
		if action.Tool != tool {
			continue
		}
		named := title != "" && strings.Contains(item.Title, title)
		if action.Object != "" {
			if named {
				return
			}
			continue
		}
		rank := 1
		if item.Status == "doing" {
			rank = 2
		}
		if named {
			rank = 3
		}
		if rank > score {
			best, score = item.ID, rank
		} else if rank == score {
			best = ""
		}
	}
	if best != "" {
		goal.Actions[best] = cloudAgentGoalAction{Tool: tool, Object: object}
		goal.UsedObjects = append(goal.UsedObjects, key)
	}
}

func cloudAgentActionContractSatisfied(state *cloudAgentRuntime) bool {
	if state == nil || state.Request.ActionContract.RequiredTool == "" {
		return true
	}
	if state.Request.GoalMode {
		if state.Goal.NewAction != "" || len(state.Goal.Actions) == 0 {
			return false
		}
		for _, action := range state.Goal.Actions {
			if action.Object == "" {
				return false
			}
		}
		return true
	}
	for _, message := range state.Canonical.Messages {
		if stringField(message, "role") != "tool" {
			continue
		}
		call, ok := cloudAgentPageObservationCall(state, stringField(message, "tool_call_id"))
		if !ok || call.Function.Name != state.Request.ActionContract.RequiredTool {
			continue
		}
		var result map[string]any
		if decodeErr := decodeCloudAgentJSONObject(stringField(message, "content"), &result); decodeErr != nil || result == nil {
			continue
		}
		status := stringField(result, "status")
		if status == "applied" || status == "completed" || status == "success" || status == "succeeded" {
			return true
		}
	}
	return false
}

func cloudAgentRequiredActionNudge(state *cloudAgentRuntime) map[string]any {
	label := "完成用户要求的实际操作"
	tool := "目标工具"
	latest := ""
	if state != nil {
		if state.Request.ActionContract.Label != "" {
			label = state.Request.ActionContract.Label
		}
		if state.Request.ActionContract.RequiredTool != "" {
			tool = state.Request.ActionContract.RequiredTool
		}
		latest = state.Request.Prompt
	}
	return cloudAgentRuntimeMessage(cloudAgentRuntimeContext{
		Kind:              cloudAgentContextRequiredAction,
		PendingTitle:      label,
		Detail:            "用户要求完成真实页面或业务操作。请调用 " + tool + "，工具返回真实成功结果后再结束本轮。若缺少必要信息，请先向用户提问。",
		LatestUserMessage: latest,
	})
}

func cloudAgentPiRequiredActionNudge(state *cloudAgentRuntime) string {
	return stringField(cloudAgentRequiredActionNudge(state), "content")
}
