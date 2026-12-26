package app

import (
	"encoding/json"
	"strings"
	"testing"

	agenttool "yingce/backend/internal/agent/tool"
	"yingce/backend/internal/model"
)

func TestTeamCanvasAgentTeamBillingAndConversationIsolation(t *testing.T) {
	t.Run("legacy", func(t *testing.T) { testTeamCanvasAgentTeamBilling(t, true) })
	t.Run("pi", func(t *testing.T) { testTeamCanvasAgentTeamBilling(t, false) })
}

func testTeamCanvasAgentTeamBilling(t *testing.T, legacy bool) {
	s, db := newTeamTextTestService(t)
	s.legacyCloudAgentRootTask = legacy
	canvas := model.CanvasProject{ID: "agent-canvas", UserID: model.TeamContentKey("team"), PayloadJSON: `{"nodes":[]}`}
	if err := db.Create(&canvas).Error; err != nil {
		t.Fatal(err)
	}
	var before model.CreditAccount
	if err := db.First(&before, "user_id = ?", "worker").Error; err != nil {
		t.Fatal(err)
	}
	var walletsBefore []model.CreditAccount
	if err := db.Where("team_id <> ''").Order("id").Find(&walletsBefore).Error; err != nil {
		t.Fatal(err)
	}
	req := agentTestRequest()
	req.PermissionMode = "auto"
	run, err := s.CreateCloudAgentRun("worker", req, "")
	if err != nil {
		t.Fatal(err)
	}
	replay, err := s.CreateCloudAgentRun("worker", req, "")
	if err != nil || replay.ID != run.ID {
		t.Fatalf("团队身份推导不能破坏幂等重放：%v", err)
	}
	var task model.Task
	billedTaskID := run.ID
	if !legacy {
		execution, err := s.repo.CloudAgent("worker", run.ID)
		if err != nil {
			t.Fatal(err)
		}
		state, err := cloudAgentDecode(execution)
		if err != nil {
			t.Fatal(err)
		}
		step := creationTextRequest()
		step.ProjectID, step.Operation = canvas.ID, cloudAgentStepOperation
		if err := s.enqueueCloudAgentTask(execution, &state, step, nil); err != nil {
			t.Fatal(err)
		}
		billedTaskID = state.ActiveTaskID
	}
	if err := db.First(&task, "id = ?", billedTaskID).Error; err != nil {
		t.Fatal(err)
	}
	var order model.BillingOrder
	if err := db.First(&order, "id = ?", task.BillingOrderID).Error; err != nil {
		t.Fatal(err)
	}
	if task.UserID != "worker" || order.UserID != "worker" || order.TeamID != "team" || order.BillingAccountID != model.TeamMemberCreditAccountID("worker-member") {
		t.Fatalf("付款人必须为真实成员：task=%+v order=%+v", task, order)
	}
	var after model.CreditAccount
	if err := db.First(&after, "user_id = ?", "worker").Error; err != nil {
		t.Fatal(err)
	}
	if before.AvailableMicrocredits != after.AvailableMicrocredits || before.ReservedMicrocredits != after.ReservedMicrocredits || order.AmountMicrocredits <= 0 {
		t.Fatalf("普通成员的个人钱包不得扣款：before=%+v after=%+v order=%+v", before, after, order)
	}
	var walletsAfter []model.CreditAccount
	if err := db.Where("team_id <> ''").Order("id").Find(&walletsAfter).Error; err != nil {
		t.Fatal(err)
	}
	beforeJSON, _ := json.Marshal(walletsBefore)
	afterJSON, _ := json.Marshal(walletsAfter)
	if string(beforeJSON) == string(afterJSON) {
		t.Fatal("普通成员 Agent 必须从本人团队额度扣款")
	}
	var memberAfter model.CreditAccount
	if err := db.First(&memberAfter, "id = ?", order.BillingAccountID).Error; err != nil {
		t.Fatal(err)
	}
	for _, account := range walletsBefore {
		if account.ID == memberAfter.ID && account.AvailableMicrocredits-memberAfter.AvailableMicrocredits != order.AmountMicrocredits {
			t.Fatal("成员团队额度未正确预留")
		}
	}
	if _, err := s.CloudAgentRun("user", run.ID); err == nil {
		t.Fatal("其他团队成员不能读取个人 Agent 运行")
	}
	page, err := s.CloudAgentConversations("user", canvas.ID, "", 20)
	if err != nil || len(page.Items) != 0 {
		t.Fatalf("共享画布不得共享个人会话：page=%+v err=%v", page, err)
	}
	if _, err := s.CreateCloudAgentRun("user", req, ""); err == nil {
		t.Fatal("不同成员不能在同一共享画布同时启动 Agent")
	}
	execution, err := s.repo.CloudAgent("worker", run.ID)
	if err != nil {
		t.Fatal(err)
	}
	state, err := cloudAgentDecode(execution)
	if err != nil || !state.Request.TeamCanvas {
		t.Fatalf("团队画布身份没有持久化：%v", err)
	}
	if !cloudAgentToolAllowed(state.Request, agenttool.CanvasApplyOps) || !cloudAgentToolAllowed(state.Request, agenttool.GenerateMedia) || cloudAgentToolAllowed(state.Request, agenttool.WorkspaceCanvasCreate) {
		t.Fatal("团队 Agent 必须允许画布编辑与媒体生成，并保留跨空间操作边界")
	}
}

