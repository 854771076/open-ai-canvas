package app

import (
	"encoding/json"
	"strings"
	"time"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func (s *Service) clientMCPTextPreview(p *ProductionPrincipal, req clientMCPRequest) (any, error) {
	var args struct {
		Prompt          string `json:"prompt"`
		Title           string `json:"title"`
		NodeID          string `json:"nodeId"`
		SnapshotHash    string `json:"snapshotHash"`
		LogicalModelID  string `json:"logicalModelId"`
		ChannelID       string `json:"channelId"`
		ChannelModelKey string `json:"channelModelKey"`
		MaxOutputTokens int    `json:"maxOutputTokens"`
	}
	if err := decodeCloudAgentJSONObject(string(req.Arguments), &args); err != nil {
		return nil, err
	}
	if strings.TrimSpace(args.Prompt) == "" || len(args.Prompt) > 64000 || args.MaxOutputTokens < 1 || args.MaxOutputTokens > 8192 {
		return nil, BadAuthRequest("需要正文提示词及 1–8192 的输出 Token 上限")
	}
	if (args.LogicalModelID == "") == (args.ChannelID == "" || args.ChannelModelKey == "") {
		return nil, BadAuthRequest("请选择一个有效的文本模型")
	}
	canvas, err := cloudAgentCanvas(s.repo, p.UserID, req.CanvasID)
	if err != nil {
		return nil, err
	}
	doc, err := creationDocument(canvas.PayloadJSON)
	if err != nil {
		return nil, err
	}
	if args.SnapshotHash != cloudAgentCanvasHash(doc) {
		return nil, creationConflict("画布已变化，请重新读取后预检")
	}
	id := newID()
	if args.NodeID == "" {
		args.NodeID = cloudAgentID(p.UserID, p.CredentialID+id)
	}
	if args.Title == "" {
		args.Title = "文本创作"
	}
	if err = validateCloudAgentID(args.NodeID, "文本节点 ID", 80); err != nil {
		return nil, err
	}
	if cloudAgentNodeByID(creationMaps(doc["nodes"]), args.NodeID) != nil {
		return nil, creationConflict("文本生成必须使用新节点 ID")
	}
	input := map[string]any{"mode": "text", "prompt": args.Prompt, "clientMCPPreviewId": id, "config": map[string]any{"channelId": args.ChannelID, "model": args.ChannelModelKey}, "textOptions": map[string]any{"maxOutputTokens": args.MaxOutputTokens}, "maxOutputTokens": args.MaxOutputTokens}
	taskReq := CreateTaskRequest{Type: "canvas_text", ProjectID: req.CanvasID, Prompt: args.Prompt, LogicalModelID: args.LogicalModelID, Model: args.ChannelModelKey, Input: input}
	grant, err := s.repo.ClientMCPGrant(p.CredentialID, req.WorkspaceID)
	if err != nil {
		return nil, err
	}
	if req.WorkspaceID != "personal" {
		taskReq.workspace, err = s.teamTaskContext(p.UserID, req.WorkspaceID)
		if err != nil {
			return nil, err
		}
	}
	prepare := &creationTaskPreparation{}
	taskReq.creationPrepare = prepare
	taskReq.admission = &taskAdmission{ID: cloudAgentID(p.UserID, p.CredentialID+":"+id), MaxCharge: grant.BudgetMicrocredits - grant.CommittedMicrocredits}
	task, err := s.CreateTask(p.UserID, taskReq)
	if err != nil {
		return nil, err
	}
	if prepare.Order == nil {
		return nil, BadAuthRequest("当前付款方式不支持可核验金额上限")
	}
	if grant.TasksUsed >= grant.MaxTasks {
		return nil, productionError(409, "mcp_limit_exceeded", "任务授权次数已耗尽")
	}
	resolved, err := cloudAgentResolvedMediaHash(task)
	if err != nil {
		return nil, err
	}
	prepared := &cloudAgentPreparedMedia{Version: 1, Hash: id, ResolvedHash: resolved, QuoteHash: cloudAgentQuoteHash(prepare.Order), DependencyHash: args.SnapshotHash, Quote: cloudAgentMediaQuote{AmountMicrocredits: prepare.Order.AmountMicrocredits, ExpiresAt: time.Now().UTC().Add(15 * time.Minute)}}
	plan := clientMCPMediaPlan{Plan: cloudAgentMediaPlan{Args: cloudAgentMediaArgs{Mode: "text", NodeID: args.NodeID, Title: args.Title}}, Prepared: prepared}
	rawReq, _ := json.Marshal(taskReq)
	rawPlan, _ := json.Marshal(plan)
	preview := &model.ClientMCPMediaPreview{ID: id, CredentialID: p.CredentialID, WorkspaceID: req.WorkspaceID, CanvasID: req.CanvasID, RequestJSON: string(rawReq), PlanJSON: string(rawPlan), QuoteMicrocredits: prepare.Order.AmountMicrocredits, ExpiresAt: prepared.Quote.ExpiresAt, ResolvedHash: resolved}
	preview.Digest = productionDigest([]any{preview.RequestJSON, preview.PlanJSON, preview.WorkspaceID, preview.CanvasID, preview.QuoteMicrocredits})
	if err = s.repo.SaveClientMCPPreview(preview); err != nil {
		return nil, err
	}
	return map[string]any{"previewId": id, "digest": preview.Digest, "quoteMicrocredits": preview.QuoteMicrocredits, "nodeId": args.NodeID, "expiresAt": preview.ExpiresAt, "requiresStart": true}, nil
}

func clientMCPCreateTextNode(repo *repository.Repository, userID, canvasID string, plan cloudAgentMediaPlan, task *model.Task, policy RuntimePolicySetting) error {
	canvas, err := cloudAgentCanvas(repo, userID, canvasID)
	if err != nil {
		return err
	}
	doc, err := creationDocument(canvas.PayloadJSON)
	if err != nil {
		return err
	}
	nodes := creationMaps(doc["nodes"])
	if cloudAgentNodeByID(nodes, plan.Args.NodeID) != nil {
		return creationConflict("文本节点已存在")
	}
	meta := map[string]any{"content": "", "textFormat": "markdown", "status": "pending", "taskId": task.ID, "generationTaskId": task.ID}
	nodes = append(nodes, map[string]any{"id": plan.Args.NodeID, "type": "text", "title": plan.Args.Title, "width": 340, "height": 240, "position": map[string]any{"x": 80 + float64(len(nodes))*40, "y": 80}, "metadata": meta})
	doc["nodes"] = nodes
	return saveCloudAgentDocument(repo, canvas, doc, policy)
}

func clientMCPCompleteTextNode(repo *repository.Repository, userID, canvasID, nodeID string, task *model.Task, policy RuntimePolicySetting) error {
	canvas, err := cloudAgentCanvas(repo, userID, canvasID)
	if err != nil {
		return err
	}
	doc, err := creationDocument(canvas.PayloadJSON)
	if err != nil {
		return err
	}
	node := cloudAgentNodeByID(creationMaps(doc["nodes"]), nodeID)
	if node == nil || stringValue(node["type"]) != "text" {
		return creationConflict("文本目标已删除或改变类型")
	}
	meta, _ := node["metadata"].(map[string]any)
	if stringValue(meta["taskId"]) != task.ID {
		return creationConflict("文本目标的任务绑定已变化")
	}
	content := taskResultText(task.ResultJSON)
	if stringValue(meta["content"]) == content && meta["status"] == "success" && meta["taskStatus"] == string(task.Status) {
		return nil
	}
	if previous := stringValue(meta["content"]); previous != "" && previous != content {
		return creationConflict("文本已被修改，结果保留在任务中")
	}
	meta["content"], meta["status"], meta["taskStatus"] = content, "success", string(task.Status)
	return saveCloudAgentDocument(repo, canvas, doc, policy)
}
