package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

type clientMCPMediaPlan struct {
	Plan     cloudAgentMediaPlan      `json:"plan"`
	Prepared *cloudAgentPreparedMedia `json:"prepared"`
}

func (s *Service) clientMCPMedia(p *ProductionPrincipal, tool string, req clientMCPRequest, state *cloudAgentRuntime) (any, error) {
	if tool == "canvas_media_preview" {
		id := newID()
		run := &model.CloudAgentExecution{ID: "mcp:" + p.CredentialID, UserID: p.UserID}
		call := cloudAgentCall{ID: id}
		call.Function.Name = "generate_media"
		var arguments map[string]json.RawMessage
		if err := decodeCloudAgentJSONObject(string(req.Arguments), &arguments); err != nil {
			return nil, err
		}
		var sourceID string
		var decision *struct {
			Approve *bool   `json:"approve"`
			NodeID  *string `json:"nodeId"`
		}
		if raw, ok := arguments["sourceDecision"]; ok {
			if err := decodeCloudAgentJSONObject(string(raw), &decision); err != nil || decision == nil || decision.Approve == nil {
				return nil, BadAuthRequest("来源选择必须明确提供 approve")
			}
			delete(arguments, "sourceDecision")
		}
		if raw, ok := arguments["sourceConfirmationId"]; ok {
			if err := json.Unmarshal(raw, &sourceID); err != nil || sourceID == "" {
				return nil, BadAuthRequest("来源确认 ID 无效")
			}
			delete(arguments, "sourceConfirmationId")
		}
		if decision != nil && sourceID == "" {
			return nil, BadAuthRequest("提交来源选择必须提供 sourceConfirmationId")
		}
		clean, err := json.Marshal(arguments)
		if err != nil {
			return nil, err
		}
		call.Function.Arguments = string(clean)
		if sourceID != "" {
			row, err := s.repo.ClientMCPSource(sourceID, false)
			if err != nil || row.CredentialID != p.CredentialID || row.WorkspaceID != req.WorkspaceID || row.CanvasID != req.CanvasID {
				return nil, NotFound("来源确认不属于当前凭据、空间或画布")
			}
			if row.RequestHash != clientMCPSourceRequest(p, req, arguments) {
				return nil, creationConflict("生成参数已改变，请重新确认来源")
			}
			if _, err = s.clientMCPSourcePrincipal(s.repo, p.UserID, row); err != nil {
				return nil, err
			}
			if decision != nil {
				// 对话中的选择由已授权客户端传入；先核验凭据、请求和快照，再复用原子确认及不可改写约束。
				if _, err = s.ConfirmClientMCPMediaSource(p.UserID, sourceID, decision.NodeID, *decision.Approve); err != nil {
					return nil, err
				}
				row, err = s.repo.ClientMCPSource(sourceID, false)
				if err != nil {
					return nil, err
				}
			}
			if row.Status == "rejected" {
				return nil, Forbidden("用户已拒绝本次来源选择")
			}
			if row.Status != "approved" {
				return s.clientMCPSourceView(row)
			}
			// 仅使用经过候选列表与作用域校验的已确认来源，不直接信任任意节点参数。
			state.MediaSourceBindings = map[string]cloudAgentMediaSourceBinding{cloudAgentMediaSourceBindingKey(state, call): {NodeID: row.SelectedNodeID, TaskID: row.SelectedTaskID}}
		}
		taskRequest, plan, err := s.prepareCloudAgentMedia(run, state, call)
		if err != nil {
			var required *cloudAgentMediaSourceRequired
			if errors.As(err, &required) {
				return s.clientMCPAwaitSource(p, req, arguments, required)
			}
			return nil, err
		}
		taskRequest.Input["clientMCPPreviewId"] = id
		grant, err := s.repo.ClientMCPGrant(p.CredentialID, req.WorkspaceID)
		if err != nil {
			return nil, err
		}
		taskRequest.admission = &taskAdmission{ID: cloudAgentID(p.UserID, p.CredentialID+":"+id), MaxCharge: grant.BudgetMicrocredits - grant.CommittedMicrocredits}
		prepare := &creationTaskPreparation{}
		taskRequest.creationPrepare = prepare
		task, err := s.CreateTask(p.UserID, taskRequest)
		if err != nil {
			return nil, err
		}
		if prepare.Order == nil {
			return nil, BadAuthRequest("当前计费方式不能核验金额上限，不能委托生成")
		}
		if err = applyCloudAgentResolvedMediaDefaults(&taskRequest, plan, task); err != nil {
			return nil, err
		}
		canvas, err := cloudAgentCanvas(s.repo, p.UserID, req.CanvasID)
		if err != nil {
			return nil, err
		}
		doc, err := creationDocument(canvas.PayloadJSON)
		if err != nil {
			return nil, err
		}
		prepared, err := prepareCloudAgentMediaApproval(s.repo, p.UserID, doc, plan, taskRequest, task, prepare.Order)
		if err != nil {
			return nil, err
		}
		seconds := int64(0)
		if plan.Args.Mode == "video" {
			seconds = int64(plan.Args.Duration)
		}
		if prepare.Order.AmountMicrocredits > grant.BudgetMicrocredits-grant.CommittedMicrocredits || grant.TasksUsed >= grant.MaxTasks || seconds > grant.MaxVideoSeconds-grant.VideoSecondsUsed {
			return nil, productionError(409, "mcp_limit_exceeded", "剩余授权额度不足")
		}
		rawRequest, err := json.Marshal(taskRequest)
		if err != nil {
			return nil, err
		}
		rawPlan, err := json.Marshal(clientMCPMediaPlan{Plan: *plan, Prepared: prepared})
		if err != nil {
			return nil, err
		}
		preview := &model.ClientMCPMediaPreview{ID: id, CredentialID: p.CredentialID, WorkspaceID: req.WorkspaceID, CanvasID: req.CanvasID, RequestJSON: string(rawRequest), PlanJSON: string(rawPlan), ResolvedHash: prepared.ResolvedHash, QuoteMicrocredits: prepare.Order.AmountMicrocredits, VideoSeconds: seconds, ExpiresAt: prepared.Quote.ExpiresAt}
		preview.Digest = productionDigest([]any{preview.RequestJSON, preview.PlanJSON, preview.WorkspaceID, preview.CanvasID, preview.QuoteMicrocredits})
		if err = s.repo.SaveClientMCPPreview(preview); err != nil {
			return nil, err
		}
		return map[string]any{"previewId": id, "digest": preview.Digest, "quoteMicrocredits": preview.QuoteMicrocredits, "videoSeconds": seconds, "nodeId": plan.Args.NodeID, "expiresAt": preview.ExpiresAt, "requiresStart": true}, nil
	}
	var args struct {
		PreviewID string `json:"previewId"`
		Digest    string `json:"digest"`
	}
	if err := decodeCloudAgentJSONObject(string(req.Arguments), &args); err != nil {
		return nil, err
	}
	preview, err := s.repo.ClientMCPPreview(p.CredentialID, args.PreviewID)
	if err != nil || preview.WorkspaceID != req.WorkspaceID || preview.CanvasID != req.CanvasID || preview.Digest != args.Digest {
		return nil, BadAuthRequest("预检不存在或不属于当前空间、画布和授权")
	}
	if preview.TaskID != "" {
		return s.clientMCPWrite(p, tool, req, "canvas:generate", func(repo *repository.Repository) (any, error) {
			return map[string]any{"taskId": preview.TaskID, "replayed": true}, nil
		})
	}
	if !preview.ExpiresAt.After(time.Now()) {
		return nil, creationConflict("预检已到期，请重新报价")
	}
	var saved clientMCPMediaPlan
	var taskRequest CreateTaskRequest
	if err = json.Unmarshal([]byte(preview.PlanJSON), &saved); err != nil {
		return nil, err
	}
	if err = json.Unmarshal([]byte(preview.RequestJSON), &taskRequest); err != nil {
		return nil, err
	}
	saved.Plan.Args.DraftRunID = "mcp:" + p.CredentialID
	if req.WorkspaceID != "personal" {
		taskRequest.workspace, err = s.teamTaskContext(p.UserID, req.WorkspaceID)
		if err != nil {
			return nil, err
		}
	}
	taskRequest.admission = &taskAdmission{ID: cloudAgentID(p.UserID, p.CredentialID+":"+preview.ID), MaxCharge: preview.QuoteMicrocredits, GenerationID: saved.Prepared.GenerationID}
	prepare := &creationTaskPreparation{}
	taskRequest.creationPrepare = prepare
	task, err := s.CreateTask(p.UserID, taskRequest)
	if err != nil {
		return nil, err
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		return nil, err
	}
	var protectedInput map[string]any
	if err = json.Unmarshal([]byte(task.InputJSON), &protectedInput); err != nil {
		return nil, err
	}
	if err = s.protectTaskSecrets(protectedInput); err != nil {
		return nil, err
	}
	protectedJSON, err := json.Marshal(protectedInput)
	if err != nil {
		return nil, err
	}
	task.InputJSON = string(protectedJSON)
	return s.clientMCPWrite(p, tool, req, "canvas:generate", func(repo *repository.Repository) (any, error) {
		current, err := repo.ClientMCPPreview(p.CredentialID, preview.ID)
		if err != nil {
			return nil, err
		}
		if current.TaskID != "" {
			return map[string]any{"taskId": current.TaskID, "replayed": true}, nil
		}
		canvas, err := cloudAgentCanvas(repo, p.UserID, req.CanvasID)
		if err != nil {
			return nil, err
		}
		doc, err := creationDocument(canvas.PayloadJSON)
		if err != nil {
			return nil, err
		}
		if task.Type == "canvas_text" {
			hash, hashErr := cloudAgentResolvedMediaHash(task)
			if hashErr != nil {
				return nil, hashErr
			}
			if cloudAgentCanvasHash(doc) != saved.Prepared.DependencyHash || hash != saved.Prepared.ResolvedHash || cloudAgentQuoteHash(prepare.Order) != saved.Prepared.QuoteHash {
				return nil, creationConflict("文本规格、画布或报价已变化，请重新预检")
			}
		} else if err = validateCloudAgentPreparedAdmission(repo, p.UserID, saved.Prepared, task, prepare.Order, doc, saved.Plan.Args); err != nil {
			return nil, err
		}
		// 媒体规格规范化会移除扩展字段；冻结校验后再写入回写标记，既不改变报价摘要，也不丢失任务来源。
		protectedInput["clientMCPPreviewId"] = preview.ID
		persistedInput, err := json.Marshal(protectedInput)
		if err != nil {
			return nil, err
		}
		task.InputJSON = string(persistedInput)
		if err = repo.ReserveClientMCPGrant(p.CredentialID, req.WorkspaceID, preview.QuoteMicrocredits, preview.VideoSeconds); err != nil {
			return nil, productionError(409, "mcp_limit_exceeded", "剩余授权额度不足")
		}
		if err = repo.CommitClientMCPPreview(preview.ID, task.ID); err != nil {
			return nil, fmt.Errorf("冻结画布生成预检失败: %w", err)
		}
		if task.Type == "canvas_text" {
			err = clientMCPCreateTextNode(repo, p.UserID, req.CanvasID, saved.Plan, task, policy)
		} else {
			err = createCloudAgentMediaNode(repo, p.UserID, req.CanvasID, &saved.Plan, task, policy)
		}
		if err != nil {
			return nil, fmt.Errorf("创建画布生成节点失败: %w", err)
		}
		if prepare.Order != nil {
			task.BillingOrderID = prepare.Order.ID
		}
		if err = createTaskWithStorageQuotaRepository(repo, task, prepare.Order, policy); err != nil {
			return nil, fmt.Errorf("保存画布生成任务失败: %w", err)
		}
		return map[string]any{"taskId": task.ID, "canvasId": req.CanvasID, "nodeId": saved.Plan.Args.NodeID, "workspaceId": req.WorkspaceID, "quoteMicrocredits": preview.QuoteMicrocredits}, nil
	})
}

