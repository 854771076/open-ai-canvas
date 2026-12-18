package app

import (
	"encoding/json"
	"fmt"
	"strings"
)

// 位置帧身份可在读取时生成，但只有正式位置写入才保存；读取不能改变快照或重编号已有帧。
func cloudAgentDirectorPositionKeyPath(entity map[string]any) (map[string]any, error) {
	if entity["path"] == nil {
		return nil, nil
	}
	raw, err := json.Marshal(entity["path"])
	if err != nil {
		return nil, err
	}
	var path map[string]any
	if err := json.Unmarshal(raw, &path); err != nil {
		return nil, err
	}
	if err := cloudAgentDirectorValidateKeyPath(path); err != nil {
		return nil, err
	}
	used := map[string]bool{}
	ids := map[string]bool{}
	points := creationMaps(path["points"])
	for _, point := range points {
		if value, exists := point["id"]; exists {
			id, ok := value.(string)
			if !ok {
				return nil, BadAuthRequest("位置帧身份必须为字符串")
			}
			if err := validateCloudAgentID(id, "位置帧 ID", 200); err != nil {
				return nil, err
			}
			if ids[id] {
				return nil, BadAuthRequest("位置帧身份重复")
			}
			ids[id], used[id] = true, true
		}
	}
	for index, point := range points {
		if point["id"] != nil {
			continue
		}
		prefix := truncateRunes(stringValue(entity["id"]), 80)
		id := fmt.Sprintf("%s-position-%d", prefix, index+1)
		for suffix := 1; used[id]; suffix++ {
			id = fmt.Sprintf("%s-position-%d-%d", prefix, index+1, suffix)
		}
		point["id"], used[id] = id, true
	}
	return path, nil
}

func cloudAgentDirectorValidateKeyPath(path map[string]any) error {
	points := creationMaps(path["points"])
	if len(points) == 0 || len(points) != len(creationAnyList(path["points"])) {
		return BadAuthRequest("机位位置轨道至少需要一个有效帧")
	}
	if _, ok := path["smooth"].(bool); !ok {
		return BadAuthRequest("机位路径曲线类型无效")
	}
	headings := false
	for _, point := range points {
		headings = headings || point["heading"] != nil
	}
	for _, point := range points {
		if headings && !cloudAgentPrevisFinite(point["heading"]) {
			return BadAuthRequest("原生路径朝向必须在每个源点设置有限弧度")
		}
		if value, present := point["segmentEasing"]; present {
			if value == nil {
				return BadAuthRequest("直线出段缓动不能为null")
			}
			if _, err := cloudAgentDirectorEase(0.5, value); err != nil {
				return err
			}
		}
		for _, field := range []string{"easing", "outgoingEasing"} {
			if _, err := cloudAgentDirectorEase(0.5, point[field]); err != nil {
				return err
			}
			if path["interpolation"] == "continuous" && point[field] != nil && point[field] != "linear" {
				return BadAuthRequest("连贯运动不能叠加分段缓动，请先在导演台切换路径插值")
			}
		}
	}
	if _, err := cloudAgentDirectorPathPosition(path, 0); err != nil {
		return err
	}
	return nil
}

// 原生路径的片段使用播放时间到共享源曲线的映射，不能把源时间当成当前戏段时间写入。
func cloudAgentDirectorPositionSourceTime(path map[string]any, time float64) (float64, error) {
	sections := creationMaps(path["sections"])
	if len(sections) == 0 {
		return time, nil
	}
	var ending map[string]any
	for _, section := range sections {
		start, end := numberValue(section["start"], 0), numberValue(section["end"], 0)
		if time >= start && time < end {
			from, to := numberValue(section["from"], 0), numberValue(section["to"], 0)
			return from + cloudAgentPrevisClamp((time-start)/(end-start), 0, 1)*(to-from), nil
		}
		if time == end {
			ending = section
		}
	}
	// 相邻片段交界属于右段；仅无右段时允许修改左段终点，保持与播放求值一致。
	if ending != nil {
		return numberValue(ending["to"], 0), nil
	}
	return 0, cloudAgentFieldError("time", "native_path_clip_scope", "分割路径只能在已有片段内部录入位置帧，未改动共享曲线")
}

