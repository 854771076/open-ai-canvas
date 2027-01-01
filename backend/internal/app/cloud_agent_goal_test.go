package app

import (
	"strings"
	"testing"

	"yingce/backend/internal/model"
)

func TestCloudAgentGoalMixedRevision(t *testing.T) {
	parent := cloudAgentRuntime{Request: agentTestRequest(), Plan: []cloudAgentPlanItem{{ID: "a", Title: "初稿", Status: "done"}, {ID: "b", Title: "封面", Status: "done"}}}
	parent.Request.GoalMode, parent.Goal.Ready = true, true
	req := parent.Request
	req.Prompt = "取消封面，另外创建一个短剧作品"
	req.ActionContract = cloudAgentActionContractFor(req.Prompt, nil)
	var initial cloudAgentState
	if err := initial.inheritGoal(&req, &parent); err != nil {
		t.Fatal(err)
	}
	state := cloudAgentRuntime{Request: req, Goal: initial.Goal, Plan: parent.Plan}
	call := cloudAgentCall{}
	call.Function.Arguments = `{"items":[{"id":"a","title":"初稿","status":"done"}]}`
	if _, err := cloudAgentApplyPlanUpdate(&state, call); err != nil {
		t.Fatal(err)
	}
	if !state.Goal.NeedsRevision || cloudAgentActionContractSatisfied(&state) {
		t.Fatal("仅撤项就满足新增要求")
	}
	call.Function.Arguments = `{"items":[{"id":"a","title":"初稿","status":"done"},{"id":"c","title":"创建短剧作品","status":"doing"}]}`
	if _, err := cloudAgentApplyPlanUpdate(&state, call); err != nil {
		t.Fatal(err)
	}
	write := cloudAgentStoryboardCall(t, req.ActionContract.RequiredTool, "create", map[string]any{"title": "作品"})
	cloudAgentToolResult("r", &state, write, map[string]any{"status": "applied", "projectId": "created", "title": "作品"}, nil)
	if state.Goal.NeedsRevision || !cloudAgentActionContractSatisfied(&state) {
		t.Fatal("新增项有真实回执后仍未通过")
	}
}

func TestCloudAgentGoalNewInterjection(t *testing.T) {
	for _, pi := range []bool{false, true} {
		state := cloudAgentRuntime{Request: agentTestRequest(), Plan: []cloudAgentPlanItem{{ID: "a", Title: "初稿", Status: "done"}}}
		state.Request.GoalMode = true
		state.PendingInterjections = []cloudAgentInterjection{{ID: "m", Text: "再创建短剧作品"}}
		if pi {
			cloudAgentPiDeliverInterjections("r", &state)
		} else {
			cloudAgentDrainInterjections("r", &state)
		}
		if !state.Goal.NeedsRevision || cloudAgentActionContractSatisfied(&state) {
			t.Errorf("插话漏验 pi=%v", pi)
		}
	}
}

func TestCloudAgentGoalDistinctReceipts(t *testing.T) {
	state := cloudAgentRuntime{Request: agentTestRequest(), Plan: []cloudAgentPlanItem{{ID: "a", Title: "创建短剧甲", Status: "doing"}, {ID: "b", Title: "创建短剧乙", Status: "pending"}}}
	state.Request.GoalMode = true
	state.Request.ActionContract = cloudAgentActionContractFor("创建短剧甲和短剧乙", nil)
	record := func(id, title string) {
		call := cloudAgentStoryboardCall(t, state.Request.ActionContract.RequiredTool, id, map[string]any{"title": title})
		cloudAgentToolResult("r", &state, call, map[string]any{"status": "applied", "projectId": id, "title": title}, nil)
	}
	record("1", "甲")
	record("1", "甲")
	record("another", "甲")
	if cloudAgentActionContractSatisfied(&state) {
		t.Error("一条回执通过两项")
	}
	state.Goal.revise(&state.Request, state.Plan, "取消创建短剧甲")
	state.Plan = state.Plan[1:]
	record("1", "甲")
	if cloudAgentActionContractSatisfied(&state) {
		t.Error("已撤项的回执被复用")
	}
	record("2", "乙")
	if !cloudAgentActionContractSatisfied(&state) {
		t.Error("剩余项已有回执")
	}
}

