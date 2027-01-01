package app

import (
	"encoding/json"
	"errors"
	"gorm.io/gorm"
	"net/url"
	"slices"
	"time"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func clientMCPCustomSchema(name string) map[string]any {
	str := map[string]any{"type": "string"}
	integer := map[string]any{"type": "integer", "minimum": 0}
	boolean := map[string]any{"type": "boolean"}
	properties := map[string]any{}
	required := []string{}
	switch name {
	case "canvas_list", "canvas_assets_list":
		properties = map[string]any{"page": map[string]any{"type": "integer", "minimum": 1}, "pageSize": map[string]any{"type": "integer", "minimum": 1, "maximum": 100}, "search": str}
		if name == "canvas_assets_list" {
			properties["kind"] = str
		}
	case "canvas_create", "canvas_rename":
		properties = map[string]any{"title": str, "revision": integer}
		required = []string{"title"}
		if name == "canvas_rename" {
			required = append(required, "revision")
		}
	case "canvas_delete":
		properties = map[string]any{"revision": integer, "digest": str, "confirmed": boolean}
		required = []string{"revision", "digest", "confirmed"}
	case "canvas_nodes_delete":
		properties = map[string]any{"snapshotHash": str, "nodeIds": map[string]any{"type": "array", "minItems": 1, "maxItems": 100, "items": str}, "confirmed": boolean}
		required = []string{"snapshotHash", "nodeIds", "confirmed"}
	case "canvas_media_preview":
		binding, _ := cloudAgentRegistry().Lookup("generate_media")
		var schema map[string]any
		_ = json.Unmarshal(binding.Definition.Parameters, &schema)
		properties, _ := schema["properties"].(map[string]any)
		properties["sourceConfirmationId"] = map[string]any{"type": "string", "description": "来源待选择时保留原参数，追加返回的确认 ID 及 sourceDecision 继续预检，无需浏览器。"}
		properties["sourceDecision"] = map[string]any{"type": "object", "description": "依据用户明确指令或对话回答提交来源选择；有歧义先询问用户。独立创作 nodeId 为空字符串；拒绝 approve=false。不得虚构用户选择。", "properties": map[string]any{"approve": boolean, "nodeId": str}, "required": []string{"approve"}, "additionalProperties": false}
		return schema
	case "canvas_media_start":
		properties = map[string]any{"previewId": str, "digest": str}
		required = []string{"previewId", "digest"}
	case "canvas_text_preview":
		properties = map[string]any{"prompt": str, "title": str, "nodeId": str, "snapshotHash": str, "logicalModelId": str, "channelId": str, "channelModelKey": str, "maxOutputTokens": map[string]any{"type": "integer", "minimum": 1, "maximum": 8192}}
		required = []string{"prompt", "snapshotHash", "maxOutputTokens"}
	case "canvas_task_get", "canvas_task_cancel", "canvas_task_events":
		properties = map[string]any{"taskId": str}
		required = []string{"taskId"}
		if name == "canvas_task_events" {
			properties["after"] = integer
		}
	case "canvas_resource_get":
		properties = map[string]any{"resourceId": str}
		required = []string{"resourceId"}
	case "canvas_resource_attach":
		properties = map[string]any{"resourceId": str, "nodeId": str, "title": str, "snapshotHash": str}
		required = []string{"resourceId", "nodeId", "snapshotHash"}
	case "canvas_model_list":
		properties = map[string]any{"mode": map[string]any{"type": "string", "enum": []string{"text", "image", "video", "audio"}}}
		required = []string{"mode"}
	}
	return map[string]any{"type": "object", "properties": properties, "required": required, "additionalProperties": false}
}

func (s *Service) clientMCPCanvasChange(p *ProductionPrincipal, tool string, req clientMCPRequest) (any, error) {
	var args struct {
		Title        string   `json:"title"`
		Revision     *int64   `json:"revision"`
		SnapshotHash string   `json:"snapshotHash"`
		NodeIDs      []string `json:"nodeIds"`
		Confirmed    bool     `json:"confirmed"`
	}
	if err := decodeCloudAgentJSONObject(string(req.Arguments), &args); err != nil {
		return nil, err
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		return nil, err
	}
	return s.clientMCPWrite(p, tool, req, "canvas:write", func(repo *repository.Repository) (any, error) {
		canvas, err := cloudAgentCanvas(repo, p.UserID, req.CanvasID)
		if err != nil {
			return nil, err
		}
		doc, err := creationDocument(canvas.PayloadJSON)
		if err != nil {
			return nil, err
		}
		if tool == "canvas_rename" {
			if args.Revision == nil || *args.Revision != canvas.Revision {
				return nil, creationConflict("画布版本已变化")
			}
			if err = validateCloudAgentID(args.Title, "画布名称", 240); err != nil {
				return nil, err
			}
			doc["title"] = args.Title
		} else {
			if !args.Confirmed || len(args.NodeIDs) == 0 || len(args.NodeIDs) > 100 || args.SnapshotHash != cloudAgentCanvasHash(doc) {
				return nil, creationConflict("删除节点需要明确确认和最新快照，最多 100 项")
			}
			nodes := creationMaps(doc["nodes"])
			for _, id := range args.NodeIDs {
				node := cloudAgentNodeByID(nodes, id)
				if node == nil {
					return nil, NotFound("待删节点不存在")
				}
				meta, _ := node["metadata"].(map[string]any)
				if node["locked"] == true || meta["locked"] == true {
					return nil, Forbidden("锁定节点不能删除")
				}
				if status := stringValue(meta["taskStatus"]); status == "queued" || status == "running" {
					return nil, creationConflict("请先处理节点的进行中任务")
				}
			}
			retained := []map[string]any{}
			for _, node := range nodes {
				if !slices.Contains(args.NodeIDs, stringValue(node["id"])) {
					retained = append(retained, node)
				}
			}
			doc["nodes"] = retained
			edges := []map[string]any{}
			for _, edge := range creationMaps(doc["connections"]) {
				if !slices.Contains(args.NodeIDs, stringValue(edge["fromNodeId"])) && !slices.Contains(args.NodeIDs, stringValue(edge["toNodeId"])) {
					edges = append(edges, edge)
				}
			}
			doc["connections"] = edges
		}
		if err = saveCloudAgentDocument(repo, canvas, doc, policy); err != nil {
			return nil, err
		}
		return map[string]any{"canvasId": canvas.ID, "revision": canvas.Revision, "snapshotHash": cloudAgentCanvasHash(doc), "committed": true}, nil
	})
}

func (s *Service) ClientMCPResource(p *ProductionPrincipal, workspace, resourceID, rangeHeader string) (*ResourceDelivery, error) {
	owner, err := s.clientMCPAuthorize(s.repo, p, workspace, "canvas:read")
	if err != nil {
		return nil, err
	}
	return s.PrepareResourceDelivery(owner, resourceID, ResourceAccessOptions{}, rangeHeader)
}

func clientMCPResourceView(workspace string, resource *model.Resource) map[string]any {
	return map[string]any{"resourceId": resource.ID, "kind": resource.Kind, "mimeType": resource.MimeType, "size": resource.Size, "width": resource.Width, "height": resource.Height, "durationMs": resource.DurationMs, "status": resource.Status, "downloadUrl": "/api/production/canvas-resources/" + url.PathEscape(resource.ID) + "?workspaceId=" + url.QueryEscape(workspace)}
}

func (s *Service) clientMCPResourceAttach(p *ProductionPrincipal, req clientMCPRequest) (any, error) {
	var args struct {
		ResourceID   string `json:"resourceId"`
		NodeID       string `json:"nodeId"`
		Title        string `json:"title"`
		SnapshotHash string `json:"snapshotHash"`
	}
	if err := decodeCloudAgentJSONObject(string(req.Arguments), &args); err != nil {
		return nil, err
	}
	if err := validateCloudAgentID(args.NodeID, "节点 ID", 80); err != nil {
		return nil, err
	}
	if args.Title == "" {
		args.Title = "导入媒体"
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		return nil, err
	}
	return s.clientMCPWrite(p, "canvas_resource_attach", req, "canvas:write", func(repo *repository.Repository) (any, error) {
		owner, err := s.clientMCPAuthorize(repo, p, req.WorkspaceID, "canvas:write")
		if err != nil {
			return nil, err
		}
		resource, err := repo.ResourceForUser(owner, args.ResourceID)
		if err != nil || resource.Status != model.ResourceStatusReady {
			return nil, NotFound("资源不存在、未就绪或不属于当前空间")
		}
		if !slices.Contains([]string{"image", "video", "audio"}, resource.Kind) {
			return nil, BadAuthRequest("当前只支持绑定图片、视频和音频资源")
		}
		canvas, err := cloudAgentCanvas(repo, p.UserID, req.CanvasID)
		if err != nil {
			return nil, err
		}
		doc, err := creationDocument(canvas.PayloadJSON)
		if err != nil {
			return nil, err
		}
		if cloudAgentCanvasHash(doc) != args.SnapshotHash {
			return nil, creationConflict("画布已变化，请重新读取")
		}
		nodes := creationMaps(doc["nodes"])
		if cloudAgentNodeByID(nodes, args.NodeID) != nil {
			return nil, creationConflict("目标节点已存在")
		}
		assetID := cloudAgentID(owner, "mcp-resource:"+resource.ID)
		now := time.Now().UTC().Format(time.RFC3339Nano)
		if _, err = repo.AssetForUser(owner, assetID); err != nil {
			if !errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, err
			}
			data := map[string]any{"storageKey": "resource:" + resource.ID, "mimeType": resource.MimeType, "width": resource.Width, "height": resource.Height, "bytes": resource.Size, "durationMs": resource.DurationMs}
			if resource.Kind == "image" {
				data["dataUrl"] = resourceFileURL(resource.ID)
			} else {
				data["url"] = resourceFileURL(resource.ID)
			}
			body, _ := json.Marshal(map[string]any{"id": assetID, "kind": resource.Kind, "title": args.Title, "coverUrl": resourceFileURL(resource.ID), "category": model.AssetCategoryMaterial, "status": model.AssetVersionStatusConfirmed, "source": "外部画布", "data": data, "tags": []string{}, "createdAt": now, "updatedAt": now})
			teamID := req.WorkspaceID
			if teamID == "personal" {
				teamID = ""
			}
			if _, err = (&Service{repo: repo, dataDir: s.dataDir}).UpsertWorkspaceAsset(p.UserID, teamID, body); err != nil {
				return nil, err
			}
		}
		meta := canvasResourceMetadata(resource)
		meta["assetId"] = assetID
		height := 240.0
		if resource.Width > 0 && resource.Height > 0 {
			height = 340 * float64(resource.Height) / float64(resource.Width)
		}
		nodes = append(nodes, map[string]any{"id": args.NodeID, "type": resource.Kind, "title": args.Title, "width": 340, "height": height, "position": map[string]any{"x": 80 + len(nodes)*40, "y": 80}, "metadata": meta})
		doc["nodes"] = nodes
		if err = saveCloudAgentDocument(repo, canvas, doc, policy); err != nil {
			return nil, err
		}
		return map[string]any{"nodeId": args.NodeID, "assetId": assetID, "resourceId": resource.ID, "snapshotHash": cloudAgentCanvasHash(doc)}, nil
	})
}

