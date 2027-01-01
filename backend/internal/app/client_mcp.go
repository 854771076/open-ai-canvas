package app

import (
	"encoding/json"
	"errors"
	"gorm.io/gorm"
	"slices"
	"strings"
	"time"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

type ClientMCPTool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
}

var clientMCPCanvasNative = []string{"canvas_list_node_types", "canvas_get_state", "canvas_read_text", "canvas_read_storyboard", "canvas_read_batch_table", "canvas_defaults_read", "canvas_defaults_update", "canvas_create_storyboard", "canvas_edit_storyboard", "canvas_create_character", "canvas_edit_batch_table", "canvas_apply_ops", "canvas_arrange_nodes", "canvas_build_board", "canvas_cut_read", "canvas_cut_edit", "model_list", "canvas_preflight"}

type clientMCPRequest struct {
	WorkspaceID    string          `json:"workspaceId"`
	CanvasID       string          `json:"canvasId"`
	IdempotencyKey string          `json:"idempotencyKey"`
	Arguments      json.RawMessage `json:"arguments"`
}

func ClientMCPTools() []ClientMCPTool {
	text := map[string]any{"type": "string"}
	result := []ClientMCPTool{}
	custom := map[string]string{"client_capabilities": "查询当前凭据的能力、空间权限和累计用量；不产生费用。", "client_workspaces": "列出凭据允许且仍有访问权限的个人和团队空间。", "canvas_list": "按空间分页列出画布。arguments 支持 page、pageSize、search。", "canvas_create": "在明确的空间创建画布。arguments.title 为名称，必须提供稳定幂等键。", "canvas_delete_preview": "预览删除范围，返回当前版本和摘要；不会删除。", "canvas_delete": "按预览摘要确认删除，arguments 必须包含 revision、digest、confirmed=true。", "canvas_assets_list": "分页读取当前空间的素材，arguments 支持 page、pageSize、kind、search。", "canvas_media_preview": "只读校验、报价与冻结媒体生成；arguments 使用 generate_media 的公开参数。", "canvas_media_start": "按 previewId、digest 提交冻结生成，必须有稳定幂等键，不允许变更原规格。", "canvas_task_get": "查询本凭据在此画布创建的任务，必要时补写已有结果；不重新生成。", "canvas_task_events": "增量查询本凭据任务的文本事件，arguments 包含 taskId 与 after。", "canvas_task_cancel": "取消本凭据在此画布创建的任务，沿用在途任务结算规则。"}
	names := []string{"client_capabilities", "client_workspaces", "canvas_list", "canvas_create", "canvas_delete_preview", "canvas_delete", "canvas_assets_list", "canvas_media_preview", "canvas_media_start", "canvas_task_get", "canvas_task_events", "canvas_task_cancel"}
	names = append(names, "canvas_rename", "canvas_nodes_delete", "canvas_resource_get", "canvas_text_preview", "canvas_resource_attach", "canvas_model_list")
	custom["canvas_model_list"] = "查询当前用户在所选空间可使用的文本、图片、视频或音频系统模型目录。"
	custom["canvas_resource_attach"] = "把当前空间的就绪媒体资源绑定为新节点及素材引用；需要 resourceId、nodeId、snapshotHash 和稳定幂等键。"
	custom["canvas_rename"] = "按当前 revision 重命名画布，arguments 包含 title、revision。"
	custom["canvas_nodes_delete"] = "按最新 snapshotHash、nodeIds 和 confirmed=true 删除节点及其连线，保留引用的物理资源。"
	custom["canvas_resource_get"] = "读取所选空间内资源的信息与受权下载地址，arguments.resourceId 来自素材或任务结果。"
	custom["canvas_text_preview"] = "预检有输出上限的文本生成；参数包含 prompt、snapshotHash、模型选择和 maxOutputTokens，之后通过 canvas_media_start 提交。"
	for _, name := range append(names, clientMCPCanvasNative...) {
		args := clientMCPCustomSchema(name)
		description := custom[name]
		if binding, ok := cloudAgentRegistry().Lookup(name); ok && slices.Contains(clientMCPCanvasNative, name) {
			_ = json.Unmarshal(binding.Definition.Parameters, &args)
			description = binding.Definition.Description
		}
		required := []string{}
		if name != "client_capabilities" && name != "client_workspaces" {
			required = append(required, "workspaceId")
		}
		if name != "client_capabilities" && name != "client_workspaces" && name != "canvas_list" && name != "canvas_assets_list" && name != "canvas_resource_get" {
			required = append(required, "canvasId")
		}
		result = append(result, ClientMCPTool{Name: name, Description: description, InputSchema: map[string]any{"type": "object", "additionalProperties": false, "properties": map[string]any{"workspaceId": text, "canvasId": text, "idempotencyKey": text, "arguments": args}, "required": required}})
	}
	return result
}