func TestCloudAgentGoalCancelAll(t *testing.T) {
	for _, interrupt := range []bool{true, false} {
		s, db, root := interjectionPiRoot(t)
		run, state := agentInterjectionState(t, s, root.ID)
		state.Request.GoalMode = true
		state.Plan = []cloudAgentPlanItem{{ID: "a", Title: "初稿", Status: "done"}}
		if !interrupt {
			run.Status, state.Goal.Ready = "completed", true
		}
		interjectionSaveState(t, s, db, run, &state)
		id := root.ID
		if interrupt {
			if _, err := s.InterjectCloudAgent("user", id, "m", "取消全部"); err != nil {
				t.Fatal(err)
			}
		} else {
			req := agentTestRequest()
			req.GoalMode, req.ContinueGoal, req.Prompt, req.IdempotencyKey = true, true, "取消整个目标", "goal-cancel-key"
			child, err := s.CreateCloudAgentRun("user", req, id)
			if err != nil {
				t.Fatal(err)
			}
			id = child.ID
		}
		view, err := s.CloudAgentRun("user", id)
		if err != nil || view.Status != "cancelled" || view.GoalReady || !view.GoalCancelled {
			t.Errorf("取消全部未停止: interrupt=%v %+v", interrupt, err)
		}
		req := agentTestRequest()
		req.GoalMode, req.ContinueGoal, req.Prompt, req.IdempotencyKey = true, true, "继续", "goal-after-cancel"
		if _, err := s.CreateCloudAgentRun("user", req, id); err == nil {
			t.Fatal("已取消的目标不能续跑")
		}
	}
}

func TestCloudAgentGoalFailedContinuation(t *testing.T) {
	s, db, root := interjectionPiRoot(t)
	run, state := agentInterjectionState(t, s, root.ID)
	state.Request.GoalMode, state.Goal.Prompt, state.Step = true, "制作分镜", 3
	state.Request.Budget.MaxSteps = 5
	state.Plan = []cloudAgentPlanItem{{ID: "a", Title: "分镜", Status: "doing"}}
	run.Status = "failed"
	interjectionSaveState(t, s, db, run, &state)
	req := agentTestRequest()
	req.GoalMode, req.ContinueGoal, req.IdempotencyKey = true, true, "goal-retry-key"
	child, err := s.CreateCloudAgentRun("user", req, root.ID)
	if err != nil {
		t.Fatal(err)
	}
	_, next := agentInterjectionState(t, s, child.ID)
	if next.Step != 3 || next.Request.Budget.MaxSteps != 5 || len(next.Plan) != 1 || child.GoalPrompt != "制作分镜" {
		t.Fatal("失败续轮丢失检查点")
	}
}

func TestCloudAgentGoalRevision(t *testing.T) {
	parent := cloudAgentRuntime{Request: agentTestRequest(), Plan: []cloudAgentPlanItem{{ID: "a", Title: "初稿", Status: "done"}}}
	parent.Request.GoalMode, parent.Goal.Ready = true, true
	req := parent.Request
	req.Prompt = "补充结局"
	var initial cloudAgentState
	if err := initial.inheritGoal(&req, &parent); err != nil {
		t.Fatal(err)
	}
	state := cloudAgentRuntime{Request: req, Goal: initial.Goal, Plan: parent.Plan}
	run := &model.CloudAgentExecution{Status: "running"}
	call := cloudAgentCall{}
	call.Function.Arguments = `{"items":[{"id":"a","title":"初稿","status":"done"}]}`
	if _, err := cloudAgentApplyPlanUpdate(&state, call); err != nil {
		t.Fatal(err)
	}
	if !cloudAgentContinueGoal(run, &state, true) || state.Goal.Ready {
		t.Fatal("沿用旧清单交付了新要求")
	}
	call.Function.Arguments = `{"items":[{"id":"a","title":"初稿","status":"done"},{"id":"b","title":"结局","status":"done"}]}`
	if _, err := cloudAgentApplyPlanUpdate(&state, call); err != nil {
		t.Fatal(err)
	}
	if cloudAgentContinueGoal(run, &state, true) || !state.Goal.Ready {
		t.Fatal("更新后无法交付")
	}
}

