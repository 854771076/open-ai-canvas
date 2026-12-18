package app

import (
	"fmt"
	"maps"
	"math"
	"sort"
	"strings"
)

var cloudAgentDirectorActionIDs = []string{"idle", "walk", "run", "sit", "standup", "crouch", "crawl", "jump", "lie", "fall", "wave", "point", "turn", "guard", "punch", "kick", "roundhouse", "flying-kick", "dodge", "throw", "push", "stumble", "roll"}

var cloudAgentDirectorMotionAliases = map[string]string{
	"idle": "idle", "walk": "walk", "run": "run", "wave": "wave", "point": "point", "punch": "punch", "jump": "jump", "fall": "fall", "sit_idle": "sit", "fight_idle": "guard",
}

func cloudAgentPrevisDirectorClipPatch(state map[string]any, operation cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	if err := validateCloudAgentID(operation.ID, "原生片段所属对象 ID", 80); err != nil {
		return empty, err
	}
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), operation.ID)
	if entity == nil || boolValue(entity["locked"], false) {
		return empty, cloudAgentFieldError("id", "native_entity_unavailable", "对象不存在或已锁定，不能修改动作片段")
	}
	clips := creationMaps(entity["clips"])
	mode := strings.TrimPrefix(operation.Type, "director_clip_")
	if strings.HasPrefix(operation.Type, "actor_motion_") {
		if entity["kind"] != "actor" {
			return empty, cloudAgentFieldError("id", "native_entity_type", "actor_motion 操作仅适用于人物")
		}
		mode = strings.TrimPrefix(operation.Type, "actor_motion_")
	}
	var clip map[string]any
	summary := ""
	if mode != "add" {
		if operation.KeyframeID == nil || *operation.KeyframeID == "" {
			return empty, cloudAgentFieldError("keyframeId", "required", "先读取 directorTimeline，使用其中的动作片段 ID")
		}
		clip = cloudAgentPrevisFindByID(clips, *operation.KeyframeID)
		if clip == nil {
			return empty, cloudAgentFieldError("keyframeId", "native_clip_missing", "该对象的动作片段已不存在，请重新读取")
		}
	}
	if mode == "remove" {
		next := make([]map[string]any, 0, len(clips)-1)
		for _, item := range clips {
			if item != nil && stringValue(item["id"]) != stringValue(clip["id"]) {
				next = append(next, item)
			}
		}
		entity["clips"] = next
		return cloudAgentApprovalPreviewItem{Operation: operation.Type, NodeID: operation.ID, NodeTitle: stringValue(entity["name"]), Summary: "删除原生动作片段 " + stringValue(clip["id"]) + "，保留人物与其他轨道"}, nil
	}
	fps := numberValue(state["fps"], 24)
	frame := 1 / fps
	if mode == "split" {
		if operation.Time == nil {
			return empty, cloudAgentFieldError("time", "required", "分割动作需要指定播放头 time")
		}
		at := math.Round(*operation.Time*fps) / fps
		start, end := numberValue(clip["start"], 0), numberValue(clip["end"], 0)
		if !cloudAgentPrevisFinite(at) || at-start < frame-1e-8 || end-at < frame-1e-8 {
			return empty, cloudAgentFieldError("time", "native_clip_split_boundary", "分割点必须位于片段内部，两侧至少保留一帧")
		}
		if len(clips) >= cloudAgentPrevisMaxActorMotions {
			return empty, cloudAgentFieldError("operations", "item_count", "单个对象最多 32 个 Agent 动作片段")
		}
		id, err := cloudAgentPrevisDirectorNewClipID(operation.NewKeyframeID, operation.ID, clips)
		if err != nil {
			return empty, err
		}
		right := make(map[string]any, len(clip)+4)
		for key, value := range clip {
			right[key] = value
		}
		// 分割后的文件时钟可独立变速，同一批次内不能共享可写的等待配置。
		if native, ok := clip["native"].(map[string]any); ok {
			right["native"] = maps.Clone(native)
		}
		right["id"], right["start"] = id, at
		// 与 V3 sliceAction 同一采样合同：右片段继续原始采样，不能从动作第一帧重新开始。
		delta := at - start
		offset := numberValue(clip["offset"], 0)
		if previsMapSafe(clip["retarget"])["locomotion"] == nil {
			offset += delta * numberValue(clip["speed"], 1)
		}
		if !cloudAgentPrevisFinite(offset) || !cloudAgentPrevisFinite(numberValue(clip["progressOffset"], 0)+delta) {
			return empty, cloudAgentFieldError("time", "native_clip_source_range", "分割后的动画采样超出可表示范围，请缩短片段或降低倍率")
		}
		right["offset"] = offset
		right["progressOffset"] = numberValue(clip["progressOffset"], 0) + delta
		right["sourceDuration"] = numberValue(clip["sourceDuration"], end-start)
		right["turnAmount"] = numberValue(clip["turnAmount"], 1)
		clip["end"], clip["offset"] = at, numberValue(clip["offset"], 0)
		clip["progressOffset"], clip["sourceDuration"], clip["turnAmount"] = numberValue(clip["progressOffset"], 0), numberValue(clip["sourceDuration"], end-start), 0
		clips = append(clips, right)
		summary = fmt.Sprintf("分割《%s》的动作 %s：%.3fs，右片段 %s，保留采样进度", stringValue(entity["name"]), stringValue(clip["id"]), at, id)
	} else {
		if mode == "add" {
			if entity["kind"] != "actor" || entity["asset"] != "person" && entity["asset"] != "woman" {
				return empty, cloudAgentFieldError("id", "native_action_asset_unsupported", "新增程序动作目前适用于 person/woman；其他资产请查询导演台动作能力，已有原生动画可移动、变速或分割")
			}
			if len(clips) >= cloudAgentPrevisMaxActorMotions {
				return empty, cloudAgentFieldError("operations", "item_count", "单个对象最多 32 个 Agent 动作片段")
			}
			action := operation.Action
			if operation.Type == "actor_motion_add" {
				action = cloudAgentDirectorMotionAliases[operation.Motion]
				if operation.Intensity != nil && *operation.Intensity != 1 {
					return empty, cloudAgentFieldError("intensity", "native_field_unsupported", "V3 动作不使用旧强度参数，请省略或使用 1；播放倍率用 director_clip_add 的 speed")
				}
			}
			if err := cloudAgentPrevisValidateEnum(action, "V3 原生动作", cloudAgentDirectorActionIDs...); err != nil {
				return empty, cloudAgentFieldError("action", "native_action_unsupported", "该动作尚未映射，请读取 directorCapabilities.actions 与 motionAliases")
			}
			id, err := cloudAgentPrevisDirectorNewClipID(operation.KeyframeID, operation.ID, clips)
			if err != nil {
				return empty, err
			}
			clip = map[string]any{"id": id, "action": action, "start": 0.0, "end": numberValue(state["duration"], 5), "speed": 1.0}
		}
		start := numberValue(clip["start"], 0)
		length := numberValue(clip["end"], 0) - start
		if operation.Time != nil {
			start = *operation.Time
			if mode == "add" {
				length = numberValue(state["duration"], 5) - start
			}
		}
		if operation.Duration != nil {
			length = *operation.Duration
		}
		end := start + length
		if !cloudAgentPrevisFinite(start) || !cloudAgentPrevisFinite(end) || start < 0 || end <= start || length < frame-1e-8 || end > numberValue(state["duration"], 0)+1e-8 {
			return empty, cloudAgentFieldError("duration", "native_clip_range", "动作范围必须位于当前戏段时长内，且至少持续一帧")
		}
		for _, other := range clips {
			if stringValue(other["id"]) != stringValue(clip["id"]) && start < numberValue(other["end"], 0) && end > numberValue(other["start"], 0) {
				return empty, cloudAgentFieldError("time", "native_clip_overlap", "同一对象动作片段不能重叠；请先移动、裁剪或删除已有片段")
			}
		}
		if operation.Speed != nil {
			if err := cloudAgentPrevisFiniteInRange(*operation.Speed, "原生动作倍率", 0.1, 5); err != nil {
				return empty, err
			}
		}
		if operation.BlendIn != nil {
			if err := cloudAgentPrevisFiniteInRange(*operation.BlendIn, "动作混入时长", 0, 2); err != nil {
				return empty, err
			}
		}
		if operation.Name != nil {
			if err := cloudAgentPrevisValidateText(*operation.Name, "原生动作名称", 100, true); err != nil {
				return empty, err
			}
			clip["name"] = *operation.Name
		}
		if operation.Speed != nil && clip["action"] == "native" {
			// 等待使用播放秒，已播放片段的 offset 则继续保持源动画相位。
			native := previsMapSafe(clip["native"])
			if native["delay"] != nil {
				offset, delay := numberValue(clip["offset"], 0), numberValue(native["delay"], 0)
				phase := offset - delay
				if phase < 0 {
					next := offset - phase*(*operation.Speed/numberValue(clip["speed"], 1))
					if !cloudAgentPrevisFinite(next) || next < 0 {
						return empty, cloudAgentFieldError("speed", "native_clip_source_range", "原生动画等待时钟超出可表示范围")
					}
					native["delay"] = next
				}
			}
		}
		clip["start"], clip["end"] = start, end
		if operation.Speed != nil {
			clip["speed"] = *operation.Speed
		}
		if operation.BlendIn != nil {
			clip["blendIn"] = *operation.BlendIn
		}
		if mode == "add" {
			clips = append(clips, clip)
		}
		summary = fmt.Sprintf("编辑《%s》的动作 %s（%s）：%.3f–%.3fs，%.2f 倍速", stringValue(entity["name"]), stringValue(clip["id"]), stringValue(clip["action"]), start, end, numberValue(clip["speed"], 1))
	}
	sort.SliceStable(clips, func(i, j int) bool { return numberValue(clips[i]["start"], 0) < numberValue(clips[j]["start"], 0) })
	entity["clips"] = clips
	return cloudAgentApprovalPreviewItem{Operation: operation.Type, NodeID: operation.ID, NodeTitle: stringValue(entity["name"]), Summary: summary}, nil
}