func canvasResourceMetadata(resource *model.Resource) map[string]any {
	return map[string]any{
		"content": resourceFileURL(resource.ID), "storageKey": "resource:" + resource.ID,
		"resourceId": resource.ID, "status": "success", "naturalWidth": resource.Width,
		"naturalHeight": resource.Height, "durationMs": resource.DurationMs,
	}
}

func (s *Service) clientMCPModels(userID string, raw json.RawMessage) (any, error) {
	var args struct {
		Mode string `json:"mode"`
	}
	if err := decodeCloudAgentJSONObject(string(raw), &args); err != nil {
		return nil, err
	}
	if !slices.Contains([]string{"text", "image", "video", "audio"}, args.Mode) {
		return nil, BadAuthRequest("请选择文本、图片、视频或音频模型目录")
	}
	access, err := s.userGroupAccess(userID)
	if err != nil {
		return nil, err
	}
	intent := &ModelRequestIntent{Capability: args.Mode, Inputs: map[string]int{}, Options: map[string]any{}}
	catalog, err := s.ModelCatalog(access, intent)
	if err != nil {
		return nil, err
	}
	logical, err := s.PublicLogicalModels(access, intent)
	if err != nil {
		return nil, err
	}
	return map[string]any{"logicalModels": logical, "channels": catalog.Channels, "mode": args.Mode, "source": catalog.Source, "pricingScale": CreditScale}, nil
}