func cloudAgentDirectorCameraKeyframePatch(scene, state map[string]any, operation cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), operation.ID)
	camera := previsMapSafe(entity["camera"])
	if entity == nil || entity["kind"] != "camera" || len(camera) == 0 || boolValue(entity["locked"], false) {
		return empty, cloudAgentFieldError("id", "native_entity_unavailable", "机位不存在或已锁定")
	}
	if camera["mode"] != "free" {
		return empty, cloudAgentFieldError("id", "native_camera_animated", "跟随或主观机位请先在导演台切换为自由机位")
	}
	channel := operation.KeyframeChannel
	if channel == "" {
		channel = "transform"
		if operation.Position != nil && operation.Rotation == nil {
			channel = "position"
		}
		if operation.Rotation != nil && operation.Position == nil {
			channel = "rotation"
		}
	}
	if err := cloudAgentPrevisValidateEnum(channel, "keyframeChannel", "position", "rotation", "transform"); err != nil {
		return empty, err
	}
	positionChannel, rotationChannel := channel != "rotation", channel != "position"
	if !positionChannel && operation.Position != nil || !rotationChannel && operation.Rotation != nil {
		return empty, BadAuthRequest("关键帧字段与 keyframeChannel 不匹配")
	}
	removing := operation.Type == "camera_keyframe_remove"
	if !removing {
		if operation.Time == nil {
			return empty, BadAuthRequest("机位关键帧需要 time")
		}
		if err := cloudAgentPrevisFiniteInRange(*operation.Time, "time", 0, numberValue(state["duration"], 0)); err != nil {
			return empty, err
		}
		if err := cloudAgentPrevisValidateEasing(operation.Easing); err != nil {
			return empty, err
		}
		if rotationChannel && camera["aim"] != "target" {
			return empty, cloudAgentFieldError("rotation", "native_camera_aim", "取景旋转帧控制看向目标的上方向；手动朝向请先在导演台切换为看向目标")
		}
	}
	for value, field := range map[*[]float64]string{operation.Position: "position", operation.Rotation: "rotation"} {
		if value != nil {
			if err := cloudAgentPrevisValidateVec3(*value, field); err != nil {
				return empty, err
			}
		}
	}
	path, err := cloudAgentDirectorPositionKeyPath(entity)
	if err != nil {
		return empty, err
	}
	up := map[string]any{"keys": []any{}}
	if camera["upRotation"] != nil {
		up, err = cloudAgentDirectorCameraUpSummary(camera["upRotation"])
		if err != nil {
			return empty, err
		}
	}
	positionKeys, rotationKeys := creationMaps(path["points"]), creationMaps(up["keys"])
	id := ""
	if operation.KeyframeID != nil {
		id = *operation.KeyframeID
		if err := validateCloudAgentID(id, "keyframeId", 200); err != nil {
			return empty, err
		}
	}
	if removing && id == "" {
		return empty, BadAuthRequest("删除机位关键帧需要 keyframeId")
	}
	positionBefore, rotationBefore := entity["position"], entity["rotation"]
	positionChanged, rotationChanged := false, false
	details := []string{}
	if removing {
		if positionChannel {
			if len(positionKeys) == 1 && stringValue(positionKeys[0]["id"]) == id {
				positionBefore = positionKeys[0]["position"]
			}
			positionKeys, positionChanged = cloudAgentDirectorRemoveFrame(positionKeys, id)
		}
		if rotationChannel {
			if len(rotationKeys) == 1 && stringValue(rotationKeys[0]["id"]) == id && camera["aim"] == "target" {
				rotationBefore = rotationKeys[0]["rotation"]
			}
			rotationKeys, rotationChanged = cloudAgentDirectorRemoveFrame(rotationKeys, id)
		}
		if !positionChanged && !rotationChanged {
			return empty, cloudAgentFieldError("keyframeId", "native_keyframe_missing", "所选通道没有此关键帧，请重新读取")
		}
		details = append(details, "删除帧 "+id)
	} else {
		time := *operation.Time
		sourceTime := time
		if positionChannel && path != nil {
			sourceTime, err = cloudAgentDirectorPositionSourceTime(path, time)
			if err != nil {
				return empty, err
			}
		}
		positionKey, rotationKey := cloudAgentDirectorFindFrame(positionKeys, id, sourceTime), cloudAgentDirectorFindFrame(rotationKeys, id, time)
		freshID := id
		if freshID == "" {
			if positionChannel && positionKey != nil {
				freshID = stringValue(positionKey["id"])
			}
			if freshID == "" && rotationChannel && rotationKey != nil {
				freshID = stringValue(rotationKey["id"])
			}
			if freshID == "" {
				freshID = cloudAgentDirectorUnusedFrameID(operation.ID, positionKeys, rotationKeys)
			}
		}
		if positionChannel {
			value := []float64(nil)
			if operation.Position != nil {
				value = *operation.Position
			} else if positionKey == nil {
				value, _ = cloudAgentPrevisNumberVec3(entity["position"])
				if path != nil {
					value, err = cloudAgentDirectorPathPosition(path, time)
					if err != nil {
						return empty, err
					}
				}
			}
			if value == nil && positionKey == nil {
				return empty, BadAuthRequest("机位基础位置无效")
			}
			if path == nil {
				path = map[string]any{"smooth": false, "points": []any{}}
			}
			if operation.Easing != "" && operation.Easing != "linear" && path["interpolation"] == "continuous" {
				return empty, BadAuthRequest("连贯路径请先在导演台切换为分段曲线，再设置关键帧缓动")
			}
			positionKeys, positionKey, err = cloudAgentDirectorEditFrame(positionKeys, positionKey, freshID, sourceTime, "position", value)
			if err != nil {
				return empty, err
			}
			if operation.Easing != "" && path["interpolation"] != "continuous" {
				cloudAgentDirectorOutgoingEase(positionKeys, positionKey, operation.Easing)
			}
			positionChanged = true
			details = append(details, fmt.Sprintf("位置帧 %s：播放 %.6fs / 源 %.6fs，坐标 %v", stringValue(positionKey["id"]), time, sourceTime, positionKey["position"]))
		}
		if rotationChannel {
			value := []float64(nil)
			if operation.Rotation != nil {
				value = *operation.Rotation
			} else if rotationKey == nil {
				value, err = cloudAgentDirectorCameraRotationAt(entity, up, time)
				if err != nil {
					return empty, err
				}
			}
			rotationKeys, rotationKey, err = cloudAgentDirectorEditFrame(rotationKeys, rotationKey, freshID, time, "rotation", value)
			if err != nil {
				return empty, err
			}
			if operation.Easing != "" {
				rotationKey["easing"] = operation.Easing
			}
			rotationChanged = true
			details = append(details, fmt.Sprintf("取景帧 %s：%.6fs，弧度 %v", stringValue(rotationKey["id"]), time, rotationKey["rotation"]))
		}
	}
	// 所有修改都发生在独立轨道副本上；两通道和片段范围校验通过后才一次写回。
	if positionChanged && len(positionKeys) > 0 {
		path["points"] = cloudAgentDirectorKeyList(positionKeys)
		if err := cloudAgentDirectorValidateKeyPath(path); err != nil {
			return empty, err
		}
	}
	if rotationChanged {
		up["keys"] = cloudAgentDirectorKeyList(rotationKeys)
		if _, err := cloudAgentDirectorCameraUpSummary(up); err != nil {
			return empty, err
		}
	}
	projected := cloudAgentPrevisFindByID(creationMaps(scene["cameras"]), operation.ID)
	transform := previsMapSafe(projected["transform"])
	if projected == nil || len(transform) == 0 {
		return empty, BadAuthRequest("机位读取视图不存在，请重新保存原生工程")
	}
	if positionChanged {
		entity["position"] = positionBefore
		if len(positionKeys) == 0 {
			entity["path"] = nil
		} else {
			entity["path"] = path
		}
		transform["position"] = positionBefore
	}
	if rotationChanged {
		entity["rotation"], camera["upRotation"] = rotationBefore, up
		transform["rotation"] = rotationBefore
	}
	return cloudAgentApprovalPreviewItem{Operation: operation.Type, NodeID: operation.ID, NodeTitle: stringValue(entity["name"]), Summary: fmt.Sprintf("机位 %s / %s：%s；保留未指定通道、曲线、表演及其他戏段", operation.ID, channel, strings.Join(details, "；"))}, nil
}

func cloudAgentDirectorKeyList(keys []map[string]any) []any {
	result := make([]any, 0, len(keys))
	for _, key := range keys {
		result = append(result, key)
	}
	return result
}
