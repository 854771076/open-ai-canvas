package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

const teamBillingSource = "team"

type teamTaskContext struct {
	ActorID       string `json:"actorId"`
	TeamID        string `json:"teamId"`
	MembershipID  string `json:"membershipId"`
	BillingSource string `json:"billingSource"`
}

func (s *Service) teamTaskContext(actorID, teamID string) (*teamTaskContext, error) {
	if err := s.RequireFeature(FeatureTeams); err != nil {
		return nil, err
	}
	member, err := s.requireTeamMember(actorID, teamID, false)
	if err != nil {
		return nil, err
	}
	actor, err := s.repo.User(actorID)
	if err != nil {
		return nil, err
	}
	if actor.Status != model.UserStatusActive {
		return nil, Forbidden("账号已被禁用")
	}
	if err := s.RequireFeature(FeatureCredits); err != nil {
		return nil, err
	}
	return &teamTaskContext{ActorID: actorID, TeamID: teamID, MembershipID: member.ID, BillingSource: teamBillingSource}, nil
}

// 只改变付款账户；任务、会话和模型身份仍属于真实发起成员。
func bindTeamTaskBilling(workspace *teamTaskContext, order *model.BillingOrder) error {
	if workspace == nil {
		return nil
	}
	if workspace.BillingSource != teamBillingSource || order == nil || order.UserID != workspace.ActorID {
		return BadAuthRequest("未取得有效的团队计费订单")
	}
	order.TeamID, order.MembershipID = workspace.TeamID, workspace.MembershipID
	order.BillingAccountID = model.TeamMemberCreditAccountID(workspace.MembershipID)
	if !isCloudAgentTaskOperation(order.Scene) {
		if order.Capability == "text" {
			order.Scene = "team_text"
		} else {
			order.Scene = "team_media"
		}
	}
	order.ChargeLimitSet, order.ChargeLimitMicrocredits = true, order.AmountMicrocredits
	return nil
}

func isCloudAgentTaskOperation(operation string) bool {
	return operation == cloudAgentOperation || operation == cloudAgentStepOperation || operation == cloudAgentContextCompactionOperation
}

func (s *Service) TeamWorkspaceTask(actorID, teamID string, req CreateTaskRequest, quoteOnly bool) (any, error) {
	workspace, err := s.teamTaskContext(actorID, teamID)
	if err != nil {
		return nil, err
	}
	mode := stringValue(req.Input["mode"])
	expectedTypes := map[string]string{"text": "canvas_text", "image": "canvas_image", "video": "canvas_video", "audio": "canvas_audio"}
	if expectedTypes[mode] == "" || (req.Type != expectedTypes[mode] && !(mode == "video" && strings.HasPrefix(req.Type, "video_"))) || taskInputUsesCustomChannel(req.Input) || taskInputUsesWorkflowProvider(req.Input) || req.Input["agentRequests"] != nil {
		return nil, BadAuthRequest("团队空间仅支持系统模型的文本、图片、视频和音频生成")
	}
	storageKey := model.TeamContentKey(teamID)
	if req.ProjectID != "" {
		if _, err := s.repo.CanvasProjectMetadataForUser(storageKey, req.ProjectID); err != nil {
			return nil, teamNotFound(err)
		}
	}
	var id, digest string
	if !quoteOnly {
		if strings.TrimSpace(req.IdempotencyKey) == "" || len(req.IdempotencyKey) > 160 {
			return nil, BadAuthRequest("请提供有效的提交标识")
		}
		if workspace.BillingSource == teamBillingSource && (req.MaxChargeMicrocredits == nil || *req.MaxChargeMicrocredits < 0) {
			return nil, BadAuthRequest("请先确认团队积分上限")
		}
		identity := sha256.Sum256([]byte(workspace.MembershipID + "\x00" + req.IdempotencyKey))
		id = hex.EncodeToString(identity[:16])
		raw, err := json.Marshal(req)
		if err != nil {
			return nil, err
		}
		hash := sha256.Sum256(raw)
		digest = hex.EncodeToString(hash[:])
		if saved, err := s.repo.TaskForUser(storageKey, id); err == nil {
			if saved.SubmissionHash != digest {
				return nil, BadAuthRequest("同一提交标识不能修改生成参数")
			}
			return taskForOutput(*saved), nil
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}
	if mode == "text" {
		// 团队文本调用保留可核验的输出上限；媒体参数继续使用正常能力准入。
		input := make(map[string]any, len(req.Input)+1)
		for key, value := range req.Input {
			input[key] = value
		}
		req.Input = input
		options := make(map[string]any)
		if current, ok := input["textOptions"].(map[string]any); ok {
			for key, value := range current {
				options[key] = value
			}
		}
		options["maxOutputTokens"] = 1024
		input["maxOutputTokens"] = 1024
		input["textOptions"] = options
	}
	prepared := &creationTaskPreparation{}
	req.creationPrepare, req.workspace = prepared, workspace
	task, err := s.CreateTask(actorID, req)
	if err != nil {
		return nil, err
	}
	order := prepared.Order
	maxCharge := int64(0)
	if order != nil {
		maxCharge = order.AmountMicrocredits
	}
	if quoteOnly {
		return map[string]any{"maxChargeMicrocredits": maxCharge, "billingSource": workspace.BillingSource}, nil
	}
	if workspace.BillingSource == teamBillingSource && (order == nil || order.AmountMicrocredits > *req.MaxChargeMicrocredits) {
		return nil, teamError(409, "team_text_quote_changed", "当前报价超过已确认上限，请重新报价")
	}
	var input map[string]any
	if err := json.Unmarshal([]byte(task.InputJSON), &input); err != nil {
		return nil, err
	}
	if err := s.protectTaskSecrets(input); err != nil {
		return nil, err
	}
	encoded, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}
	task.InputJSON = string(encoded)
	task.ID, task.SubmissionHash = id, digest
	task.AuthorizedChargeMicrocredits = maxCharge
	if order != nil {
		task.BillingOrderID = order.ID
		order.TaskID, order.IdempotencyKey = id, "task:"+id
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		return nil, err
	}
	if err := s.createTaskWithinStorageQuota(task, order, policy); err != nil {
		if saved, lookupErr := s.repo.TaskForUser(storageKey, id); lookupErr == nil && saved.SubmissionHash == digest {
			return taskForOutput(*saved), nil
		}
		return nil, teamWalletError(err)
	}
	return taskForOutput(*task), nil
}

