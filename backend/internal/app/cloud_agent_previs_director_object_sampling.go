package app

import "math"

// 对象旋转存储相对基座的度，工具的 rotation 仍使用完整 XYZ 弧度朝向。
func cloudAgentDirectorObjectDegreesAt(entity map[string]any, time float64) ([]float64, error) {
	animation := previsMapSafe(entity["rotationAnimation"])
	if entity["rotationAnimation"] == nil {
		return []float64{0, 0, 0}, nil
	}
	if _, err := cloudAgentDirectorRotationSummary(animation); err != nil {
		return nil, err
	}
	keys := creationMaps(animation["keys"])
	at := func(key map[string]any) []float64 { v, _ := cloudAgentPrevisNumberVec3(key["degrees"]); return v }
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
	amount, err := cloudAgentDirectorEase((time-numberValue(a["time"], 0))/(numberValue(b["time"], 0)-numberValue(a["time"], 0)), a["easing"])
	if err != nil {
		return nil, err
	}
	av, bv := at(a), at(b)
	if animation["interpolation"] == "quaternion" {
		for i := range av {
			av[i] *= math.Pi / 180
			bv[i] *= math.Pi / 180
		}
		value := cloudAgentDirectorSlerpXYZ(av, bv, amount)
		for i := range value {
			value[i] *= 180 / math.Pi
		}
		return value, nil
	}
	return []float64{av[0] + (bv[0]-av[0])*amount, av[1] + (bv[1]-av[1])*amount, av[2] + (bv[2]-av[2])*amount}, nil
}

func cloudAgentDirectorObjectFrameAt(entity map[string]any, time float64) ([]float64, [4]float64, error) {
	var empty [4]float64
	position, ok := cloudAgentPrevisNumberVec3(entity["position"])
	if !ok {
		return nil, empty, BadAuthRequest("对象基础位置无效")
	}
	base, ok := cloudAgentPrevisNumberVec3(entity["rotation"])
	if !ok {
		return nil, empty, BadAuthRequest("对象基础朝向无效")
	}
	scale, scaleErr := cloudAgentDirectorObjectScaleAt(entity, time)
	if scaleErr != nil {
		return nil, empty, scaleErr
	}
	for i := range position {
		if !cloudAgentPrevisFinite(position[i]) || !cloudAgentPrevisFinite(base[i]) || !cloudAgentPrevisFinite(scale[i]) || scale[i] <= 0 {
			return nil, empty, BadAuthRequest("对象变换必须有限且缩放为正")
		}
	}
	if entity["path"] != nil {
		var err error
		position, err = cloudAgentDirectorPathPosition(previsMapSafe(entity["path"]), time)
		if err != nil {
			return nil, empty, err
		}
	}
	degrees, err := cloudAgentDirectorObjectDegreesAt(entity, time)
	if err != nil {
		return nil, empty, err
	}
	for i := range degrees {
		degrees[i] *= math.Pi / 180
	}
	baseQ := cloudAgentDirectorQuaternion(base)
	global := cloudAgentDirectorQuaternionProduct(baseQ, cloudAgentDirectorQuaternion(degrees))
	if animation := previsMapSafe(entity["rotationAnimation"]); len(animation) > 0 {
		pivot, _ := cloudAgentPrevisNumberVec3(animation["pivot"])
		for i := range pivot {
			pivot[i] *= scale[i]
		}
		before, after := cloudAgentDirectorRotateVector(baseQ, pivot), cloudAgentDirectorRotateVector(global, pivot)
		for i := range position {
			position[i] += before[i] - after[i]
			if !cloudAgentPrevisFinite(position[i]) {
				return nil, empty, BadAuthRequest("轴心旋转超出可表示范围")
			}
		}
	}
	return position, global, nil
}

func cloudAgentDirectorObjectOffset(entity map[string]any, rotation []float64) ([]float64, error) {
	base, ok := cloudAgentPrevisNumberVec3(entity["rotation"])
	if !ok {
		return nil, BadAuthRequest("对象基础朝向无效")
	}
	for _, angle := range base {
		if !cloudAgentPrevisFinite(angle) {
			return nil, BadAuthRequest("对象基础朝向必须有限")
		}
	}
	inverse := cloudAgentDirectorQuaternion(base)
	for i := 0; i < 3; i++ {
		inverse[i] = -inverse[i]
	}
	value := cloudAgentDirectorQuaternionEuler(cloudAgentDirectorQuaternionProduct(inverse, cloudAgentDirectorQuaternion(rotation)))
	for i := range value {
		value[i] *= 180 / math.Pi
	}
	return value, nil
}

// 删除末帧与人工冻结一致：保留轴心带来的世界位移，并平移已有位置曲线。
func cloudAgentDirectorFreezeObjectRotation(entity map[string]any, time float64) error {
	position, q, err := cloudAgentDirectorObjectFrameAt(entity, time)
	if err != nil {
		return err
	}
	authored, _ := cloudAgentPrevisNumberVec3(entity["position"])
	if entity["path"] != nil {
		authored, err = cloudAgentDirectorPathPosition(previsMapSafe(entity["path"]), time)
		if err != nil {
			return err
		}
	}
	delta := []float64{position[0] - authored[0], position[1] - authored[1], position[2] - authored[2]}
	base, _ := cloudAgentPrevisNumberVec3(entity["position"])
	for i := range base {
		base[i] += delta[i]
		if !cloudAgentPrevisFinite(base[i]) {
			return BadAuthRequest("冻结位置超出可表示范围")
		}
	}
	entity["position"] = cloudAgentPrevisVec3(base)
	for _, point := range creationMaps(previsMapSafe(entity["path"])["points"]) {
		value, _ := cloudAgentPrevisNumberVec3(point["position"])
		for i := range value {
			value[i] += delta[i]
			if !cloudAgentPrevisFinite(value[i]) {
				return BadAuthRequest("冻结路径超出可表示范围")
			}
		}
		point["position"] = cloudAgentPrevisVec3(value)
	}
	entity["rotation"] = cloudAgentPrevisVec3(cloudAgentDirectorQuaternionEuler(q))
	delete(entity, "rotationAnimation")
	return nil
}

func cloudAgentDirectorSourceHeading(path map[string]any, time float64) (*float64, error) {
	points := creationMaps(path["points"])
	if len(points) == 0 || points[0]["heading"] == nil {
		return nil, nil
	}
	value := func(point map[string]any) float64 { return numberValue(point["heading"], math.NaN()) }
	for _, point := range points {
		if !cloudAgentPrevisFinite(value(point)) {
			return nil, BadAuthRequest("原生路径朝向无效")
		}
	}
	result := value(points[0])
	if time >= numberValue(points[len(points)-1]["time"], 0) {
		result = value(points[len(points)-1])
	} else if time > numberValue(points[0]["time"], 0) {
		low, high := 0, len(points)-1
		for high-low > 1 {
			middle := (low + high) / 2
			if numberValue(points[middle]["time"], 0) <= time {
				low = middle
			} else {
				high = middle
			}
		}
		a, b := points[low], points[high]
		easing := a["segmentEasing"]
		if easing == nil {
			easing = a["outgoingEasing"]
		}
		if easing == nil {
			easing = b["easing"]
		}
		amount, err := cloudAgentDirectorEase((time-numberValue(a["time"], 0))/(numberValue(b["time"], 0)-numberValue(a["time"], 0)), easing)
		if err != nil {
			return nil, err
		}
		difference := value(b) - value(a)
		result = value(a) + math.Atan2(math.Sin(difference), math.Cos(difference))*amount
	}
	return &result, nil
}
