package app

import (
	"encoding/json"
	"fmt"
)

func cloudAgentDirectorObjectKeyframePatch(scene, state map[string]any, operation cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), operation.ID)
	if entity == nil || boolValue(entity["locked"], false) {
		return empty, cloudAgentFieldError("id", "native_entity_unavailable", "对象不存在或已锁定")
	}
	if entity["kind"] != "prop" || entity["light"] != nil || entity["handBinding"] != nil {
		return empty, cloudAgentFieldError("id", "native_path_binding", "对象关键帧目前适用于独立道具、模型和布景；人物、手持绑定及灯光请使用对应导演台轨道")
	}
	channel := operation.KeyframeChannel
	if channel == "" {
		channel = "transform"
		if operation.Position != nil && operation.Rotation == nil && operation.Scale == nil {
			channel = "position"
		}
		if operation.Rotation != nil && operation.Position == nil && operation.Scale == nil {
			channel = "rotation"
		}
		if operation.Scale != nil && operation.Position == nil && operation.Rotation == nil {
			channel = "scale"
		}
	}
	if err := cloudAgentPrevisValidateEnum(channel, "keyframeChannel", "position", "rotation", "scale", "transform"); err != nil {
		return empty, err
	}
	positionChannel, rotationChannel := channel == "position" || channel == "transform", channel == "rotation" || channel == "transform"
	scaleChannel := channel == "scale" || channel == "transform" && (operation.Scale != nil || operation.Type == "object_keyframe_remove")
	if !positionChannel && operation.Position != nil || !rotationChannel && operation.Rotation != nil || !scaleChannel && operation.Scale != nil {
		return empty, BadAuthRequest("关键帧字段与 keyframeChannel 不匹配")
	}
	removing := operation.Type == "object_keyframe_remove"
	if !removing {
		if operation.Time == nil {
			return empty, BadAuthRequest("对象关键帧需要 time")
		}
		if err := cloudAgentPrevisFiniteInRange(*operation.Time, "time", 0, numberValue(state["duration"], 0)); err != nil {
			return empty, err
		}
		if err := cloudAgentPrevisValidateEasing(operation.Easing); err != nil {
			return empty, err
		}
	}
	for value, field := range map[*[]float64]string{operation.Position: "position", operation.Rotation: "rotation", operation.Scale: "scale"} {
		if value != nil {
			if err := cloudAgentPrevisValidateVec3(*value, field); err != nil {
				return empty, err
			}
		}
	}
	if operation.Scale != nil {
		for _, value := range *operation.Scale {
			if value <= 0 {
				return empty, BadAuthRequest("缩放比例必须为正数")
			}
		}
	}
	id := ""
	if operation.KeyframeID != nil {
		id = *operation.KeyframeID
		if err := validateCloudAgentID(id, "keyframeId", 200); err != nil {
			return empty, err
		}
	}
	if removing && id == "" {
		return empty, BadAuthRequest("删除对象关键帧需要 keyframeId")
	}
	// 只复制会编辑的轨道，避免每次写帧序列化模型／网格正文；完整校验通过前不修改原对象。
	next := make(map[string]any, len(entity))
	for key, value := range entity {
		next[key] = value
	}
	path, err := cloudAgentDirectorPositionKeyPath(next)
	if err != nil {
		return empty, err
	}
	animation := previsMapSafe(next["rotationAnimation"])
	if next["rotationAnimation"] != nil {
		if _, err := cloudAgentDirectorRotationSummary(animation); err != nil {
			return empty, err
		}
		if rotationChannel && animation["interpolation"] != "quaternion" {
			return empty, cloudAgentFieldError("rotation", "native_rotation_turns", "逐轴多圈轨道请在导演台编辑，工具不会将其改成短弧旋转")
		}
		if rotationChannel {
			raw, err := json.Marshal(animation)
			if err != nil {
				return empty, err
			}
			var copied map[string]any
			if err := json.Unmarshal(raw, &copied); err != nil {
				return empty, err
			}
			animation = copied
		}
	} else {
		animation = map[string]any{"interpolation": "quaternion", "pivot": []any{0, 0, 0}, "keys": []any{}}
	}
	positionKeys, rotationKeys := creationMaps(path["points"]), creationMaps(animation["keys"])
	scaleAnimation := previsMapSafe(next["scaleAnimation"])
	if next["scaleAnimation"] != nil {
		if _, err := cloudAgentDirectorScaleSummary(scaleAnimation); err != nil {
			return empty, err
		}
		if scaleChannel {
			raw, err := json.Marshal(scaleAnimation)
			if err != nil {
				return empty, err
			}
			var copied map[string]any
			if err := json.Unmarshal(raw, &copied); err != nil {
				return empty, err
			}
			scaleAnimation = copied
		}
	} else {
		scaleAnimation = map[string]any{"keys": []any{}}
	}
	scaleKeys := creationMaps(scaleAnimation["keys"])
	positionChanged, rotationChanged, scaleChanged := false, false, false
	if removing {
		if scaleChannel {
			if len(scaleKeys) == 1 && stringValue(scaleKeys[0]["id"]) == id {
				next["scale"] = scaleKeys[0]["scale"]
				delete(next, "scaleAnimation")
			}
			scaleKeys, scaleChanged = cloudAgentDirectorRemoveFrame(scaleKeys, id)
		}
		if rotationChannel {
			if len(rotationKeys) == 1 && stringValue(rotationKeys[0]["id"]) == id {
				if path != nil {
					next["path"] = path
				}
				if err := cloudAgentDirectorFreezeObjectRotation(next, numberValue(rotationKeys[0]["time"], 0)); err != nil {
					return empty, err
				}
				// 冻结已平移副本中的位置点，保留同一份曲线供组合删除继续处理。
				path, err = cloudAgentDirectorPositionKeyPath(next)
				if err != nil {
					return empty, err
				}
				positionKeys = creationMaps(path["points"])
			}
			rotationKeys, rotationChanged = cloudAgentDirectorRemoveFrame(rotationKeys, id)
		}
		if positionChannel {
			if len(positionKeys) == 1 && stringValue(positionKeys[0]["id"]) == id {
				next["position"] = positionKeys[0]["position"]
			}
			positionKeys, positionChanged = cloudAgentDirectorRemoveFrame(positionKeys, id)
		}
		if !positionChanged && !rotationChanged && !scaleChanged {
			return empty, cloudAgentFieldError("keyframeId", "native_keyframe_missing", "所选通道没有此关键帧，请重新读取")
		}
	} else {
		time, sourceTime := *operation.Time, *operation.Time
		if positionChannel && path != nil {
			sourceTime, err = cloudAgentDirectorPositionSourceTime(path, time)
			if err != nil {
				return empty, err
			}
		}
		positionKey, rotationKey := cloudAgentDirectorFindFrame(positionKeys, id, sourceTime), cloudAgentDirectorFindFrame(rotationKeys, id, time)
		scaleKey := cloudAgentDirectorFindFrame(scaleKeys, id, time)
		freshID := id
		if freshID == "" {
			if positionChannel && positionKey != nil {
				freshID = stringValue(positionKey["id"])
			}
			if freshID == "" && rotationChannel && rotationKey != nil {
				freshID = stringValue(rotationKey["id"])
			}
			if freshID == "" {
				if scaleChannel && scaleKey != nil {
					freshID = stringValue(scaleKey["id"])
				}
			}
			if freshID == "" {
				freshID = cloudAgentDirectorUnusedFrameID(operation.ID, positionKeys, rotationKeys, scaleKeys)
			}
		}
		// 先应用比例，后续世界位置写入才能补偿同一时刻正确的旋转轴心位移。
		if scaleChannel {
			var value []float64
			if operation.Scale != nil {
				value = *operation.Scale
			} else if scaleKey == nil {
				value, err = cloudAgentDirectorObjectScaleAt(next, time)
				if err != nil {
					return empty, err
				}
			}
			scaleKeys, scaleKey, err = cloudAgentDirectorEditFrame(scaleKeys, scaleKey, freshID, time, "scale", value)
			if err != nil {
				return empty, err
			}
			if operation.Easing != "" {
				easing := operation.Easing
				if easing == "step" {
					easing = "hold"
				}
				scaleKey["easing"] = easing
			}
			scaleAnimation["keys"] = cloudAgentDirectorKeyList(scaleKeys)
			if _, err := cloudAgentDirectorScaleSummary(scaleAnimation); err != nil {
				return empty, err
			}
			next["scaleAnimation"] = scaleAnimation
			scaleChanged = true
		}
		if rotationChannel {
			var degrees []float64
			if operation.Rotation != nil {
				degrees, err = cloudAgentDirectorObjectOffset(next, *operation.Rotation)
			} else if rotationKey == nil {
				degrees, err = cloudAgentDirectorObjectDegreesAt(next, time)
			}
			if err != nil {
				return empty, err
			}
			rotationKeys, rotationKey, err = cloudAgentDirectorEditFrame(rotationKeys, rotationKey, freshID, time, "degrees", degrees)
			if err != nil {
				return empty, err
			}
			if operation.Easing != "" {
				easing := operation.Easing
				if easing == "step" {
					easing = "hold"
				}
				rotationKey["easing"] = easing
			}
			animation["keys"] = cloudAgentDirectorKeyList(rotationKeys)
			if _, err := cloudAgentDirectorRotationSummary(animation); err != nil {
				return empty, err
			}
			next["rotationAnimation"] = animation
			rotationChanged = true
		}
		if positionChannel {
			var position []float64
			if operation.Position != nil {
				// 工具坐标是最终世界位置；原生位置轨道存储轴心旋转之前的坐标。
				actual, _, sampleErr := cloudAgentDirectorObjectFrameAt(next, time)
				if sampleErr != nil {
					return empty, sampleErr
				}
				authored, _ := cloudAgentPrevisNumberVec3(next["position"])
				if path != nil {
					authored, err = cloudAgentDirectorPathPosition(path, time)
					if err != nil {
						return empty, err
					}
				}
				position = make([]float64, 3)
				for axis := range position {
					position[axis] = (*operation.Position)[axis] - (actual[axis] - authored[axis])
				}
			} else if positionKey == nil {
				position, _ = cloudAgentPrevisNumberVec3(next["position"])
				if path != nil {
					position, err = cloudAgentDirectorPathPosition(path, time)
					if err != nil {
						return empty, err
					}
				}
			}
			if position == nil && positionKey == nil {
				return empty, BadAuthRequest("对象基础位置无效")
			}
			var heading *float64
			if positionKey == nil && path != nil {
				heading, err = cloudAgentDirectorSourceHeading(path, sourceTime)
				if err != nil {
					return empty, err
				}
			}
			if path == nil {
				path = map[string]any{"smooth": false, "points": []any{}}
			}
			if operation.Easing != "" && operation.Easing != "linear" && path["interpolation"] == "continuous" {
				return empty, BadAuthRequest("连贯路径请先在导演台切换为分段曲线，再设置关键帧缓动")
			}
			positionKeys, positionKey, err = cloudAgentDirectorEditFrame(positionKeys, positionKey, freshID, sourceTime, "position", position)
			if err != nil {
				return empty, err
			}
			if heading != nil {
				positionKey["heading"] = *heading
			}
			if operation.Easing != "" && path["interpolation"] != "continuous" {
				cloudAgentDirectorOutgoingEase(positionKeys, positionKey, operation.Easing)
			}
			positionChanged = true
		}
	}
	if positionChanged {
		if len(positionKeys) == 0 {
			next["path"] = nil
		} else {
			path["points"] = cloudAgentDirectorKeyList(positionKeys)
			if err := cloudAgentDirectorValidateKeyPath(path); err != nil {
				return empty, err
			}
			next["path"] = path
		}
	}
	if rotationChanged && len(rotationKeys) > 0 {
		animation["keys"] = cloudAgentDirectorKeyList(rotationKeys)
		if _, err := cloudAgentDirectorRotationSummary(animation); err != nil {
			return empty, err
		}
		next["rotationAnimation"] = animation
	}
	if scaleChanged && len(scaleKeys) > 0 {
		scaleAnimation["keys"] = cloudAgentDirectorKeyList(scaleKeys)
		if _, err := cloudAgentDirectorScaleSummary(scaleAnimation); err != nil {
			return empty, err
		}
		next["scaleAnimation"] = scaleAnimation
	}
	projected := cloudAgentPrevisFindByID(creationMaps(scene["objects"]), operation.ID)
	transform := previsMapSafe(projected["transform"])
	if projected == nil || len(transform) == 0 {
		return empty, BadAuthRequest("对象读取视图不存在，请重新保存原生工程")
	}
	for key := range entity {
		delete(entity, key)
	}
	for key, value := range next {
		entity[key] = value
	}
	transform["position"], transform["rotation"] = entity["position"], entity["rotation"]
	if scaleChanged {
		transform["scale"] = entity["scale"]
	}
	return cloudAgentApprovalPreviewItem{Operation: operation.Type, NodeID: operation.ID, NodeTitle: stringValue(entity["name"]), Summary: fmt.Sprintf("编辑对象 %s 的 %s 关键帧，保留其他通道、模型和戏段", operation.ID, channel)}, nil
}
