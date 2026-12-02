package app

import "math"

// 比例轨道只暴露编辑需要的字段，模型正文与未知字段不能随摘要进入 Agent。
func cloudAgentDirectorScaleSummary(value any) (map[string]any, error) {
	keys := creationMaps(previsMapSafe(value)["keys"])
	if len(keys) < 1 || len(keys) > 4096 || len(keys) != len(creationAnyList(previsMapSafe(value)["keys"])) {
		return nil, BadAuthRequest("缩放关键帧需1至4096帧")
	}
	result := []any{}
	ids := map[string]bool{}
	last := -1.0
	for _, key := range keys {
		id := stringValue(key["id"])
		if err := validateCloudAgentID(id, "缩放关键帧 ID", 200); err != nil {
			return nil, err
		}
		time := numberValue(key["time"], math.NaN())
		scale, ok := cloudAgentPrevisNumberVec3(key["scale"])
		if ids[id] || !cloudAgentPrevisFinite(time) || time < 0 || time <= last || !ok {
			return nil, BadAuthRequest("缩放关键帧标识、比例或时间无效")
		}
		for _, value := range scale {
			if value <= 0 {
				return nil, BadAuthRequest("缩放比例必须为正数")
			}
		}
		item := map[string]any{"id": id, "time": time, "scale": cloudAgentPrevisVec3(scale)}
		if easing := key["easing"]; easing != nil {
			if _, err := cloudAgentDirectorEase(.5, easing); err != nil {
				return nil, err
			}
			if name, ok := easing.(string); ok {
				item["easing"] = name
			} else {
				controls := creationAnyList(previsMapSafe(easing)["bezier"])
				item["easing"] = map[string]any{"bezier": []any{numberValue(controls[0], 0), numberValue(controls[1], 0), numberValue(controls[2], 0), numberValue(controls[3], 0)}}
			}
		}
		ids[id] = true
		last = time
		result = append(result, item)
	}
	return map[string]any{"keys": result}, nil
}

func cloudAgentDirectorObjectScaleAt(entity map[string]any, time float64) ([]float64, error) {
	if entity["scaleAnimation"] == nil {
		value, ok := cloudAgentPrevisNumberVec3(entity["scale"])
		if !ok {
			return nil, BadAuthRequest("对象基础缩放无效")
		}
		for _, v := range value {
			if v <= 0 {
				return nil, BadAuthRequest("对象基础缩放必须为正数")
			}
		}
		return value, nil
	}
	if _, err := cloudAgentDirectorScaleSummary(entity["scaleAnimation"]); err != nil {
		return nil, err
	}
	keys := creationMaps(previsMapSafe(entity["scaleAnimation"])["keys"])
	at := func(key map[string]any) []float64 { value, _ := cloudAgentPrevisNumberVec3(key["scale"]); return value }
	if time <= numberValue(keys[0]["time"], 0) {
		return at(keys[0]), nil
	}
	if time >= numberValue(keys[len(keys)-1]["time"], 0) {
		return at(keys[len(keys)-1]), nil
	}
	low, high := 0, len(keys)-1
	for high-low > 1 {
		mid := (low + high) / 2
		if numberValue(keys[mid]["time"], 0) <= time {
			low = mid
		} else {
			high = mid
		}
	}
	a, b := keys[low], keys[high]
	amount, err := cloudAgentDirectorEase((time-numberValue(a["time"], 0))/(numberValue(b["time"], 0)-numberValue(a["time"], 0)), a["easing"])
	if err != nil {
		return nil, err
	}
	av, bv := at(a), at(b)
	for i := range av {
		weight := amount
		if av[i] > bv[i] {
			weight = 1 - amount
		}
		av[i] = math.Min(av[i], bv[i]) + math.Abs(bv[i]-av[i])*weight
	}
	return av, nil
}
