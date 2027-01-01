package app

import (
	"errors"
	"maps"
	"strings"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

// 续跑留在同一运行检查点内，避免重建任务时重置审批、消耗或幂等身份。
type cloudAgentGoalProgress struct {
	Prompt          string                          `json:"prompt,omitempty"`
	PriorTasks      []string                        `json:"priorTasks,omitempty"`
	PriorSocialKeys []string                        `json:"priorSocialKeys,omitempty"`
	BatchIncomplete bool                            `json:"batchIncomplete,omitempty"`
	Cancelled       bool                            `json:"cancelled,omitempty"`
	Actions         map[string]cloudAgentGoalAction `json:"actions,omitempty"`
	UsedObjects     []string                        `json:"usedObjects,omitempty"`
	NewAction       string                          `json:"newAction,omitempty"`
	Ready           bool                            `json:"ready,omitempty"`
	BestDone        int                             `json:"bestDone,omitempty"`
	Stalled         int                             `json:"stalled,omitempty"`
	MediaFailed     bool                            `json:"mediaFailed,omitempty"`
	Verified        bool                            `json:"verified,omitempty"`
	NeedsRevision   bool                            `json:"needsRevision,omitempty"`
	RemovableIDs    []string                        `json:"removableIds,omitempty"`
}

type cloudAgentGoalAction struct {
	Tool   string `json:"tool"`
	Object string `json:"object,omitempty"`
}

func goalClauses(text string) []string {
	return strings.FieldsFunc(text, func(r rune) bool { return strings.ContainsRune("，,。；;\n！!", r) })
}

func goalRemoval(clause string) string {
	clause = strings.TrimSpace(clause)
	for _, prefix := range []string{"请", "帮我"} {
		clause = strings.TrimSpace(strings.TrimPrefix(clause, prefix))
	}
	for _, prefix := range []string{"取消", "去掉", "不再", "不要", "不用", "无需", "别", "跳过"} {
		if target, ok := strings.CutPrefix(clause, prefix); ok {
			return strings.TrimSpace(target)
		}
	}
	return ""
}

func goalAll(target string) bool {
	return target == "全部" || target == "所有任务" || target == "整个目标"
}

func cloudAgentCancelWholeGoal(text string) bool {
	clauses := goalClauses(strings.TrimSpace(text))
	return len(clauses) == 1 && goalAll(goalRemoval(clauses[0]))
}

func goalResumeRejected(message string) error {
	return &AppError{Status: 409, Code: 409, Reason: "agent_goal_resume_rejected", Message: message}
}

// 只从用户实际提交或已送达的指令认定撤项，不信任模型在 plan_update 里给出的删除理由。
func (goal *cloudAgentGoalProgress) revise(req *CloudAgentRequest, plan []cloudAgentPlanItem, text string) {
	if !req.GoalMode {
		return
	}
	if cloudAgentCancelWholeGoal(text) {
		goal.Cancelled = true
		return
	}
	if text == "继续" || text == "继续原目标，先核对已有结果，不重复提交已执行的任务" {
		return
	}
	goal.bindActions(req, nil, plan)
	var additions []string
	for _, clause := range goalClauses(text) {
		target := goalRemoval(clause)
		if target == "" {
			if !strings.HasPrefix(strings.TrimSpace(clause), "只保留") {
				additions = append(additions, clause)
			}
			continue
		}
		cancelAction := goalAll(target) || target == req.ActionContract.Label
		for _, item := range plan {
			if goalAll(target) || target == item.Title || target == item.ID {
				if !cloudAgentContainsString(goal.RemovableIDs, item.ID) {
					goal.RemovableIDs = append(goal.RemovableIDs, item.ID)
				}
				cancelAction = cancelAction || goal.Actions[item.ID].Tool != ""
				delete(goal.Actions, item.ID)
			}
		}
		if cancelAction && len(goal.Actions) == 0 {
			req.ActionContract = cloudAgentActionContract{}
			goal.NewAction = ""
		}
	}
	if len(additions) > 0 {
		goal.NeedsRevision = true
		for _, clause := range additions {
			if next := cloudAgentActionContractFor(clause, req.PageContext); next.RequiredTool != "" {
				req.ActionContract = next
				goal.NewAction = next.RequiredTool
			}
		}
	}
}

func (state *cloudAgentRuntime) budgetTaskIDs() []string {
	if len(state.Goal.PriorTasks) == 0 {
		return state.TaskIDs
	}
	return append(append([]string(nil), state.Goal.PriorTasks...), state.TaskIDs...)
}

func (state *cloudAgentRuntime) budgetSocialKeys() []string {
	return append(append([]string(nil), state.Goal.PriorSocialKeys...), state.SocialKeys...)
}

func (state *cloudAgentRuntime) budgetOrders(repo *repository.Repository, userID string) (map[string]model.BillingOrder, error) {
	return repo.AgentBillingOrders(userID, state.budgetTaskIDs(), state.budgetSocialKeys())
}

func (state *cloudAgentRuntime) incompleteGoalBatch() bool {
	b := state.MediaBatch
	return state.Goal.BatchIncomplete || b != nil && b.counts()[cloudAgentMediaBatchItemSucceeded] != len(b.Items)
}

// 零表示未设上限，新轮只能收紧原目标的限制。
func goalLimit(previous, next int) int {
	if previous > 0 && (next == 0 || next > previous) {
		return previous
	}
	return next
}

func (initial *cloudAgentState) inheritGoal(req *CloudAgentRequest, parent *cloudAgentRuntime) error {
	if parent.Goal.Cancelled {
		return goalResumeRejected("目标已取消，请另开目标")
	}
	if cloudAgentCancelWholeGoal(req.Prompt) {
		initial.Goal.Cancelled = true
		initial.Goal.Prompt = firstNonEmpty(parent.Goal.Prompt, parent.Request.Prompt)
		initial.GoalStep, initial.GoalGenerations, initial.GoalVideoSeconds = parent.Step, parent.Generations, parent.VideoSeconds
		return nil
	}
	if parent.Goal.MediaFailed || parent.incompleteGoalBatch() || parent.MediaTaskID != "" {
		return goalResumeRejected("原目标有未成功的媒体任务，请核对结果后另开目标")
	}
	req.Budget.MaxCredits = min(req.Budget.MaxCredits, parent.Request.Budget.MaxCredits)
	req.Budget.MaxSteps = min(cloudAgentStepLimit(*req), cloudAgentStepLimit(parent.Request))
	req.Budget.MaxGenerationTasks = goalLimit(parent.Request.Budget.MaxGenerationTasks, req.Budget.MaxGenerationTasks)
	req.Budget.MaxVideoSeconds = goalLimit(parent.Request.Budget.MaxVideoSeconds, req.Budget.MaxVideoSeconds)
	if parent.Step >= req.Budget.MaxSteps ||
		req.Budget.MaxGenerationTasks > 0 && parent.Generations > req.Budget.MaxGenerationTasks ||
		req.Budget.MaxVideoSeconds > 0 && parent.VideoSeconds > req.Budget.MaxVideoSeconds {
		return goalResumeRejected("目标累计用量已超过可继续执行的预算")
	}
	if req.PermissionMode == "read_only" && (req.Budget.MaxGenerationTasks != 0 || req.Budget.MaxVideoSeconds != 0) {
		return goalResumeRejected("不能将已有生成预算的目标改为只读，请另开只读对话")
	}
	initial.Goal = parent.Goal
	initial.Goal.Actions = maps.Clone(parent.Goal.Actions)
	initial.Goal.Ready = false
	initial.Goal.Prompt = firstNonEmpty(parent.Goal.Prompt, parent.Request.Prompt)
	initial.Goal.PriorTasks = parent.budgetTaskIDs()
	initial.Goal.PriorSocialKeys = parent.budgetSocialKeys()
	initial.GoalStep, initial.GoalGenerations, initial.GoalVideoSeconds = parent.Step, parent.Generations, parent.VideoSeconds
	req.ActionContract = parent.Request.ActionContract
	if parent.PendingConfirmationFingerprint == "" || cloudAgentActionContractFor(req.Prompt, req.PageContext).RequiredTool != "" || goalRemoval(req.Prompt) != "" {
		initial.Goal.revise(req, parent.Plan, req.Prompt)
	}
	return nil
}

// 清单来自模型，只有当前对话末轮的所有者可以把待验收变成已完成。
func (s *Service) AcceptCloudAgentGoal(userID, id string) error {
	run, err := s.repo.CloudAgent(userID, id)
	if err != nil {
		return err
	}
	state, err := cloudAgentDecode(run)
	if err != nil {
		return err
	}
	if run.Status != "completed" || run.CleanupPending || !state.Request.GoalMode || !state.Goal.Ready || state.Goal.MediaFailed || state.incompleteGoalBatch() {
		return creationConflict("目标尚未交付，不能验收")
	}
	if state.Goal.Verified {
		return nil
	}
	return s.repo.MutateCloudAgent(userID, id, run.Revision, func(current *model.CloudAgentExecution, repo *repository.Repository) error {
		if err := repo.RequireCloudAgentHead(*current, ""); errors.Is(err, repository.ErrCloudAgentStaleParent) {
			return creationConflict("对话已有新一轮，请刷新后再验收")
		} else if err != nil {
			return err
		}
		state.Goal.Verified = true
		state.event(id, "goal_accepted", map[string]any{"text": "用户已验收目标"})
		return cloudAgentSave(current, &state)
	})
}

// 返回 true 时调用方只保存检查点，不再走普通对话的催办或完成分支。
func cloudAgentContinueGoal(run *model.CloudAgentExecution, state *cloudAgentRuntime, pi bool) bool {
	if !state.Request.GoalMode {
		return false
	}
	goal := &state.Goal
	pending := cloudAgentPendingPlanItems(state.Plan)
	done := len(state.Plan) - len(pending)
	reason, message := "", ""
	switch {
	case goal.MediaFailed:
		reason, message = "goal_media_failed", "目标未完成：已提交的媒体生成失败，请核对任务后再决定是否重试"
	case state.incompleteGoalBatch():
		reason, message = "goal_batch_incomplete", "目标未完成：批次仍有未成功的条目，请检查批次结果"
	case done > 0 && len(pending) == 0 && !goal.NeedsRevision && len(goal.RemovableIDs) == 0 && cloudAgentActionContractSatisfied(state):
		goal.Ready = true
		return false
	case cloudAgentStepBudgetExhausted(state):
		reason, message = "goal_step_limit", "目标未完成：已达到本轮模型调用上限"
	default:
		// 仅完成数突破历史最高值才算进展，改标题、调顺序不能重置计数。
		if done > goal.BestDone {
			goal.BestDone, goal.Stalled = done, 0
		}
		if goal.Stalled >= 2 {
			reason, message = "goal_no_progress", "目标未完成：两次续跑均未完成更多待办，已停止自动执行"
			break
		}
		goal.Stalled++
		title := "尚无目标验收清单"
		if len(goal.RemovableIDs) > 0 {
			title = "移除用户取消的验收项：" + strings.Join(goal.RemovableIDs, "、")
		} else if goal.NeedsRevision {
			title = "请针对补充要求新增或重新打开验收项，执行并核对后再交付"
		} else if len(pending) > 0 {
			title = pending[0]
		} else if done > 0 {
			title = "缺少实际操作成功回执：" + state.Request.ActionContract.RequiredTool
		}
		state.ActionNudged = true
		if pi {
			state.PiResumePrompt = cloudAgentPiPlanNudgePrompt(state, title)
		} else {
			state.Canonical.Messages = append(state.Canonical.Messages, cloudAgentPlanNudgeMessage(state, title))
		}
		return true
	}
	run.Status, run.FailureMessage = "failed", message
	state.event(run.ID, "run_failed", map[string]any{"text": message, "reason": reason})
	return true
}