func TestTeamCanvasAgentAccessRequiresCurrentTeamAndFeature(t *testing.T) {
	s, db := newTeamTextTestService(t)
	for _, item := range []model.CanvasProject{
		{ID: "team-canvas", UserID: model.TeamContentKey("team"), PayloadJSON: `{"nodes":[]}`},
		{ID: "foreign-canvas", UserID: "other", PayloadJSON: `{"nodes":[]}`},
		{ID: "personal-canvas", UserID: "worker", PayloadJSON: `{"nodes":[]}`},
	} {
		if err := db.Create(&item).Error; err != nil {
			t.Fatal(err)
		}
	}
	if _, err := cloudAgentCanvas(s.repo, "worker", "foreign-canvas"); err == nil {
		t.Fatal("成员关系不能授权读取其他人的个人画布")
	}
	if _, err := cloudAgentCanvas(s.repo, "other", "team-canvas"); err == nil {
		t.Fatal("非成员不能读取团队画布")
	}
	if _, err := cloudAgentCanvas(s.repo, "worker", "team-canvas"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UpdateFeatureAvailability(&model.User{ID: "admin", Role: model.UserRoleAdmin}, FeatureAvailability{TeamsEnabled: false, CreditsEnabled: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := cloudAgentCanvas(s.repo, "worker", "team-canvas"); err == nil {
		t.Fatal("关闭团队功能后 Agent 不能访问共享画布")
	}
	req := agentTestRequest()
	req.CanvasID, req.TeamCanvas = "personal-canvas", true
	run, err := s.CreateCloudAgentRun("worker", req, "")
	if err != nil {
		t.Fatal(err)
	}
	execution, err := s.repo.CloudAgent("worker", run.ID)
	if err != nil {
		t.Fatal(err)
	}
	state, err := cloudAgentDecode(execution)
	if err != nil || state.Request.TeamCanvas {
		t.Fatalf("客户端不能伪造团队画布标记：%v", err)
	}
}

func TestTeamCanvasAgentMutationAndMembershipRevocation(t *testing.T) {
	s, db := newTeamTextTestService(t)
	canvas := model.CanvasProject{ID: "agent-canvas", UserID: model.TeamContentKey("team"), PayloadJSON: `{"nodes":[]}`}
	if err := db.Create(&canvas).Error; err != nil {
		t.Fatal(err)
	}
	doc, _ := creationDocument(canvas.PayloadJSON)
	call := cloudAgentCall{ID: "team-write"}
	call.Function.Name = agenttool.CanvasApplyOps
	arguments, _ := json.Marshal(map[string]any{"snapshotHash": cloudAgentCanvasHash(doc), "ops": []map[string]any{{"type": "add_node", "id": "team-note", "nodeType": "text", "title": "团队笔记", "content": "成员 Agent 写入", "x": 24.0, "y": 48.0}}})
	call.Function.Arguments = string(arguments)
	policy, err := s.RuntimePolicy()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := applyCloudAgentCanvas(s.repo, "worker", canvas.ID, call, policy); err != nil {
		t.Fatal(err)
	}
	shared, err := s.repo.CanvasProjectForUser(canvas.UserID, canvas.ID)
	if err != nil || !strings.Contains(shared.PayloadJSON, "成员 Agent 写入") {
		t.Fatalf("修改未保存到团队画布：%v", err)
	}
	if _, err := s.repo.CanvasProjectForUser("worker", canvas.ID); err == nil {
		t.Fatal("普通个人画布 API 不应获得团队访问权限")
	}
	state := &cloudAgentRuntime{Request: CloudAgentRequest{CanvasID: canvas.ID, TeamCanvas: true, ContextScope: []string{"canvas"}}}
	read := cloudAgentCall{ID: "team-read"}
	read.Function.Name, read.Function.Arguments = agenttool.CanvasGetState, `{}`
	if _, err := cloudAgentReadToolCached(s.repo, "worker", state, read, s); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.TeamMembership{}).Where("id = ?", "worker-member").Update("status", model.TeamLeft).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := cloudAgentReadToolCached(s.repo, "worker", state, read, s); err == nil {
		t.Fatal("已离队成员不能复用共享画布读取缓存")
	}
	if _, err := applyCloudAgentCanvas(s.repo, "worker", canvas.ID, call, policy); err == nil {
		t.Fatal("已离队成员不能继续写共享画布")
	}
	if _, err := s.CreateCloudAgentRun("worker", agentTestRequest(), ""); err == nil {
		t.Fatal("已离队成员不能新建团队画布 Agent")
	}
}

func TestTeamCanvasAgentInsufficientTeamCreditsCannotUsePersonalWallet(t *testing.T) {
	s, db := newTeamTextTestService(t)
	if err := db.Create(&model.CanvasProject{ID: "agent-canvas", UserID: model.TeamContentKey("team"), PayloadJSON: `{"nodes":[]}`}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.CreditAccount{}).Where("id = ?", model.TeamMemberCreditAccountID("worker-member")).Update("available_microcredits", 0).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateCloudAgentRun("worker", agentTestRequest(), ""); err == nil {
		t.Fatal("团队额度不足必须失败，不能扣个人钱包")
	}
	var personal model.CreditAccount
	if err := db.First(&personal, "user_id = ?", "worker").Error; err != nil {
		t.Fatal(err)
	}
	if personal.AvailableMicrocredits != 1234 || personal.ReservedMicrocredits != 0 {
		t.Fatalf("个人钱包被误扣：%+v", personal)
	}
}