func cloudAgentPrevisDirectorNewClipID(requested *string, entityID string, clips []map[string]any) (string, error) {
	// 同一快照的审批预览与实际写入必须产生相同 ID；不在只读计划阶段分配随机标识。
	id := ""
	if requested != nil {
		id = *requested
	} else {
		for index := 1; index <= len(clips)+1; index++ {
			candidate := fmt.Sprintf("%s-clip-%d", entityID, index)
			if cloudAgentPrevisFindByID(clips, candidate) == nil {
				id = candidate
				break
			}
		}
	}
	if err := validateCloudAgentID(id, "原生动作片段 ID", 120); err != nil {
		return "", err
	}
	if cloudAgentPrevisFindByID(clips, id) != nil {
		return "", cloudAgentFieldError("keyframeId", "native_clip_duplicate", "原生动作片段 ID 已存在")
	}
	return id, nil
}

// 只输出片段编辑需要的语义字段，不把模型文件包、外部地址或完整工程暴露给工具上下文。
func cloudAgentPrevisDirectorTimeline(scene map[string]any, filter map[string]bool) (map[string]any, error) {
	document, state, err := cloudAgentPrevisDirectorContext(scene)
	if err != nil {
		return nil, err
	}
	entities := make([]map[string]any, 0)
	for _, entity := range creationMaps(state["entities"]) {
		if len(filter) > 0 && !filter[stringValue(entity["id"])] {
			continue
		}
		clips := make([]map[string]any, 0)
		for _, source := range creationMaps(entity["clips"]) {
			clip := make(map[string]any)
			for _, key := range []string{"id", "name", "action", "start", "end", "speed", "blendIn", "offset", "progressOffset", "sourceDuration", "turnAmount"} {
				if value, exists := source[key]; exists {
					clip[key] = value
				}
			}
			if source["action"] == "native" {
				summary, err := cloudAgentDirectorNativeMotionSummary(source["native"])
				if err != nil {
					return nil, err
				}
				clip["native"] = summary
			}
			clips = append(clips, clip)
		}
		track := map[string]any{"id": entity["id"], "name": entity["name"], "kind": entity["kind"], "asset": entity["asset"], "locked": entity["locked"], "clips": clips}
		if entity["worldActor"] != nil {
			summary, err := cloudAgentDirectorWorldActorSummary(entity)
			if err != nil {
				return nil, err
			}
			track["worldActor"] = summary
		}
		if animation := cloudAgentDirectorSkeletalOwner(entity)["skeletalAnimation"]; animation != nil {
			summary, err := cloudAgentDirectorSkeletalSummary(animation)
			if err != nil {
				return nil, err
			}
			track["skeletalAnimation"] = summary
		}
		if entity["scaleAnimation"] != nil {
			summary, err := cloudAgentDirectorScaleSummary(entity["scaleAnimation"])
			if err != nil {
				return nil, err
			}
			track["scaleAnimation"] = summary
		}
		if entity["rotationAnimation"] != nil {
			summary, err := cloudAgentDirectorRotationSummary(entity["rotationAnimation"])
			if err != nil {
				return nil, err
			}
			track["rotationAnimation"] = summary
		}
		if camera := previsMapSafe(entity["camera"]); len(camera) > 0 {
			mode, aim := stringValue(camera["mode"]), stringValue(camera["aim"])
			if mode != "free" && mode != "follow" && mode != "pov" || aim != "target" && aim != "manual" {
				return nil, BadAuthRequest("原生机位控制模式无效")
			}
			track["cameraControls"] = map[string]any{"mode": mode, "aim": aim, "upRotationActive": camera["upRotation"] != nil && mode == "free" && aim == "target"}
		}
		if path := previsMapSafe(entity["path"]); len(path) > 0 {
			if entity["camera"] != nil {
				keyPath, err := cloudAgentDirectorPositionKeyPath(entity)
				if err != nil {
					return nil, err
				}
				track["path"] = keyPath
			} else {
				track["path"] = path
			}
		}
		if moves := previsMapSafe(entity["camera"])["worldMoves"]; moves != nil {
			track["worldMoves"] = moves
		}
		if up := previsMapSafe(entity["camera"])["upRotation"]; up != nil {
			summary, err := cloudAgentDirectorCameraUpSummary(up)
			if err != nil {
				return nil, err
			}
			track["upRotation"] = summary
		}
		entities = append(entities, track)
	}
	result := map[string]any{"shotId": document["activeSceneId"], "duration": state["duration"], "fps": state["fps"], "entities": entities}
	if state["blocking"] != nil {
		blocking := previsMapSafe(state["blocking"])
		if err := cloudAgentDirectorValidateBlocking(state, blocking); err != nil {
			return nil, err
		}
		result["blocking"] = map[string]any{"markers": creationMaps(blocking["markers"]), "paths": cloudAgentPrevisProjectSketchPaths(map[string]any{"paths": blocking["paths"]})}
	}
	if panorama := previsMapSafe(previsMapSafe(state["lighting"])["panorama"]); len(panorama) > 0 {
		// 全景摘要只返回正式身份和可解释设置，不透传任意来源字段或临时地址。
		summary := map[string]any{"canvasResourceId": stringValue(panorama["canvasResourceId"]), "name": truncateRunes(stringValue(panorama["name"]), 200), "rotationY": numberValue(panorama["rotationY"], 0), "intensity": numberValue(panorama["intensity"], 1), "useAsLighting": boolValue(panorama["useAsLighting"], false), "lightingIntensity": numberValue(panorama["lightingIntensity"], 0.2)}
		if node := stringValue(panorama["sourceNodeId"]); node != "" {
			summary["sourceNodeId"] = node
		}
		result["panorama"] = summary
	}
	return result, nil
}
