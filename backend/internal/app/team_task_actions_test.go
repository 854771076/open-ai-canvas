package app

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"yingce/backend/internal/model"
)

func createTeamActionTask(t *testing.T, s *Service) *model.Task {
	t.Helper()
	req := creationTextRequest()
	req.Operation, req.IdempotencyKey = "text", newID()
	quote, err := s.TeamWorkspaceTask("worker", "team", req, true)
	if err != nil {
		t.Fatal(err)
	}
	limit := quote.(map[string]any)["maxChargeMicrocredits"].(int64)
	req.MaxChargeMicrocredits = &limit
	created, err := s.TeamWorkspaceTask("worker", "team", req, false)
	if err != nil {
		t.Fatal(err)
	}
	task, err := s.repo.Task(created.(*model.Task).ID)
	if err != nil {
		t.Fatal(err)
	}
	return task
}

func TestTeamTaskActionsKeepOriginalPayerAndLimit(t *testing.T) {
	s, db := newTeamTextTestService(t)
	task := createTeamActionTask(t, s)
	for _, actor := range []string{"user", "outsider"} {
		for _, action := range []string{"cancel", "retry", "recover-media", "query-provider"} {
			if _, err := s.TeamWorkspaceTaskAction(t.Context(), actor, "team", task.ID, action); err == nil {
				t.Fatalf("%s 可以操作其他成员任务：%s", actor, action)
			}
		}
	}
	if _, err := s.TeamWorkspaceTaskAction(t.Context(), "worker", "team", task.ID, "cancel"); err != nil {
		t.Fatal(err)
	}
	saved, _ := s.repo.Task(task.ID)
	if saved.CancellationActorID != "worker" {
		t.Fatal("取消审计丢失真实成员")
	}
	retried, err := s.TeamWorkspaceTaskAction(t.Context(), "worker", "team", task.ID, "retry")
	if err != nil {
		t.Fatal(err)
	}
	next := retried.(*model.Task)
	order, err := s.repo.BillingOrder(next.BillingOrderID)
	if err != nil || order.UserID != "worker" || order.BillingAccountID != model.TeamMemberCreditAccountID("worker-member") || order.ID == task.BillingOrderID {
		t.Fatalf("重试付款身份错误：%+v %v", order, err)
	}
	if _, err := s.TeamWorkspaceTaskAction(t.Context(), "worker", "team", task.ID, "cancel"); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.Task{}).Where("id = ?", task.ID).Update("authorized_charge_microcredits", 0).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.TeamWorkspaceTaskAction(t.Context(), "worker", "team", task.ID, "retry"); err == nil {
		t.Fatal("重试越过原确认上限")
	}
	if err := db.Model(&model.Task{}).Where("id = ?", task.ID).Update("authorized_charge_microcredits", task.AuthorizedChargeMicrocredits).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.CreditAccount{}).Where("id = ?", model.TeamMemberCreditAccountID("worker-member")).Update("available_microcredits", 0).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.TeamWorkspaceTaskAction(t.Context(), "worker", "team", task.ID, "retry"); err == nil {
		t.Fatal("团队额度不足时重试成功")
	}
	var personal model.CreditAccount
	if err := db.First(&personal, "user_id = ?", "worker").Error; err != nil {
		t.Fatal(err)
	}
	if personal.AvailableMicrocredits != 1234 || personal.ReservedMicrocredits != 0 {
		t.Fatal("重试误扣个人钱包")
	}
	if err := db.Model(&model.TeamMembership{}).Where("id = ?", "worker-member").Update("status", model.TeamLeft).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.TeamWorkspaceTaskAction(t.Context(), "worker", "team", task.ID, "retry"); err == nil {
		t.Fatal("离队仍能操作")
	}
}

