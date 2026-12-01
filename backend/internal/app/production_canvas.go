package app

import (
	"encoding/json"
	"fmt"
	"math"
	"yingce/backend/internal/model"
)

func (s *Service) productionCanvasOrigin(userID, id, draftProjectID string) (float64, error) {
	canvas, err := s.repo.CanvasProjectForUser(userID, id)
	if err != nil {
		return 0, NotFound("目标画布不存在或无权访问")
	}
	if canvas.ProjectID != "" && canvas.ProjectID != draftProjectID {
		return 0, productionError(409, "production_canvas_link_conflict", "请选择尚未关联其他短剧项目的个人画布")
	}
	var payload struct {
		Nodes []struct {
			Position struct {
				Y float64 `json:"y"`
			} `json:"position"`
			Height float64 `json:"height"`
		} `json:"nodes"`
	}
	if err = json.Unmarshal([]byte(canvas.PayloadJSON), &payload); err != nil {
		return 0, BadAuthRequest("目标画布格式错误")
	}
	bottom := float64(0)
	for _, node := range payload.Nodes {
		if !math.IsNaN(node.Position.Y) && !math.IsInf(node.Position.Y, 0) {
			bottom = math.Max(bottom, node.Position.Y+math.Max(node.Height, 100))
		}
	}
	return bottom + 120, nil
}

// deliverProductionCanvas 只追加稳定产物节点。位置、时间和业务身份均来自冻结事实，
// 丢响应后复用同一操作回执，不能因为用户移动过节点而覆盖其精修结果。
func (s *Service) deliverProductionCanvas(run *model.ProductionRun) error {
	preview, err := s.repo.ProductionPreview(run.UserID, run.PreviewID)
	if err != nil {
		return err
	}
	var req ProductionPreviewRequest
	if err = json.Unmarshal([]byte(preview.RequestJSON), &req); err != nil {
		return err
	}
	if req.DestinationCanvasID == "" {
		return nil
	}
	if _, err = s.repo.CanvasProjectForUser(run.UserID, req.DestinationCanvasID); err != nil {
		return NotFound("目标画布已删除或无权回写")
	}
	episodes, err := s.repo.DramaEpisodes(run.ProjectID)
	if err != nil {
		return err
	}
	inputs := []DramaCanvasAssetInput{}
	for _, e := range episodes {
		if e.FinalResourceID == "" || e.FinalStale {
			return BadAuthRequest("成片尚未全部就绪")
		}
		inputs = append(inputs, DramaCanvasAssetInput{ResourceID: e.FinalResourceID, Title: e.Title, Category: "video"})
	}
	registered, err := s.DramaCanvasAssets(run.UserID, run.ProjectID, DramaCanvasAssetsRequest{Resources: inputs})
	if err != nil {
		return err
	}
	refs, ok := registered["assets"].([]map[string]string)
	if !ok || len(refs) != len(episodes) {
		return BadAuthRequest("成片素材登记未完成")
	}
	assetByID := map[string]string{}
	for _, ref := range refs {
		assetByID[ref["resourceId"]] = ref["assetId"]
	}
	operations := []CanvasOperation{}
	for index, e := range episodes {
		resource, err := s.repo.ResourceForUser(run.UserID, e.FinalResourceID)
		if err != nil {
			return err
		}
		height := float64(320)
		if resource.Width > 0 && resource.Height > 0 {
			height = 480 * float64(resource.Height) / float64(resource.Width)
		}
		node := map[string]any{"id": "production-" + run.ID + "-" + e.ID, "type": "video", "title": fmt.Sprintf("%s · 第 %d 集成片", run.Name, e.Number), "position": map[string]float64{"x": float64(index%3) * 560, "y": req.CanvasDeliveryY + float64(index/3)*1100}, "width": 480, "height": height, "createdAt": run.CreatedAt, "updatedAt": run.CreatedAt, "metadata": map[string]any{"content": resourceFileURL(resource.ID), "storageKey": "resource:" + resource.ID, "assetId": assetByID[resource.ID], "status": "success", "workflowKind": "final", "productionRunId": run.ID, "dramaRef": map[string]any{"projectId": run.ProjectID, "kind": "final", "id": e.ID}}}
		raw, err := json.Marshal(node)
		if err != nil {
			return err
		}
		operations = append(operations, CanvasOperation{Type: "create_node", Node: raw})
	}
	_, err = s.ApplyUserCanvasOperations(run.UserID, req.DestinationCanvasID, CanvasOperationsRequest{MutationID: "production:" + run.ID + ":finals", TrustedServerMutation: true, Operations: operations})
	return err
}
