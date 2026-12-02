package app

import "math"

// 旋转轨道只读角度、时间和缓动；不将未知字段或模型正文透传给 Agent。
func cloudAgentDirectorRotationSummary(value any) (map[string]any, error) {
	animation := previsMapSafe(value)
	mode := stringValue(animation["interpolation"])
	if value, exists := animation["interpolation"]; exists && value != "quaternion" {
		return nil, BadAuthRequest("原生旋转插值模式无效")
	}
	pivot, ok := cloudAgentPrevisNumberVec3(animation["pivot"])
	if !ok {
		return nil, BadAuthRequest("原生旋转轴心无效")
	}
	for _, value := range pivot {
		if !cloudAgentPrevisFinite(value) {
			return nil, BadAuthRequest("原生旋转轴心必须有限")
		}
	}
	keys := creationMaps(animation["keys"])
	if len(keys) < 1 || len(keys) != len(creationAnyList(animation["keys"])) || mode == "quaternion" && len(keys) > 4096 || mode == "" && len(keys) < 2 {
		return nil, BadAuthRequest("原生旋转关键帧数量无效")
	}
	result := []any{}
	ids := map[string]bool{}
	last := -1.0
	for index, key := range keys {
		time := numberValue(key["time"], math.NaN())
		degrees, valid := cloudAgentPrevisNumberVec3(key["degrees"])
		if !valid || !cloudAgentPrevisFinite(time) || time < 0 || time <= last {
			return nil, BadAuthRequest("原生旋转关键帧角度或时间无效")
		}
		for _, angle := range degrees {
			if !cloudAgentPrevisFinite(angle) {
				return nil, BadAuthRequest("原生旋转角度必须有限")
			}
		}
		item := map[string]any{"time": time, "degrees": cloudAgentPrevisVec3(degrees)}
		if key["id"] != nil || mode == "quaternion" {
			id := stringValue(key["id"])
			if err := validateCloudAgentID(id, "旋转关键帧 ID", 200); err != nil {
				return nil, err
			}
			if ids[id] {
				return nil, BadAuthRequest("旋转关键帧身份重复")
			}
			ids[id], item["id"] = true, id
		}
		if easing := key["easing"]; easing != nil {
			if _, err := cloudAgentDirectorEase(0.5, easing); err != nil {
				return nil, err
			}
			if name, ok := easing.(string); ok {
				item["easing"] = name
			} else {
				controls := creationAnyList(previsMapSafe(easing)["bezier"])
				item["easing"] = map[string]any{"bezier": []any{numberValue(controls[0], 0), numberValue(controls[1], 0), numberValue(controls[2], 0), numberValue(controls[3], 0)}}
			}
		}
		if index < 4096 {
			result = append(result, item)
		}
		last = time
	}
	if mode == "" {
		mode = "euler"
	}
	return map[string]any{"interpolation": mode, "pivot": cloudAgentPrevisVec3(pivot), "keys": result, "keyCount": len(keys), "truncated": len(keys) > len(result)}, nil
}
