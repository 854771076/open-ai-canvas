package app

import (
	"encoding/json"
	"strings"
)

func cloudAgentDirectorValidateBlocking(state, blocking map[string]any) error {
	for key := range blocking {
		if key != "markers" && key != "paths" {
			return BadAuthRequest("空间参考包含未知字段")
		}
	}
	ids := map[string]bool{}
	for _, entity := range creationMaps(state["entities"]) {
		ids[stringValue(entity["id"])] = true
	}
	for _, key := range []string{"markers", "paths"} {
		items := creationMaps(blocking[key])
		if _, ok := blocking[key].([]any); !ok {
			return BadAuthRequest("空间参考列表结构无效")
		}
		if len(items) != len(creationAnyList(blocking[key])) {
			return BadAuthRequest("空间参考对象结构无效")
		}
		limit := 32
		if key == "markers" {
			limit = 64
		}
		if len(items) > limit {
			return BadAuthRequest("空间参考数量超出限制")
		}
		labels := map[string]bool{}
		for _, item := range items {
			id := stringValue(item["id"])
			if err := validateCloudAgentID(id, "空间参考 ID", 80); err != nil {
				return err
			}
			if ids[id] {
				return BadAuthRequest("空间参考标识与实体或其他参考重复")
			}
			ids[id] = true
			max := 16
			if key == "markers" {
				max = 8
			}
			label := stringValue(item["label"])
			if strings.HasPrefix(label, "\ufeff") || strings.HasSuffix(label, "\ufeff") {
				return BadAuthRequest("空间参考标签不能含首尾空白")
			}
			if err := cloudAgentPrevisValidateText(label, "空间参考标签", max, true); err != nil {
				return err
			}
			fold := strings.ToLower(label)
			if labels[fold] {
				return BadAuthRequest("同类空间参考标签重复")
			}
			labels[fold] = true
			for field := range item {
				if field != "id" && field != "label" && !(key == "markers" && field == "position") && !(key == "paths" && field == "points") {
					return BadAuthRequest("空间参考包含未知属性")
				}
			}
			if key == "markers" {
				position, ok := cloudAgentPrevisNumberVec3(item["position"])
				if !ok {
					return BadAuthRequest("标记点坐标无效")
				}
				if err := cloudAgentPrevisValidateVec3(position, "标记点"); err != nil {
					return err
				}
			}
		}
	}
	return cloudAgentPrevisValidateSketchPaths(map[string]any{"paths": blocking["paths"]})
}

func cloudAgentDirectorBlockingPatch(scene, state map[string]any, operation cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	blocking := map[string]any{"markers": []any{}, "paths": []any{}}
	if state["blocking"] != nil {
		raw, err := json.Marshal(state["blocking"])
		if err != nil {
			return empty, err
		}
		if err := json.Unmarshal(raw, &blocking); err != nil {
			return empty, err
		}
	}
	key := "paths"
	if strings.HasPrefix(operation.Type, "director_marker_") {
		key = "markers"
	}
	items := creationMaps(blocking[key])
	item := cloudAgentPrevisFindByID(items, operation.ID)
	if strings.HasSuffix(operation.Type, "_add") {
		if item != nil {
			return empty, BadAuthRequest("空间参考 ID 已存在")
		}
		item = map[string]any{"id": operation.ID}
		items = append(items, item)
	} else if item == nil {
		return empty, BadAuthRequest("空间参考已不存在，请重新读取")
	}
	if strings.HasSuffix(operation.Type, "_remove") {
		next := []map[string]any{}
		for _, candidate := range items {
			if stringValue(candidate["id"]) != operation.ID {
				next = append(next, candidate)
			}
		}
		items = next
	} else {
		if operation.Name != nil {
			item["label"] = *operation.Name
		}
		if operation.Position != nil {
			if err := cloudAgentPrevisValidateVec3(*operation.Position, "标记点"); err != nil {
				return empty, err
			}
			item["position"] = cloudAgentPrevisVec3(*operation.Position)
		}
		if operation.PathPoints != nil {
			points := []any{}
			for _, point := range operation.PathPoints {
				if err := cloudAgentPrevisValidateVec3(point, "参考轨迹点"); err != nil {
					return empty, err
				}
				points = append(points, cloudAgentPrevisVec3(point))
			}
			item["points"] = points
		}
	}
	stored := []any{}
	for _, item := range items {
		stored = append(stored, item)
	}
	blocking[key] = stored
	if err := cloudAgentDirectorValidateBlocking(state, blocking); err != nil {
		return empty, err
	}
	state["blocking"] = blocking
	scene["markers"], scene["paths"] = blocking["markers"], blocking["paths"]
	return cloudAgentApprovalPreviewItem{Operation: operation.Type, NodeID: operation.ID, Summary: "更新当前戏段空间标记或参考轨迹；保留所有对象运动与其他戏段"}, nil
}