func TestCloudAgentGoalCancelItem(t *testing.T) {
	parent := cloudAgentRuntime{Request: agentTestRequest(), Plan: []cloudAgentPlanItem{{ID: "a", Title: "初稿", Status: "done"}, {ID: "b", Title: "创建短剧作品", Status: "doing"}}}
	parent.Request.GoalMode = true
	parent.Request.ActionContract = cloudAgentActionContractFor("创建短剧作品", nil)
	req := agentTestRequest()
	req.GoalMode, req.Prompt = true, "不要创建短剧作品，只保留初稿"
	var initial cloudAgentState
	if err := initial.inheritGoal(&req, &parent); err != nil {
		t.Fatal(err)
	}
	state := cloudAgentRuntime{Request: req, Goal: initial.Goal, Plan: parent.Plan}
	call := cloudAgentCall{}
	call.Function.Arguments = `{"items":[{"id":"a","title":"初稿","status":"done"}]}`
	if _, err := cloudAgentApplyPlanUpdate(&state, call); err != nil || !cloudAgentActionContractSatisfied(&state) {
		t.Fatalf("用户撤销操作后仍被要求执行: %v", err)
	}
}

func TestCloudAgentGoalInterjectionCancelsOnlyNamedItem(t *testing.T) {
	for _, pi := range []bool{false, true} {
		state := cloudAgentRuntime{Request: agentTestRequest(), Plan: []cloudAgentPlanItem{
			{ID: "a", Title: "创建短剧甲", Status: "doing"},
			{ID: "b", Title: "创建短剧乙", Status: "pending"},
		}}
		state.Request.GoalMode = true
		state.Request.ActionContract = cloudAgentActionContractFor("创建短剧甲和短剧乙", nil)
		state.PendingInterjections = []cloudAgentInterjection{{ID: "m", Text: "取消创建短剧乙"}}
		if pi {
			cloudAgentPiDeliverInterjections("r", &state)
		} else {
			cloudAgentDrainInterjections("r", &state)
		}
		call := cloudAgentCall{}
		call.Function.Arguments = `{"items":[{"id":"a","title":"创建短剧甲","status":"doing"}]}`
		if _, err := cloudAgentApplyPlanUpdate(&state, call); err != nil || cloudAgentActionContractSatisfied(&state) {
			t.Fatalf("误撤了另一项操作: %v", err)
		}
	}
}

func TestCloudAgentGoalLastQuestion(t *testing.T) {
	state := cloudAgentRuntime{Request: agentTestRequest(), Step: 1}
	state.Request.GoalMode, state.Request.Budget.MaxSteps = true, 1
	call := cloudAgentCall{}
	call.Function.Arguments = `{"question":"选哪个方向？","options":[{"label":"A"},{"label":"B"}]}`
	if _, err := cloudAgentAskUser(call, &state); err == nil || state.PendingConfirmationFingerprint != "" {
		t.Fatal("末步不应留下无法回答的问题")
	}
	var initial cloudAgentState
	if e, ok := initial.inheritGoal(&state.Request, &state).(*AppError); !ok || e.Reason != "agent_goal_resume_rejected" {
		t.Fatal("缺少明确的拒绝原因")
	}
}

func TestCloudAgentGoalAdmission(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	s.legacyCloudAgentRootTask = false
	req := agentTestRequest()
	req.GoalMode = true
	if err := db.Create(&model.CanvasProject{ID: req.CanvasID, UserID: "user", PayloadJSON: `{"nodes":[]}`}).Error; err != nil {
		t.Fatal(err)
	}
	run, err := s.CreateCloudAgentRun("user", req, "")
	if err != nil {
		t.Fatal(err)
	}
	if !run.GoalMode || run.GoalVerified || run.PermissionMode != "read_only" {
		t.Fatalf("目标初始状态错误: %+v", run)
	}
	req.GoalMode = false
	if _, err := s.CreateCloudAgentRun("user", req, ""); err == nil {
		t.Fatal("切换模式不能复用相同幂等键")
	}
	execution, state := agentInterjectionState(t, s, run.ID)
	state.Plan = []cloudAgentPlanItem{{ID: "1", Title: "分析剧情", Status: "done"}}
	state.PiAssistantResponses = 1
	interjectionSaveState(t, s, db, execution, &state)
	if err := s.completeCloudAgentPiRun("user", run.ID); err != nil {
		t.Fatal(err)
	}
	view, err := s.CloudAgentRun("user", run.ID)
	if err != nil || !view.GoalReady || view.GoalVerified {
		t.Fatalf("模型自报不能代替用户验收: %+v %v", view, err)
	}
	if s.AcceptCloudAgentGoal("other", run.ID) == nil {
		t.Fatal("不能验收他人的目标")
	}
	for range 2 {
		if err := s.AcceptCloudAgentGoal("user", run.ID); err != nil {
			t.Fatal(err)
		}
	}
	view, err = s.CloudAgentRun("user", run.ID)
	if err != nil || !view.GoalVerified || view.Status != "completed" {
		t.Fatalf("验收状态未恢复: %+v %v", view, err)
	}
}