func (s *Service) requireProductionCredentialScope(p *ProductionPrincipal) error {
	if _, err := s.productionUser(p, false); err != nil {
		return err
	}
	if p.CredentialID == "" {
		return nil
	}
	c, err := s.repo.ProductionCredentialByID(p.CredentialID)
	if err != nil {
		return err
	}
	if !slices.Contains(productionCredentialScopes(c), "production") {
		return Forbidden("凭据未授权短剧生产")
	}
	return nil
}

func (s *Service) CallClientMCP(p *ProductionPrincipal, tool string, raw json.RawMessage) (any, error) {
	known := false
	for _, definition := range ClientMCPTools() {
		if definition.Name == tool {
			known = true
			break
		}
	}
	if !known {
		return nil, NotFound("未知客户端工具")
	}
	if len(raw) == 0 {
		raw = []byte("{}")
	}
	var req clientMCPRequest
	if err := decodeCloudAgentJSONObject(string(raw), &req); err != nil {
		return nil, BadAuthRequest("客户端工具参数无效")
	}
	if len(req.Arguments) == 0 {
		req.Arguments = []byte("{}")
	}
	if _, err := s.productionUser(p, false); err != nil {
		return nil, err
	}
	if p.CredentialID == "" {
		return nil, Forbidden("请使用独立 MCP 凭据")
	}
	if tool == "client_capabilities" || tool == "client_workspaces" {
		credential, err := s.repo.ProductionCredentialByID(p.CredentialID)
		if err != nil {
			return nil, err
		}
		grants, err := s.repo.ClientMCPGrants(p.CredentialID)
		if err != nil {
			return nil, err
		}
		items := []map[string]any{}
		for _, grant := range grants {
			if _, err = s.clientMCPAuthorize(s.repo, p, grant.WorkspaceID, "canvas:read"); err != nil {
				continue
			}
			name := "个人空间"
			if grant.WorkspaceID != "personal" {
				team, e := s.GetTeam(p.UserID, grant.WorkspaceID)
				if e != nil {
					continue
				}
				name = team.Name
			}
			items = append(items, map[string]any{"workspaceId": grant.WorkspaceID, "name": name, "grant": grant})
		}
		return map[string]any{"scopes": productionCredentialScopes(credential), "workspaces": items, "expiresAt": credential.ExpiresAt, "tools": ClientMCPTools(), "browserRequired": []string{"导演实时预演", "绘图渲染与浏览器导出"}}, nil
	}
	permission := "canvas:read"
	if tool == "canvas_create" || tool == "canvas_delete" || tool == "canvas_task_cancel" || tool == "canvas_rename" || tool == "canvas_nodes_delete" || tool == "canvas_resource_attach" {
		permission = "canvas:write"
	}
	if tool == "canvas_media_preview" || tool == "canvas_media_start" || tool == "canvas_text_preview" {
		permission = "canvas:generate"
	}
	binding, native := cloudAgentRegistry().Lookup(tool)
	native = native && slices.Contains(clientMCPCanvasNative, tool)
	if native && binding.Handler.Write != nil {
		permission = "canvas:write"
	}
	owner, err := s.clientMCPAuthorize(s.repo, p, req.WorkspaceID, permission)
	if err != nil {
		return nil, err
	}
	if tool != "canvas_list" && tool != "canvas_assets_list" && tool != "canvas_create" && tool != "canvas_resource_get" && tool != "canvas_delete" {
		canvas, err := cloudAgentCanvasMetadata(s.repo, p.UserID, req.CanvasID)
		if err != nil {
			return nil, NotFound("画布不存在或不可访问")
		}
		if canvas.UserID != owner {
			return nil, Forbidden("画布不属于所选空间")
		}
	}
	state := &cloudAgentRuntime{RequireMediaSourceChoice: true}
	state.Request.CanvasID = req.CanvasID
	state.Request.ContextScope = []string{"canvas"}
	state.Request.PermissionMode = "auto"
	if tool == "canvas_preflight" || tool == "canvas_media_preview" {
		canvas, err := s.repo.CanvasProjectForUser(owner, req.CanvasID)
		if err != nil {
			return nil, err
		}
		doc, err := creationDocument(canvas.PayloadJSON)
		if err != nil {
			return nil, err
		}
		state.ProductionDefaults, err = cloudAgentDefaultsFromDocument(doc)
		if err != nil {
			return nil, err
		}
	}
	grant, err := s.repo.ClientMCPGrant(p.CredentialID, req.WorkspaceID)
	if err != nil {
		return nil, err
	}
	state.Request.Budget.MaxCredits = float64(grant.BudgetMicrocredits-grant.CommittedMicrocredits) / float64(CreditScale)
	state.Request.Budget.MaxGenerationTasks = int(grant.MaxTasks)
	state.Request.Budget.MaxVideoSeconds = int(grant.MaxVideoSeconds)
	state.Generations = int(grant.TasksUsed)
	state.VideoSeconds = int(grant.VideoSecondsUsed)
	call := cloudAgentCall{ID: req.IdempotencyKey}
	call.Function.Name = tool
	call.Function.Arguments = string(req.Arguments)
	if tool == "canvas_preflight" {
		out, err := cloudAgentCanvasPreflight(s.repo, p.UserID, state, call, s, &model.CloudAgentExecution{ID: "mcp:" + p.CredentialID, UserID: p.UserID})
		if err != nil {
			return nil, err
		}
		result := out.(map[string]any)
		if !grant.Generate || grant.TasksUsed >= grant.MaxTasks {
			result["ok"] = false
			issues, _ := result["budgetIssues"].([]string)
			result["budgetIssues"] = append(issues, "当前空间没有可用的生成任务授权")
		}
		result["next"] = "修正体检问题后，逐项调用 canvas_media_preview 冻结报价，再用 canvas_media_start 提交；预检不会创建任务或扣费。"
		return result, nil
	}
	if tool == "canvas_model_list" {
		return s.clientMCPModels(p.UserID, req.Arguments)
	}
	if tool == "canvas_resource_attach" {
		return s.clientMCPResourceAttach(p, req)
	}
	if tool == "canvas_rename" || tool == "canvas_nodes_delete" {
		return s.clientMCPCanvasChange(p, tool, req)
	}
	if tool == "canvas_resource_get" {
		var args struct {
			ResourceID string `json:"resourceId"`
		}
		if err := decodeCloudAgentJSONObject(string(req.Arguments), &args); err != nil {
			return nil, err
		}
		resource, err := s.repo.ResourceForUser(owner, args.ResourceID)
		if err != nil {
			return nil, NotFound("资源不存在或不可访问")
		}
		return clientMCPResourceView(req.WorkspaceID, resource), nil
	}
	if tool == "canvas_text_preview" {
		return s.clientMCPTextPreview(p, req)
	}
	if native && binding.Handler.Read != nil {
		return binding.Handler.Read(s.repo, p.UserID, state, call, s)
	}
	if strings.HasPrefix(tool, "canvas_media_") {
		return s.clientMCPMedia(p, tool, req, state)
	}
	if strings.HasPrefix(tool, "canvas_task_") {
		return s.clientMCPTask(p, tool, req, owner)
	}
	if native && binding.Handler.Write != nil {
		policy, err := s.RuntimePolicy()
		if err != nil {
			return nil, err
		}
		return s.clientMCPWrite(p, tool, req, permission, func(repo *repository.Repository) (any, error) {
			return binding.Handler.Write(repo, p.UserID, req.CanvasID, call, policy)
		})
	}
	var args struct {
		Page      int    `json:"page"`
		PageSize  int    `json:"pageSize"`
		Search    string `json:"search"`
		Kind      string `json:"kind"`
		Title     string `json:"title"`
		Revision  *int64 `json:"revision"`
		Digest    string `json:"digest"`
		Confirmed bool   `json:"confirmed"`
	}
	if err := decodeCloudAgentJSONObject(string(req.Arguments), &args); err != nil {
		return nil, BadAuthRequest("工具业务参数无效")
	}
	if args.Page == 0 {
		args.Page = 1
	}
	if args.PageSize == 0 {
		args.PageSize = 40
	}
	if args.Page < 1 || args.Page > 10000 || args.PageSize < 1 || args.PageSize > 100 {
		return nil, BadAuthRequest("分页参数无效")
	}
	switch tool {
	case "canvas_list":
		return s.UserCanvasProjectsPage(owner, args.Page, args.PageSize, "", args.Search, "updatedAt")
	case "canvas_assets_list":
		return s.UserAssetsPage(owner, args.Page, args.PageSize, UserAssetPageFilter{Kind: args.Kind, Query: args.Search})
	case "canvas_create":
		if err := validateCloudAgentID(req.CanvasID, "画布 ID", 100); err != nil {
			return nil, err
		}
		if strings.TrimSpace(args.Title) == "" {
			return nil, BadAuthRequest("请填写画布名称")
		}
		return s.clientMCPWrite(p, tool, req, permission, func(repo *repository.Repository) (any, error) {
			body, _ := json.Marshal(map[string]any{"mutationId": req.IdempotencyKey, "operations": []any{map[string]any{"type": "create_canvas", "id": req.CanvasID, "patch": map[string]any{"title": args.Title}}}})
			var operations CanvasOperationsRequest
			_ = json.Unmarshal(body, &operations)
			_, err := (&Service{repo: repo, dataDir: s.dataDir}).ApplyUserCanvasOperations(owner, req.CanvasID, operations)
			if err != nil {
				return nil, err
			}
			return repo.CanvasProjectMetadataForUser(owner, req.CanvasID)
		})
	case "canvas_delete_preview":
		canvas, err := cloudAgentCanvas(s.repo, p.UserID, req.CanvasID)
		if err != nil {
			return nil, err
		}
		return map[string]any{"canvasId": canvas.ID, "title": canvas.Title, "revision": canvas.Revision, "digest": productionDigest(canvas.PayloadJSON)}, nil
	case "canvas_delete":
		if !args.Confirmed || args.Revision == nil || args.Digest == "" {
			return nil, BadAuthRequest("删除需要明确确认和当前预览版本、摘要")
		}
		return s.clientMCPWrite(p, tool, req, permission, func(repo *repository.Repository) (any, error) {
			canvas, err := cloudAgentCanvas(repo, p.UserID, req.CanvasID)
			if err != nil {
				return nil, err
			}
			if canvas.Revision != *args.Revision || productionDigest(canvas.PayloadJSON) != args.Digest {
				return nil, creationConflict("画布已变化，请重新预览删除")
			}
			if req.WorkspaceID != "personal" {
				if _, err = teamMemberAccess(repo, p.UserID, req.WorkspaceID, true); err != nil {
					return nil, err
				}
			}
			err = (&Service{repo: repo, dataDir: s.dataDir}).DeleteUserCanvasProject(owner, req.CanvasID)
			return map[string]any{"deleted": err == nil, "canvasId": req.CanvasID}, err
		})
	}
	return nil, NotFound("工具尚未提供可执行适配")
}