func TestTeamTaskMediaRecoveryUsesFrozenBillingIdentity(t *testing.T) {
	for _, admin := range []bool{false, true} {
		t.Run(map[bool]string{false: "member", true: "admin"}[admin], func(t *testing.T) {
			s, db := newTeamTextTestService(t)
			task := createTeamActionTask(t, s)
			checkpoint, err := json.Marshal(&mediaCheckpoint{Mode: "image", StartedAt: time.Now(), Items: []mediaCheckpointItem{{ResourceID: "already-saved"}}})
			if err != nil {
				t.Fatal(err)
			}
			sealed, err := s.encryptSettingSecret(string(checkpoint))
			if err != nil {
				t.Fatal(err)
			}
			if err := db.Model(task).Updates(map[string]any{"type": "canvas_image", "status": model.TaskStatusFailed, "media_recovery_json": sealed}).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Create(&model.ApiCallLog{ID: "recovery-log", UserID: task.UserID, TaskID: task.ID}).Error; err != nil {
				t.Fatal(err)
			}
			var recovered *model.Task
			if admin {
				// 历史产物的管理员恢复不依赖付款成员当前仍在团队。
				if err := db.Model(&model.TeamMembership{}).Where("id = ?", "worker-member").Update("status", model.TeamLeft).Error; err != nil {
					t.Fatal(err)
				}
				recovered, err = s.AdminRecoverTaskMedia(&model.User{ID: "admin", Role: model.UserRoleAdmin}, "recovery-log", "")
			} else {
				result, actionErr := s.TeamWorkspaceTaskAction(t.Context(), "worker", "team", task.ID, "recover-media")
				err = actionErr
				if result != nil {
					recovered = result.(*model.Task)
				}
			}
			if err != nil || recovered == nil || recovered.Status != model.TaskStatusQueued {
				t.Fatalf("团队恢复失败：%+v %v", recovered, err)
			}
			order, _ := s.repo.BillingOrder(task.BillingOrderID)
			if order.BillingAccountID != model.TeamMemberCreditAccountID("worker-member") {
				t.Fatal("恢复更换付款账户")
			}
			saved, _ := s.repo.Task(task.ID)
			order.MembershipID = "other-member"
			if err := validateTaskBillingIdentity(saved, order); err == nil {
				t.Fatal("接受伪造付款身份")
			}
		})
	}
}

func TestTeamTaskQueryProviderDoesNotRejectValidOrderIdentity(t *testing.T) {
	s, db := newTeamTextTestService(t)
	task := createTeamActionTask(t, s)
	if err := db.Model(task).Updates(map[string]any{"type": "canvas_video", "status": model.TaskStatusFailed, "provider_request_id": "upstream"}).Error; err != nil {
		t.Fatal(err)
	}
	_, err := s.TeamWorkspaceTaskAction(t.Context(), "worker", "team", task.ID, "query-provider")
	if err == nil || strings.Contains(err.Error(), "归属不一致") {
		t.Fatalf("未通过合法订单校验：%v", err)
	}
}

func TestTeamAgentInheritsSharedMediaWithoutPrivateConversation(t *testing.T) {
	for _, owner := range []string{"t:team", "teammate", "private-user", "t:other-team"} {
		t.Run(owner, func(t *testing.T) {
			s, db, _ := agentMediaFixture(t)
			seedAgentMediaVersion(t, s, db)
			if _, err := s.UpdateFeatureAvailability(&model.User{ID: "admin", Role: model.UserRoleAdmin}, FeatureAvailability{TeamsEnabled: true, CreditsEnabled: true, VideoWorkbenchEnabled: true, ImageWorkbenchEnabled: true}); err != nil {
				t.Fatal(err)
			}
			for _, row := range []any{&model.Team{ID: "team", Name: "团队", OwnerUserID: "user", Status: model.TeamActive}, &model.TeamMembership{ID: "member", TeamID: "team", UserID: "user", Role: model.TeamOwner, Status: model.TeamActive}} {
				if err := db.Create(row).Error; err != nil {
					t.Fatal(err)
				}
			}
			source, err := s.repo.Task("original-task")
			if err != nil {
				t.Fatal(err)
			}
			var input map[string]any
			if err := json.Unmarshal([]byte(source.InputJSON), &input); err != nil {
				t.Fatal(err)
			}
			if owner == "teammate" {
				input["workspace"] = &teamTaskContext{ActorID: owner, TeamID: "team", MembershipID: "former-member", BillingSource: teamBillingSource}
			}
			raw, _ := json.Marshal(input)
			if err := db.Model(source).Updates(map[string]any{"user_id": owner, "input_json": string(raw), "prompt": "来源成员的私有对话"}).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Model(&model.CanvasProject{}).Where("id = ?", "agent-canvas").Update("user_id", "t:team").Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Model(&model.Resource{}).Where("user_id = ?", "user").Update("user_id", "t:team").Error; err != nil {
				t.Fatal(err)
			}
			call := cloudAgentCall{ID: "inherit-shared"}
			call.Function.Name, call.Function.Arguments = "generate_media", `{"mode":"video","prompt":"修改结尾","inheritFromNodeId":"original","channelId":"channel","channelModelKey":"seedance-test"}`
			state := &cloudAgentRuntime{Request: agentTestRequest()}
			state.Request.TeamCanvas = true
			req, _, err := s.prepareCloudAgentMedia(&model.CloudAgentExecution{ID: "run", UserID: "user", CanvasID: "agent-canvas"}, state, call)
			if owner == "private-user" || owner == "t:other-team" {
				if err == nil {
					t.Fatal("继承了画布外的私有任务")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(req.Prompt, "修改结尾") || strings.Contains(mustJSON(req.Input), "来源成员的私有对话") {
				t.Fatal("继承泄漏私有对话")
			}
			if req.workspace == nil || req.workspace.ActorID != "user" || req.workspace.TeamID != "team" {
				t.Fatal("继承改变新任务付款身份")
			}
		})
	}
}
