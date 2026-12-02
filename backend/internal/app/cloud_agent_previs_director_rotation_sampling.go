package app

import "math"

// 与项目锁定的 Three Quaternion.slerp / Euler(XYZ) 同步；录入新帧时采样实际姿态，不能回退到静态角度。
func cloudAgentDirectorCameraRotationAt(entity, track map[string]any, time float64) ([]float64, error) {
	base := []float64{0, 0, 0}
	if previsMapSafe(entity["camera"])["upRotation"] != nil {
		var ok bool
		base, ok = cloudAgentPrevisNumberVec3(entity["rotation"])
		if !ok {
			return nil, BadAuthRequest("机位基础旋转无效")
		}
	}
	keys := creationMaps(track["keys"])
	if len(keys) == 0 {
		return base, nil
	}
	at := func(key map[string]any) []float64 {
		value, _ := cloudAgentPrevisNumberVec3(key["rotation"])
		return value
	}
	if time <= numberValue(keys[0]["time"], 0) {
		return at(keys[0]), nil
	}
	if time >= numberValue(keys[len(keys)-1]["time"], 0) {
		return at(keys[len(keys)-1]), nil
	}
	low, high := 0, len(keys)-1
	for high-low > 1 {
		middle := (low + high) / 2
		if numberValue(keys[middle]["time"], 0) <= time {
			low = middle
		} else {
			high = middle
		}
	}
	a, b := keys[low], keys[high]
	progress := (time - numberValue(a["time"], 0)) / math.Max(numberValue(b["time"], 0)-numberValue(a["time"], 0), 0.001)
	easing := stringValue(a["easing"])
	if easing == "step" {
		progress = 0
	} else if easing == "smooth" {
		progress = progress * progress * (3 - 2*progress)
	}
	return cloudAgentDirectorSlerpXYZ(at(a), at(b), progress), nil
}
