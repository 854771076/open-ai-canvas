package app

import (
	"encoding/json"
	"math"
	"sort"
	"unicode/utf8"
)

func cloudAgentSkeletalQuaternion(value any) ([]any, error) {
	values := creationAnyList(value)
	if typed, ok := value.([]float64); ok {
		values = make([]any, len(typed))
		for i, v := range typed {
			values[i] = v
		}
	}
	if len(values) != 4 {
		return nil, BadAuthRequest("骨骼旋转需要四元数")
	}
	length := 0.0
	result := make([]any, 4)
	for i, v := range values {
		number, ok := v.(float64)
		if !ok || !cloudAgentPrevisFinite(number) {
			return nil, BadAuthRequest("骨骼四元数无效")
		}
		length += number * number
		result[i] = number
	}
	if math.Abs(math.Sqrt(length)-1) >= 1e-4 {
		return nil, BadAuthRequest("骨骼旋转需要单位四元数")
	}
	return result, nil
}

func cloudAgentSkeletalList(value any) ([]map[string]any, bool) {
	switch items := value.(type) {
	case []map[string]any:
		return items, true
	case []any:
		maps := creationMaps(items)
		return maps, len(maps) == len(items)
	default:
		return nil, false
	}
}

// 骨骼摘要有界且仅返回编辑字段，源模型、密钥与未知正文不进入上下文。
func cloudAgentDirectorSkeletalSummary(value any) (map[string]any, error) {
	animation := previsMapSafe(value)
	tracks, valid := cloudAgentSkeletalList(animation["tracks"])
	if !valid || len(tracks) < 1 || len(tracks) > 128 {
		return nil, BadAuthRequest("骨骼轨道需1至128个绑定")
	}
	result := []any{}
	ids, names := map[string]bool{}, map[string]bool{}
	total, returned := 0, 0
	for _, track := range tracks {
		id, name := stringValue(track["id"]), stringValue(track["name"])
		if id == "" || name == "" || utf8.RuneCountInString(id) > 200 || utf8.RuneCountInString(name) > 200 || ids[id] || names[name] {
			return nil, BadAuthRequest("骨骼身份或名称无效或重复")
		}
		ids[id], names[name] = true, true
		output := map[string]any{"id": id, "name": name}
		for _, field := range []string{"delta", "override"} {
			if q, exists := track[field]; exists {
				rotation, err := cloudAgentSkeletalQuaternion(q)
				if err != nil {
					return nil, err
				}
				output[field] = rotation
			}
		}
		keys, valid := cloudAgentSkeletalList(track["keys"])
		if !valid || len(keys) > 4096 {
			return nil, BadAuthRequest("骨骼通道最多4096帧")
		}
		keyIDs := map[string]bool{}
		previous := -1.0
		selected := []any{}
		for _, key := range keys {
			keyID := stringValue(key["id"])
			time := numberValue(key["time"], math.NaN())
			if keyID == "" || utf8.RuneCountInString(keyID) > 200 || keyIDs[keyID] || !cloudAgentPrevisFinite(time) || time < 0 || time <= previous {
				return nil, BadAuthRequest("骨骼帧身份或时间无效")
			}
			rotation, err := cloudAgentSkeletalQuaternion(key["rotation"])
			if err != nil {
				return nil, err
			}
			item := map[string]any{"id": keyID, "time": time, "rotation": rotation}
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
			if returned < 4096 {
				selected = append(selected, item)
				returned++
			}
			keyIDs[keyID] = true
			previous = time
		}
		total += len(keys)
		output["keys"], output["keyCount"], output["truncated"] = selected, len(keys), len(selected) < len(keys)
		result = append(result, output)
	}
	if total > 32768 {
		return nil, BadAuthRequest("骨骼关键帧总数不能超过32768")
	}
	return map[string]any{"tracks": result, "keyCount": total, "truncated": returned < total}, nil
}