func (s *Service) clientMCPTask(p *ProductionPrincipal, tool string, req clientMCPRequest, owner string) (any, error) {
	var args struct {
		TaskID string `json:"taskId"`
		After  int64  `json:"after"`
	}
	if err := decodeCloudAgentJSONObject(string(req.Arguments), &args); err != nil || args.TaskID == "" || args.After < 0 {
		return nil, BadAuthRequest("任务或游标无效")
	}
	preview, err := s.repo.ClientMCPPreviewForTask(p.CredentialID, args.TaskID)
	if err != nil || preview.CanvasID != req.CanvasID || preview.WorkspaceID != req.WorkspaceID {
		return nil, NotFound("任务不属于当前授权及画布")
	}
	task, err := s.repo.TaskForUser(p.UserID, args.TaskID)
	if err != nil {
		return nil, err
	}
	if task.ProjectID != req.CanvasID {
		return nil, Forbidden("任务与画布不匹配")
	}
	if tool == "canvas_task_cancel" {
		if len(req.IdempotencyKey) < 8 || len(req.IdempotencyKey) > 120 {
			return nil, BadAuthRequest("取消需要稳定幂等键")
		}
		// 取消沿用任务服务的幂等状态机，不通过重试入口制造新的收费执行。
		return s.taskLifecycle().cancelTask(context.Background(), p.UserID, task.ID)
	}
	if tool == "canvas_task_events" {
		items, err := s.repo.TaskTextDeltas(p.UserID, task.ID, args.After, 100)
		next := args.After
		if len(items) > 0 {
			next = items[len(items)-1].Sequence
		}
		return map[string]any{"items": items, "taskId": task.ID, "status": task.Status, "nextCursor": next}, err
	}
	writebackErr := s.completeClientMCPPreviewTask(*task, preview)
	response := map[string]any{"task": taskForOutput(*task), "workspaceId": req.WorkspaceID, "canvasId": req.CanvasID}
	if writebackErr != nil {
		response["writebackError"] = cloudAgentSafeToolError(writebackErr)
	}
	return response, nil
}