func (s *Service) taskModelActor(task *model.Task) (string, error) {
	workspace, err := decodeTeamTaskContext(task)
	if err != nil {
		return "", err
	}
	if workspace != nil {
		return workspace.ActorID, nil
	}
	teamID, team := model.TeamIDFromContentKey(task.UserID)
	if !team {
		return task.UserID, nil
	}
	order, err := s.repo.BillingOrder(task.BillingOrderID)
	if err != nil {
		return "", err
	}
	if order.TaskID != task.ID || order.TeamID != teamID || order.UserID == "" {
		return "", repository.ErrTeamWalletForbidden
	}
	return order.UserID, nil
}

func decodeTeamTaskContext(task *model.Task) (*teamTaskContext, error) {
	if strings.TrimSpace(task.InputJSON) == "" {
		return nil, nil
	}
	var input struct {
		Workspace *teamTaskContext `json:"workspace"`
	}
	if err := json.Unmarshal([]byte(task.InputJSON), &input); err != nil {
		return nil, err
	}
	if input.Workspace == nil {
		return nil, nil
	}
	w := input.Workspace
	if w.ActorID == "" || w.TeamID == "" || w.MembershipID == "" || w.BillingSource != teamBillingSource || (task.UserID != w.ActorID && task.UserID != model.TeamContentKey(w.TeamID)) {
		return nil, repository.ErrTeamWalletForbidden
	}
	return w, nil
}

func (s *Service) authorizeQueuedTeamTask(task *model.Task, teamID string) error {
	workspace, err := decodeTeamTaskContext(task)
	if err != nil {
		return err
	}
	if workspace != nil {
		if workspace.TeamID != teamID {
			return repository.ErrTeamWalletForbidden
		}
		current, err := s.teamTaskContext(workspace.ActorID, teamID)
		if err != nil {
			return err
		}
		if *current != *workspace {
			return repository.ErrTeamWalletForbidden
		}
		if task.ProjectID != "" {
			if _, err := s.repo.CanvasProjectMetadataForUser(model.TeamContentKey(teamID), task.ProjectID); err != nil {
				return teamNotFound(err)
			}
		}
		order, err := s.repo.BillingOrder(task.BillingOrderID)
		if err != nil {
			return err
		}
		if order.TaskID != task.ID || order.UserID != workspace.ActorID || order.TeamID != teamID || order.MembershipID != workspace.MembershipID || order.BillingAccountID != model.TeamMemberCreditAccountID(workspace.MembershipID) {
			return repository.ErrTeamWalletForbidden
		}
		return nil
	}
	if err := s.RequireFeature(FeatureTeams); err != nil {
		return err
	}
	if err := s.RequireFeature(FeatureCredits); err != nil {
		return err
	}
	order, err := s.repo.BillingOrder(task.BillingOrderID)
	if err != nil {
		return err
	}
	member, err := s.requireTeamMember(order.UserID, teamID, false)
	if err != nil {
		return err
	}
	if order.TeamID != teamID || member.ID != order.MembershipID {
		return repository.ErrTeamWalletForbidden
	}
	return nil
}