// 只复制骨骼正文并在成功后替换，避免失败污染引用或复制大型模型文件。
func cloudAgentDirectorSkeletalPatch(state map[string]any, operation cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), operation.ID)
	if entity == nil || boolValue(entity["locked"], false) || entity["camera"] != nil || entity["light"] != nil {
		return empty, cloudAgentFieldError("id", "native_entity_unavailable", "模型不存在或已锁定")
	}
	external := cloudAgentDirectorSkeletalOwner(entity)
	source := external["skeletalAnimation"]
	if source == nil {
		return empty, cloudAgentFieldError("bone", "native_bone_unavailable", "此模型没有已绑定的文件骨骼轨道")
	}
	if entity["worldActor"] != nil {
		if _, err := cloudAgentDirectorWorldActorSummary(entity); err != nil {
			return empty, err
		}
	}
	if _, err := cloudAgentDirectorSkeletalSummary(source); err != nil {
		return empty, err
	}
	raw, err := json.Marshal(source)
	if err != nil {
		return empty, err
	}
	var animation map[string]any
	if err = json.Unmarshal(raw, &animation); err != nil {
		return empty, err
	}
	track := cloudAgentPrevisFindByID(creationMaps(animation["tracks"]), operation.Bone)
	if track == nil {
		return empty, cloudAgentFieldError("bone", "native_bone_unavailable", "请使用读取到的骨骼轨道id")
	}
	keys := creationMaps(track["keys"])
	switch operation.Type {
	case "director_bone_override_remove":
		delete(track, "override")
	case "director_bone_override":
		if len(keys) > 0 {
			return empty, cloudAgentFieldError("bone", "native_field_animated", "此骨骼有关键帧，请编辑或先冻结轨道")
		}
		if operation.Rotation == nil {
			return empty, BadAuthRequest("静态骨骼覆盖需要rotation")
		}
		q, err := cloudAgentDirectorSkeletalInputRotation(operation.Rotation)
		if err != nil {
			return empty, err
		}
		track["override"] = q
	case "director_bone_keyframe_remove":
		id := ""
		if operation.KeyframeID != nil {
			id = *operation.KeyframeID
		}
		next, removed := cloudAgentDirectorRemoveFrame(keys, id)
		if !removed {
			return empty, BadAuthRequest("骨骼关键帧不存在")
		}
		track["keys"] = next
	case "director_bone_keyframe_upsert":
		if operation.Time == nil || operation.Rotation == nil {
			return empty, BadAuthRequest("骨骼关键帧需要time及局部rotation")
		}
		if err := cloudAgentPrevisFiniteInRange(*operation.Time, "time", 0, numberValue(state["duration"], 0)); err != nil {
			return empty, err
		}
		easing := operation.Easing
		switch easing {
		case "step":
			easing = "hold"
		case "ease_in":
			easing = "ease-in"
		case "ease_out":
			easing = "ease-out"
		}
		if easing != "" {
			if _, err := cloudAgentDirectorEase(.5, easing); err != nil {
				return empty, err
			}
		}
		id := ""
		if operation.KeyframeID != nil {
			id = *operation.KeyframeID
		}
		key := cloudAgentDirectorFindFrame(keys, id, *operation.Time)
		if id == "" {
			if key != nil {
				id = stringValue(key["id"])
			} else {
				id = cloudAgentDirectorUnusedFrameID(operation.ID+"-"+operation.Bone, keys)
			}
		}
		if err := validateCloudAgentID(id, "骨骼关键帧ID", 200); err != nil {
			return empty, err
		}
		for _, other := range keys {
			if stringValue(other["id"]) != id && math.Abs(numberValue(other["time"], -1)-*operation.Time) < 1e-7 {
				return empty, cloudAgentFieldError("time", "native_keyframe_collision", "该骨骼此时已有另一关键帧")
			}
		}
		if key == nil {
			if len(keys) >= 4096 {
				return empty, BadAuthRequest("骨骼帧超过4096帧")
			}
			key = map[string]any{"id": id}
			keys = append(keys, key)
		}
		q, err := cloudAgentDirectorSkeletalInputRotation(operation.Rotation)
		if err != nil {
			return empty, err
		}
		key["time"], key["rotation"] = *operation.Time, q
		if easing != "" {
			key["easing"] = easing
		}
		sort.SliceStable(keys, func(i, j int) bool { return numberValue(keys[i]["time"], 0) < numberValue(keys[j]["time"], 0) })
		track["keys"] = keys
	default:
		return empty, BadAuthRequest("未知骨骼操作")
	}
	if _, err := cloudAgentDirectorSkeletalSummary(animation); err != nil {
		return empty, err
	}
	external["skeletalAnimation"] = animation
	return cloudAgentApprovalPreviewItem{Operation: operation.Type, NodeID: operation.ID, NodeTitle: stringValue(entity["name"]), Summary: "编辑文件骨骼「" + operation.Bone + "」"}, nil
}

func cloudAgentDirectorSkeletalOwner(entity map[string]any) map[string]any {
	if entity["worldActor"] != nil {
		return previsMapSafe(entity["worldActor"])
	}
	return previsMapSafe(entity["external"])
}

func cloudAgentDirectorSkeletalInputRotation(value *[]float64) ([]any, error) {
	if value == nil || len(*value) != 3 {
		return nil, BadAuthRequest("骨骼rotation需要XYZ弧度")
	}
	for _, angle := range *value {
		if !cloudAgentPrevisFinite(angle) {
			return nil, BadAuthRequest("骨骼角度必须有限")
		}
	}
	q := cloudAgentDirectorQuaternion(*value)
	return []any{q[0], q[1], q[2], q[3]}, nil
}