func (s *Service) clientMCPWrite(p *ProductionPrincipal, tool string, req clientMCPRequest, permission string, write func(*repository.Repository) (any, error)) (any, error) {
	if len(req.IdempotencyKey) < 8 || len(req.IdempotencyKey) > 120 {
		return nil, BadAuthRequest("写入需要 8–120 字节的稳定幂等键")
	}
	fingerprint := productionDigest([]any{tool, req.WorkspaceID, req.CanvasID, req.Arguments})
	var result any
	err := s.repo.Transaction(func(repo *repository.Repository) error {
		if err := repo.LockMCPQuota(p.UserID); err != nil {
			return err
		}
		if req.WorkspaceID != "personal" {
			if _, err := repo.LockTeam(req.WorkspaceID); err != nil {
				return err
			}
		}
		if err := repo.LockProductionOwner(p.UserID); err != nil {
			return err
		}
		owner, err := s.clientMCPAuthorize(repo, p, req.WorkspaceID, permission)
		if err != nil {
			return err
		}
		prior, err := repo.ClientMCPCall(p.CredentialID, req.IdempotencyKey)
		if err == nil {
			if prior.Fingerprint != fingerprint {
				return productionError(409, "mcp_idempotency_conflict", "同一幂等键不能更改请求")
			}
			return json.Unmarshal([]byte(prior.ResultJSON), &result)
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if tool != "canvas_create" {
			canvas, err := cloudAgentCanvasMetadata(repo, p.UserID, req.CanvasID)
			if err != nil {
				return err
			}
			if canvas.UserID != owner {
				return Forbidden("画布不属于此空间")
			}
		}
		result, err = write(repo)
		if err != nil {
			return err
		}
		raw, err := json.Marshal(result)
		if err != nil {
			return err
		}
		if len(raw) > 512<<10 {
			return QuotaExceeded("工具回执超过 512 KiB")
		}
		return repo.SaveClientMCPCall(&model.ClientMCPCall{CredentialID: p.CredentialID, Key: req.IdempotencyKey, WorkspaceID: req.WorkspaceID, CanvasID: req.CanvasID, Tool: tool, Fingerprint: fingerprint, ResultJSON: string(raw), CreatedAt: time.Now()})
	})
	return result, err
}
