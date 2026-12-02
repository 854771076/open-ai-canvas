package app

import "math"

// 离地高度是独立表演通道，不能改写世界位置Y或体型身高。
func cloudAgentDirectorLiftTrack(value any) (map[string]any, error) {
	if value == nil {
		return map[string]any{"value": 0.0, "keys": []map[string]any{}}, nil
	}
	track := previsMapSafe(value)
	for key := range track {
		if key != "value" && key != "keys" {
			return nil, BadAuthRequest("离地通道包含未知字段")
		}
	}
	height := numberValue(track["value"], math.NaN())
	if err := cloudAgentPrevisFiniteInRange(height, "lift", 0, 1000); err != nil {
		return nil, err
	}
	keys, valid := cloudAgentSkeletalList(track["keys"])
	if !valid || len(keys) > 4096 {
		return nil, BadAuthRequest("离地通道最多4096帧")
	}
	result := []map[string]any{}
	ids := map[string]bool{}
	previous := -1.0
	for _, key := range keys {
		for field := range key {
			if field != "id" && field != "time" && field != "value" && field != "easing" {
				return nil, BadAuthRequest("离地帧包含未知字段")
			}
		}
		id := stringValue(key["id"])
		at := numberValue(key["time"], math.NaN())
		height := numberValue(key["value"], math.NaN())
		if err := validateCloudAgentID(id, "keyframeId", 200); err != nil {
			return nil, err
		}
		if ids[id] || !cloudAgentPrevisFinite(at) || at < 0 || at <= previous {
			return nil, BadAuthRequest("离地帧身份重复或时间无效")
		}
		if err := cloudAgentPrevisFiniteInRange(height, "lift", 0, 1000); err != nil {
			return nil, err
		}
		item := map[string]any{"id": id, "time": at, "value": height}
		if ease := key["easing"]; ease != nil {
			if _, err := cloudAgentDirectorEase(.5, ease); err != nil {
				return nil, err
			}
			if _, ok := ease.(string); !ok {
				controls := previsMapSafe(ease)
				if len(controls) != 1 || controls["bezier"] == nil {
					return nil, BadAuthRequest("离地缓动配置无效")
				}
			}
			item["easing"] = ease
		}
		ids[id] = true
		previous = at
		result = append(result, item)
	}
	return map[string]any{"value": height, "keys": result}, nil
}

func cloudAgentDirectorLiftPatch(state map[string]any, op cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), op.ID)
	if entity == nil || boolValue(entity["locked"], false) {
		return empty, cloudAgentFieldError("id", "native_entity_unavailable", "世界人偶不存在或已锁定")
	}
	if _, err := cloudAgentDirectorWorldActorSummary(entity); err != nil {
		return empty, err
	}
	actor := previsMapSafe(entity["worldActor"])
	track, err := cloudAgentDirectorLiftTrack(actor["lift"])
	if err != nil {
		return empty, err
	}
	keys := creationMaps(track["keys"])
	id := ""
	if op.KeyframeID != nil {
		id = *op.KeyframeID
		if err = validateCloudAgentID(id, "keyframeId", 200); err != nil {
			return empty, err
		}
	}
	if op.Type == "actor_lift_keyframe_remove" {
		key := cloudAgentPrevisFindByID(keys, id)
		if key == nil {
			return empty, cloudAgentFieldError("keyframeId", "native_keyframe_unavailable", "离地关键帧不存在")
		}
		keys, _ = cloudAgentDirectorRemoveFrame(keys, id)
		if len(keys) == 0 {
			track["value"] = key["value"]
		}
	} else {
		if op.Time == nil || op.Lift == nil {
			return empty, BadAuthRequest("离地写帧需要time和lift（米）")
		}
		if err = cloudAgentPrevisFiniteInRange(*op.Time, "time", 0, numberValue(state["duration"], 0)); err != nil {
			return empty, err
		}
		if err = cloudAgentPrevisFiniteInRange(*op.Lift, "lift", 0, 1000); err != nil {
			return empty, err
		}
		if err = cloudAgentPrevisValidateEasing(op.Easing); err != nil {
			return empty, err
		}
		key := cloudAgentDirectorFindFrame(keys, id, *op.Time)
		if id == "" {
			if key != nil {
				id = stringValue(key["id"])
			} else {
				id = cloudAgentDirectorUnusedFrameID(op.ID, keys)
			}
		}
		keys, key, err = cloudAgentDirectorEditFrame(keys, key, id, *op.Time, "", nil)
		if err != nil {
			return empty, err
		}
		key["value"] = *op.Lift
		if op.Easing != "" {
			ease := op.Easing
			if ease == "step" {
				ease = "hold"
			}
			key["easing"] = ease
		}
	}
	track["keys"] = keys
	if _, err = cloudAgentDirectorLiftTrack(track); err != nil {
		return empty, err
	}
	// 完整校验通过后才替换离地通道，其余表演、轨道和来源不动。
	actor["lift"] = track
	return cloudAgentApprovalPreviewItem{Operation: op.Type, NodeID: op.ID, NodeTitle: stringValue(entity["name"]), Summary: "编辑世界人偶离地关键帧"}, nil
}
