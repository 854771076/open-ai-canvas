package app

import "math"

// 取景轨道只返回角度和时间，不将未知原生字段或资源正文带入 Agent 上下文。
func cloudAgentDirectorCameraUpSummary(value any) (map[string]any, error) {
	track := previsMapSafe(value)
	if len(track) != 1 || track["keys"] == nil {
		return nil, BadAuthRequest("机位取景旋转轨道结构无效")
	}
	keys, ok := track["keys"].([]any)
	if !ok || len(keys) > 4096 {
		return nil, BadAuthRequest("机位取景旋转关键帧数量无效")
	}
	result := []any{}
	ids := map[string]bool{}
	last := -1.0
	for _, raw := range keys {
		key := previsMapSafe(raw)
		id := stringValue(key["id"])
		if err := validateCloudAgentID(id, "机位取景关键帧 ID", 200); err != nil {
			return nil, err
		}
		time := numberValue(key["time"], math.NaN())
		rotation, valid := cloudAgentPrevisNumberVec3(key["rotation"])
		if ids[id] || math.IsNaN(time) || math.IsInf(time, 0) || time < 0 || time <= last || !valid {
			return nil, BadAuthRequest("机位取景关键帧身份、时间或旋转无效")
		}
		for _, angle := range rotation {
			if math.IsNaN(angle) || math.IsInf(angle, 0) {
				return nil, BadAuthRequest("机位取景角度必须有限")
			}
		}
		for field := range key {
			if field != "id" && field != "time" && field != "rotation" && field != "easing" {
				return nil, BadAuthRequest("机位取景关键帧包含未知字段")
			}
		}
		item := map[string]any{"id": id, "time": time, "rotation": cloudAgentPrevisVec3(rotation)}
		if easing, exists := key["easing"]; exists {
			if easing != "linear" && easing != "smooth" && easing != "step" {
				return nil, BadAuthRequest("机位取景缓动无效")
			}
			item["easing"] = easing
		}
		ids[id], last = true, time
		result = append(result, item)
	}
	return map[string]any{"keys": result}, nil
}