func TestCloudAgentGoalPiRecovery(t *testing.T) {
	s, db, root := interjectionPiRoot(t)
	run, state := agentInterjectionState(t, s, root.ID)
	run.Status = "running"
	state.Request.GoalMode = true
	state.Request.Budget.MaxSteps = 10
	state.Step, state.PiAssistantResponses = 1, 1
	interjectionSaveState(t, s, db, run, &state)
	for i := 1; i <= 3; i++ {
		if err := s.completeCloudAgentPiRun("user", root.ID); err != nil {
			t.Fatal(err)
		}
		run, state = agentInterjectionState(t, s, root.ID)
		if i == 3 {
			if run.Status != "failed" || state.Goal.Verified || run.FailureMessage == "" {
				t.Fatalf("无进展未停止: %s", run.Status)
			}
			return
		}
		if run.Status != "running" || !cloudAgentPiResumePromptNudgesPlan(&state) || state.Goal.Stalled != i {
			t.Fatalf("未恢复目标: %s %+v", run.Status, state.Goal)
		}
		state.PiResumePrompt = ""
		state.Step++
		interjectionSaveState(t, s, db, run, &state)
	}
}

func TestCloudAgentGoalCompletion(t *testing.T) {
	run := &model.CloudAgentExecution{ID: "goal", Status: "running"}
	state := &cloudAgentRuntime{}
	if cloudAgentContinueGoal(run, state, false) || cloudAgentStepLimit(state.Request) != 0 {
		t.Fatal("普通对话不应进入目标循环")
	}
	state.Request.GoalMode = true
	if cloudAgentStepLimit(state.Request) != 64 {
		t.Fatal("目标模式缺少硬上限")
	}
	state.Request.Budget.MaxSteps = 3
	state.Plan = []cloudAgentPlanItem{{ID: "1", Title: "分析", Status: "done"}, {ID: "2", Title: "交付", Status: "doing"}}
	state.Goal.Stalled = 2
	if !cloudAgentContinueGoal(run, state, false) || run.Status != "running" || len(state.Canonical.Messages) != 1 {
		t.Fatal("有进展时应继续")
	}
	state.Step = 3
	if !cloudAgentContinueGoal(run, state, false) || run.Status != "failed" {
		t.Fatal("达到用户上限不能继续或宣称完成")
	}
	run.Status = "running"
	state.Plan[1].Status = "done"
	if cloudAgentContinueGoal(run, state, false) || !state.Goal.Ready || state.Goal.Verified {
		t.Fatal("最后一步完成应允许交付")
	}
	state.Goal = cloudAgentGoalProgress{MediaFailed: true}
	if !cloudAgentContinueGoal(run, state, false) || run.Status != "failed" || state.Goal.Verified {
		t.Fatal("媒体失败不能仅凭待办完成交付")
	}
}

func TestCloudAgentGoalResume(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	s.legacyCloudAgentRootTask = false
	req := agentTestRequest()
	req.GoalMode = true
	req.Budget.MaxSteps = 4
	if err := db.Create(&model.CanvasProject{ID: req.CanvasID, UserID: "user", PayloadJSON: `{"nodes":[]}`}).Error; err != nil {
		t.Fatal(err)
	}
	root, err := s.CreateCloudAgentRun("user", req, "")
	if err != nil {
		t.Fatal(err)
	}
	run, state := agentInterjectionState(t, s, root.ID)
	state.Step, state.Goal.Stalled = 2, 1
	state.Goal.PriorSocialKeys, state.SocialKeys = []string{"tikhub:prior"}, []string{"tikhub:current"}
	state.Plan = []cloudAgentPlanItem{{ID: "a", Title: "分析", Status: "doing"}}
	run.Status = "cancelled"
	interjectionSaveState(t, s, db, run, &state)
	req.ContinueGoal, req.Prompt, req.IdempotencyKey = true, "继续", "goal-resume-key"
	req.Budget.MaxCredits, req.Budget.MaxSteps = 50, 0
	child, err := s.CreateCloudAgentRun("user", req, root.ID)
	if err != nil {
		t.Fatal(err)
	}
	_, next := agentInterjectionState(t, s, child.ID)
	if keys := next.budgetSocialKeys(); len(keys) != 2 || keys[0] != "tikhub:prior" || keys[1] != "tikhub:current" || len(next.SocialKeys) != 0 {
		t.Fatal("续跑未继承累计社媒预算或重复展示历史消费")
	}
	if child.GoalPrompt != "分析剧情" || child.Step != 2 || next.Request.Budget.MaxSteps != 4 || next.Request.Budget.MaxCredits != 1 || len(next.Plan) != 1 || next.Goal.Stalled != 1 || len(next.budgetTaskIDs()) != 2 || next.budgetTaskIDs()[0] != root.ID {
		t.Fatalf("继续目标未保留检查点: %+v", next.Goal)
	}
	if replay, err := s.CreateCloudAgentRun("user", req, root.ID); err != nil || replay.ID != child.ID {
		t.Fatalf("继续目标重试未复用原轮: %v", err)
	}
}

