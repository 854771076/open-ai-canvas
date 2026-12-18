package app

import (
	"encoding/json"
	"time"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func clientMCPSourceRequest(p *ProductionPrincipal, req clientMCPRequest, args map[string]json.RawMessage) string {
	return productionDigest([]any{p.CredentialID, req.WorkspaceID, req.CanvasID, args})
}

func (s *Service) clientMCPSourceView(row *model.ClientMCPMediaSource) (map[string]any, error) {
	var choices []cloudAgentMediaSourceChoice
	if err := json.Unmarshal([]byte(row.ChoicesJSON), &choices); err != nil {
		return nil, err
	}
	var args struct {
		Mode   string `json:"mode"`
		Prompt string `json:"prompt"`
	}
	if err := json.Unmarshal([]byte(row.RequestJSON), &args); err != nil {
		return nil, err
	}
	return map[string]any{"status": row.Status, "requiresSourceConfirmation": row.Status == "pending", "sourceConfirmationId": row.ID, "choices": choices, "workspaceId": row.WorkspaceID, "canvasId": row.CanvasID, "mode": args.Mode, "prompt": args.Prompt, "selectedNodeId": row.SelectedNodeID, "expiresAt": row.ExpiresAt, "requiresStart": false, "next": "在对话中根据用户已有明确指令选择来源；有歧义时询问用户，勿打开浏览器。保持原 arguments 不变，追加 sourceConfirmationId 和 sourceDecision={approve:true,nodeId:候选节点ID} 重试 canvas_media_preview；独立创作的 nodeId 为空字符串，拒绝用 approve:false。不得虚构用户选择。收到 previewId/digest 后才能启动生成。"}, nil
}

func (s *Service) clientMCPSourcePrincipal(repo *repository.Repository, userID string, row *model.ClientMCPMediaSource) (*ProductionPrincipal, error) {
	credential, err := repo.ProductionCredentialByID(row.CredentialID)
	if err != nil || credential.UserID != userID {
		return nil, NotFound("来源确认不存在或不可访问")
	}
	p := &ProductionPrincipal{UserID: userID, CredentialID: credential.ID}
	owner, err := s.clientMCPAuthorize(repo, p, row.WorkspaceID, "canvas:generate")
	if err != nil {
		return nil, err
	}
	canvas, err := cloudAgentCanvas(repo, userID, row.CanvasID)
	if err != nil || canvas.UserID != owner {
		return nil, NotFound("画布不存在或不属于授权空间")
	}
	if !row.ExpiresAt.After(time.Now()) {
		return nil, creationConflict("来源确认已到期，请返回 Agent 重新预检")
	}
	doc, err := creationDocument(canvas.PayloadJSON)
	if err != nil {
		return nil, err
	}
	if cloudAgentCanvasHash(doc) != row.SnapshotHash {
		return nil, creationConflict("画布已变化，请返回 Agent 重新预检来源")
	}
	return p, nil
}

func (s *Service) ClientMCPMediaSourceConsent(userID, id string) (map[string]any, error) {
	row, err := s.repo.ClientMCPSource(id, false)
	if err != nil {
		return nil, NotFound("来源确认不存在或不可访问")
	}
	if _, err = s.clientMCPSourcePrincipal(s.repo, userID, row); err != nil {
		return nil, err
	}
	view, err := s.clientMCPSourceView(row)
	if err != nil {
		return nil, err
	}
	credential, err := s.repo.ProductionCredentialByID(row.CredentialID)
	if err != nil {
		return nil, err
	}
	view["clientName"] = credential.Name
	return view, nil
}

func (s *Service) ConfirmClientMCPMediaSource(userID, id string, nodeID *string, approve bool) (map[string]any, error) {
	err := s.repo.Transaction(func(repo *repository.Repository) error {
		if err := repo.LockProductionOwner(userID); err != nil {
			return err
		}
		row, err := repo.ClientMCPSource(id, true)
		if err != nil {
			return NotFound("来源确认不存在或不可访问")
		}
		if _, err = s.clientMCPSourcePrincipal(repo, userID, row); err != nil {
			return err
		}
		status := "rejected"
		selected := ""
		taskID := ""
		if approve {
			if nodeID == nil {
				return BadAuthRequest("请明确选择已有版本或独立创作")
			}
			var choices []cloudAgentMediaSourceChoice
			if err = json.Unmarshal([]byte(row.ChoicesJSON), &choices); err != nil {
				return err
			}
			found := false
			for _, choice := range choices {
				if choice.NodeID == *nodeID {
					found = true
					selected = choice.NodeID
					taskID = choice.TaskID
					break
				}
			}
			if !found {
				return BadAuthRequest("所选版本不属于这次来源确认")
			}
			status = "approved"
		}
		if row.Status != "pending" {
			if row.Status == status && row.SelectedNodeID == selected {
				return nil
			}
			return creationConflict("来源已确认或拒绝，不能更改；请重新预检")
		}
		now := time.Now().UTC()
		row.Status = status
		row.SelectedNodeID = selected
		row.SelectedTaskID = taskID
		row.ConfirmedAt = &now
		return repo.ConfirmClientMCPSource(row)
	})
	if err != nil {
		return nil, err
	}
	return s.ClientMCPMediaSourceConsent(userID, id)
}

func (s *Service) clientMCPAwaitSource(p *ProductionPrincipal, req clientMCPRequest, args map[string]json.RawMessage, required *cloudAgentMediaSourceRequired) (any, error) {
	canvas, err := cloudAgentCanvas(s.repo, p.UserID, req.CanvasID)
	if err != nil {
		return nil, err
	}
	doc, err := creationDocument(canvas.PayloadJSON)
	if err != nil {
		return nil, err
	}
	requestJSON, err := json.Marshal(args)
	if err != nil {
		return nil, err
	}
	choices, err := json.Marshal(required.Choices)
	if err != nil {
		return nil, err
	}
	row, err := s.repo.SaveClientMCPSource(&model.ClientMCPMediaSource{ID: newID(), CredentialID: p.CredentialID, WorkspaceID: req.WorkspaceID, CanvasID: req.CanvasID, RequestHash: clientMCPSourceRequest(p, req, args), RequestJSON: string(requestJSON), ChoicesJSON: string(choices), SnapshotHash: cloudAgentCanvasHash(doc), Status: "pending", ExpiresAt: time.Now().UTC().Add(15 * time.Minute)})
	if err != nil {
		return nil, err
	}
	if row.Status == "rejected" {
		return nil, Forbidden("用户已拒绝本次来源选择，请先与用户确认新的创作意图")
	}
	return s.clientMCPSourceView(row)
}