func (s *Service) completeClientMCPTask(task model.Task) error {
	if task.Status != model.TaskStatusSucceeded || !strings.Contains(task.InputJSON, "clientMCPPreviewId") {
		return nil
	}
	preview, err := s.repo.ClientMCPPreviewByTask(task.ID)
	if err != nil {
		return err
	}
	return s.completeClientMCPPreviewTask(task, preview)
}

// 已通过任务查询取得的预检可直接补写原产物，不依赖上游输入中是否保留了内部标记。
func (s *Service) completeClientMCPPreviewTask(task model.Task, preview *model.ClientMCPMediaPreview) error {
	if task.Status != model.TaskStatusSucceeded {
		return nil
	}
	if preview == nil || preview.TaskID != task.ID {
		return Forbidden("任务与预检记录不匹配")
	}
	credential, err := s.repo.ProductionCredentialByID(preview.CredentialID)
	if err != nil {
		return err
	}
	if task.UserID != credential.UserID || task.ProjectID != preview.CanvasID {
		return Forbidden("任务与委托身份不匹配")
	}
	p := &ProductionPrincipal{UserID: credential.UserID, CredentialID: credential.ID}
	if _, err = s.clientMCPAuthorize(s.repo, p, preview.WorkspaceID, "canvas:write"); err != nil {
		return err
	}
	var saved clientMCPMediaPlan
	if err = json.Unmarshal([]byte(preview.PlanJSON), &saved); err != nil {
		return err
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		return err
	}
	return s.repo.Transaction(func(repo *repository.Repository) error {
		if _, err := s.clientMCPAuthorize(repo, p, preview.WorkspaceID, "canvas:write"); err != nil {
			return err
		}
		if task.Type == "canvas_text" {
			return clientMCPCompleteTextNode(repo, p.UserID, preview.CanvasID, saved.Plan.Args.NodeID, &task, policy)
		}
		_, err := completeCloudAgentMediaNode(repo, p.UserID, preview.CanvasID, saved.Plan.Args.NodeID, &task, policy)
		return err
	})
}