func TestCloudAgentGoalGuards(t *testing.T) {
	state := &cloudAgentRuntime{Request: agentTestRequest(), Step: 2, Generations: 2, VideoSeconds: 6}
	state.Request.GoalMode = true
	state.Request.PermissionMode = "request_approval"
	state.Request.Budget.MaxGenerationTasks, state.Request.Budget.MaxVideoSeconds = 3, 10
	state.Plan = []cloudAgentPlanItem{{ID: "a", Title: "交付", Status: "doing"}}
	call := cloudAgentCall{}
	call.Function.Arguments = `{"items":[{"id":"b","title":"替换","status":"done"}]}`
	if _, err := cloudAgentApplyPlanUpdate(state, call); err == nil {
		t.Fatal("目标不能通过替换清单跳过未完成项")
	}
	var initial cloudAgentState
	req := state.Request
	req.Budget.MaxGenerationTasks, req.Budget.MaxVideoSeconds = 0, 50
	if err := initial.inheritGoal(&req, state); err != nil || req.Budget.MaxGenerationTasks != 3 || req.Budget.MaxVideoSeconds != 10 || initial.GoalGenerations != 2 || initial.GoalVideoSeconds != 6 {
		t.Fatalf("不能放宽累计生成预算: %v", err)
	}
	req.Budget.MaxSteps = 2
	if initial.inheritGoal(&req, state) == nil {
		t.Fatal("步数已耗尽仍允许续轮")
	}
	state.MediaBatch = &cloudAgentMediaBatch{Items: []cloudAgentMediaBatchItem{{Status: cloudAgentMediaBatchItemFailed}}}
	state.Goal.BatchIncomplete = state.incompleteGoalBatch()
	state.MediaBatch = &cloudAgentMediaBatch{Items: []cloudAgentMediaBatchItem{{Status: cloudAgentMediaBatchItemSucceeded}}}
	state.Plan[0].Status = "done"
	run := &model.CloudAgentExecution{ID: "goal", Status: "running"}
	if !cloudAgentContinueGoal(run, state, true) || run.Status != "failed" || state.Goal.Ready {
		t.Fatal("后批成功不能覆盖前批失败")
	}
}

func TestCloudAgentGoalAnswerKeepsBudgetAndReceipt(t *testing.T) {
	s, db, root := interjectionPiRoot(t)
	run, state := agentInterjectionState(t, s, root.ID)
	state.Request.GoalMode = true
	state.Request.Budget.MaxSteps = 5
	state.Request.ActionContract = cloudAgentActionContractFor("创建短剧作品", nil)
	state.Step = 3
	state.Goal.Prompt = "创建短剧作品"
	state.Plan = []cloudAgentPlanItem{{ID: "a", Title: "创建作品", Status: "doing"}}
	state.ConfirmationRounds = 1
	state.ConfirmationFingerprints = []string{strings.Repeat("a", 64)}
	state.PendingConfirmationFingerprint = state.ConfirmationFingerprints[0]
	run.Status = "completed"
	interjectionSaveState(t, s, db, run, &state)
	if s.AcceptCloudAgentGoal("user", run.ID) == nil {
		t.Fatal("等待回答不能验收")
	}
	req := agentTestRequest()
	req.GoalMode, req.Prompt, req.IdempotencyKey = true, "第二种", "goal-answer-key"
	child, err := s.CreateCloudAgentRun("user", req, root.ID)
	if err != nil {
		t.Fatal(err)
	}
	_, next := agentInterjectionState(t, s, child.ID)
	if child.GoalPrompt != state.Goal.Prompt || next.Request.Budget.MaxSteps != 5 || next.Step != 3 || len(next.Plan) != 1 || cloudAgentActionContractSatisfied(&next) {
		t.Fatal("回答问题后丢失了目标、操作要求或用量")
	}
}
