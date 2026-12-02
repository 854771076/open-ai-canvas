package app

import (
	"testing"

	"yingce/backend/internal/model"
)

func TestTeamWorkspaceMediaQuoteSubmissionAndPayer(t *testing.T) {
	for _, tc := range []struct {
		mode     string
		protocol model.ChannelInterfaceType
	}{
		{"image", model.ChannelInterfaceOpenAIImage},
		{"video", model.ChannelInterfaceVolcengineArkVideo},
		{"audio", model.ChannelInterfaceOpenAIAudio},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			s, db := newTeamTextTestService(t)
			if _, err := s.UpdateFeatureAvailability(&model.User{ID: "admin", Role: model.UserRoleAdmin}, FeatureAvailability{TeamsEnabled: true, CreditsEnabled: true, TaskCenterEnabled: true, ImageWorkbenchEnabled: true, VideoWorkbenchEnabled: true}); err != nil {
				t.Fatal(err)
			}
			name := tc.mode + "-team-model"
			profile := DefaultModelCapabilityConfigForModel(string(tc.protocol), name)
			if tc.mode == "image" {
				profile.Image.Parameters = nil
				profile.Image.Size = ImageSizeConfig{Parameter: "size", Values: []string{"1024x1024"}, Default: "1024x1024"}
				profile.Image.Quality = ImageQualityConfig{Supported: false, Default: "auto"}
				profile.Image.Resolution = ImageResolutionConfig{Supported: false, Default: "auto"}
			}
			for _, row := range []any{
				&model.ChannelModel{ID: "media-model", ChannelID: "channel", ModelKey: name, Capability: tc.mode, Protocol: tc.protocol, CapabilityConfigJSON: mustEncodeModelCapabilityConfig(t, profile), BillingMode: "fixed_request", UnitPriceMicrocredits: 100, PriceConfigured: true, Enabled: true},
				&model.ChannelModelPriceTier{ID: "media-tier", ChannelModelID: "media-model", SelectorKey: "{}", SelectorJSON: "{}", BillingMode: "fixed_request", UnitPriceMicrocredits: 100, PriceConfigured: true, Enabled: true},
				&model.CanvasProject{ID: "team-canvas", UserID: model.TeamContentKey("team"), PayloadJSON: `{"nodes":[]}`},
			} {
				if err := db.Create(row).Error; err != nil {
					t.Fatal(err)
				}
			}
			input := map[string]any{"mode": tc.mode, "prompt": "团队生成测试", "config": map[string]any{"channelId": "channel", "model": name}}
			req := CreateTaskRequest{ProjectID: "team-canvas", Type: "canvas_" + tc.mode, Prompt: "团队生成测试", Model: name, Input: input, IdempotencyKey: "media-once"}
			quote, err := s.TeamWorkspaceTask("worker", "team", req, true)
			if err != nil {
				t.Fatal(err)
			}
			priced := quote.(map[string]any)
			limit := priced["maxChargeMicrocredits"].(int64)
			if priced["billingSource"] != teamBillingSource || limit != 50 {
				t.Fatalf("报价没有使用真实成员定价及团队额度：%v", priced)
			}
			req.MaxChargeMicrocredits = &limit
			created, err := s.TeamWorkspaceTask("worker", "team", req, false)
			if err != nil {
				t.Fatal(err)
			}
			task := created.(*model.Task)
			if task.UserID != model.TeamContentKey("team") {
				t.Fatalf("任务未归团队：%s", task.UserID)
			}
			stored, err := s.repo.Task(task.ID)
			if err != nil {
				t.Fatal(err)
			}
			if actor, err := s.taskModelActor(stored); err != nil || actor != "worker" {
				t.Fatalf("模型身份错误：%s %v", actor, err)
			}
			if err := s.authorizeQueuedTeamTask(stored, "team"); err != nil {
				t.Fatal(err)
			}
			order, err := s.repo.BillingOrder(task.BillingOrderID)
			if err != nil || order.BillingAccountID != model.TeamMemberCreditAccountID("worker-member") || order.TeamID != "team" {
				t.Fatalf("媒体付款账户错误：%+v %v", order, err)
			}
			replayed, err := s.TeamWorkspaceTask("worker", "team", req, false)
			if err != nil || replayed.(*model.Task).ID != task.ID {
				t.Fatalf("媒体重复提交失去幂等性：%v", err)
			}
			var personal model.CreditAccount
			if err := db.First(&personal, "user_id = ?", "worker").Error; err != nil {
				t.Fatal(err)
			}
			if personal.AvailableMicrocredits != 1234 || personal.ReservedMicrocredits != 0 {
				t.Fatal("媒体生成误扣个人钱包")
			}
		})
	}
}

func TestTeamAgentMediaQuoteUsesTeamContentAndPayer(t *testing.T) {
	s, db, args := agentMediaFixture(t)
	if _, err := s.UpdateFeatureAvailability(&model.User{ID: "admin", Role: model.UserRoleAdmin}, FeatureAvailability{TeamsEnabled: true, CreditsEnabled: true, VideoWorkbenchEnabled: true, ImageWorkbenchEnabled: true}); err != nil {
		t.Fatal(err)
	}
	for _, row := range []any{&model.Team{ID: "team", Name: "团队", OwnerUserID: "user", Status: model.TeamActive}, &model.TeamMembership{ID: "member", TeamID: "team", UserID: "user", Role: model.TeamOwner, Status: model.TeamActive}} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	owner := model.TeamContentKey("team")
	if err := db.Model(&model.CanvasProject{}).Where("id = ?", "agent-canvas").Update("user_id", owner).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.Resource{}).Where("user_id = ?", "user").Update("user_id", owner).Error; err != nil {
		t.Fatal(err)
	}
	state := &cloudAgentRuntime{Request: agentTestRequest()}
	state.Request.TeamCanvas = true
	run := &model.CloudAgentExecution{ID: "preview-root", UserID: "user", CanvasID: "agent-canvas"}
	req, _, err := s.prepareCloudAgentMedia(run, state, agentMediaCall(args))
	if err != nil {
		t.Fatal(err)
	}
	if req.workspace == nil || req.workspace.TeamID != "team" || req.workspace.ActorID != "user" {
		t.Fatal("媒体审批前准入丢失团队作用域")
	}
	preparation := &creationTaskPreparation{}
	req.creationPrepare = preparation
	task, err := s.CreateTask("user", req)
	if err != nil {
		t.Fatal(err)
	}
	if task.UserID != owner || preparation.Order == nil || preparation.Order.BillingAccountID != model.TeamMemberCreditAccountID("member") {
		t.Fatal("媒体预报价未使用团队资源和本人额度")
	}
}
