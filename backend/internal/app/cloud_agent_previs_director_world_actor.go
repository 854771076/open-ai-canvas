package app

import (
	"fmt"
	"math"
)

var directorWorldActorBones = []string{"hips", "spine", "chest", "neck", "head", "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand", "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand", "leftUpperLeg", "leftLowerLeg", "leftFoot", "rightUpperLeg", "rightLowerLeg", "rightFoot"}

func directorWorldActorProfile(archetype string) map[string]any {
	profile := map[string]any{"height": 1.0, "headRatio": 1.0, "shoulderWidth": 1.0, "torsoRatio": 1.0, "accessory": "none"}
	switch archetype {
	case "child":
		profile["height"], profile["headRatio"], profile["shoulderWidth"], profile["torsoRatio"] = .72, 1.28, .78, .82
	case "elderly":
		profile["height"], profile["headRatio"], profile["shoulderWidth"], profile["accessory"] = .92, 1.04, .9, "cane"
	case "man":
		profile["height"], profile["headRatio"], profile["shoulderWidth"] = 1.04, .94, 1.16
	case "woman":
		profile["shoulderWidth"], profile["torsoRatio"] = .86, 1.02
	case "monster":
		profile["height"], profile["headRatio"], profile["shoulderWidth"], profile["torsoRatio"], profile["accessory"] = 1.12, 1.18, 1.34, 1.08, "horns"
	}
	return profile
}

// 仅暴露体型和姿势；骨骼由独立的有界白名单读取，不复制模型或来源正文。
func cloudAgentDirectorWorldActorSummary(entity map[string]any) (map[string]any, error) {
	actor := previsMapSafe(entity["worldActor"])
	if entity["kind"] != "actor" || entity["asset"] != "world:actor" || entity["external"] != nil || len(actor) == 0 {
		return nil, BadAuthRequest("世界人偶类型或骨架配置无效")
	}
	for key := range actor {
		if key != "archetype" && key != "profile" && key != "pose" && key != "motions" && key != "skeletalAnimation" && key != "lift" && key != "travels" {
			return nil, BadAuthRequest("世界人偶配置包含未知字段")
		}
	}
	archetype, pose := stringValue(actor["archetype"]), stringValue(actor["pose"])
	if err := cloudAgentPrevisValidateEnum(archetype, "archetype", "adult", "child", "elderly", "man", "woman", "monster"); err != nil {
		return nil, err
	}
	if err := cloudAgentPrevisValidatePose(pose); err != nil {
		return nil, err
	}
	source := previsMapSafe(actor["profile"])
	profile := map[string]any{}
	for key := range source {
		if key != "height" && key != "headRatio" && key != "shoulderWidth" && key != "torsoRatio" && key != "accessory" {
			return nil, BadAuthRequest("世界人偶体型包含未知字段")
		}
	}
	limits := map[string][2]float64{"height": {.4, 1.6}, "headRatio": {.6, 1.8}, "shoulderWidth": {.5, 1.8}, "torsoRatio": {.6, 1.5}}
	for key, bounds := range limits {
		value := numberValue(source[key], math.NaN())
		if err := cloudAgentPrevisFiniteInRange(value, key, bounds[0], bounds[1]); err != nil {
			return nil, err
		}
		profile[key] = value
	}
	accessory := stringValue(source["accessory"])
	if err := cloudAgentPrevisValidateEnum(accessory, "accessory", "none", "cane", "horns", "crown"); err != nil {
		return nil, err
	}
	profile["accessory"] = accessory
	tracks := creationMaps(previsMapSafe(actor["skeletalAnimation"])["tracks"])
	if len(tracks) != len(directorWorldActorBones) {
		return nil, BadAuthRequest("世界人偶需要19个规范骨骼")
	}
	ids := map[string]bool{}
	for _, bone := range directorWorldActorBones {
		ids[bone] = true
	}
	for _, track := range tracks {
		id := stringValue(track["id"])
		if !ids[id] || track["name"] != id || track["delta"] != nil {
			return nil, BadAuthRequest("世界人偶规范骨骼不能改写源名称或文件增量")
		}
		delete(ids, id)
	}
	if _, err := cloudAgentDirectorSkeletalSummary(actor["skeletalAnimation"]); err != nil {
		return nil, err
	}
	motions, err := cloudAgentDirectorWorldMotions(actor["motions"])
	if err != nil {
		return nil, err
	}
	result := map[string]any{"archetype": archetype, "profile": profile, "pose": pose, "boneCount": len(tracks), "motions": motions}
	if travels, present := actor["travels"]; present {
		items, err := cloudAgentDirectorWorldTravels(travels)
		if err != nil {
			return nil, err
		}
		result["travels"] = items
	}
	if value, present := actor["lift"]; present {
		if value == nil {
			return nil, BadAuthRequest("离地通道不能为null")
		}
		lift, err := cloudAgentDirectorLiftTrack(actor["lift"])
		if err != nil {
			return nil, err
		}
		keys := creationMaps(lift["keys"])
		count := len(keys)
		if count > 128 {
			keys = keys[:128]
		}
		result["lift"] = map[string]any{"value": lift["value"], "keys": keys, "keyCount": count, "truncated": count > 128}
	}
	return result, nil
}

// 原动作有独立的层叠顺序和幅度，读取白名单不泄露未知来源字段。
func cloudAgentDirectorWorldMotions(value any) ([]any, error) {
	if value == nil {
		return []any{}, nil
	}
	motions, valid := cloudAgentSkeletalList(value)
	if !valid || len(motions) > 32 {
		return nil, BadAuthRequest("世界人偶最多32个动作片段")
	}
	result := []any{}
	ids := map[string]bool{}
	for _, item := range motions {
		for key := range item {
			if key != "id" && key != "motion" && key != "start" && key != "duration" && key != "intensity" {
				return nil, BadAuthRequest("世界人偶动作包含未知字段")
			}
		}
		id := stringValue(item["id"])
		if err := validateCloudAgentID(id, "动作id", 120); err != nil {
			return nil, err
		}
		if ids[id] {
			return nil, BadAuthRequest("世界人偶动作身份重复")
		}
		ids[id] = true
		if err := cloudAgentPrevisValidateEnum(stringValue(item["motion"]), "motion", cloudAgentPrevisMotionIDs...); err != nil {
			return nil, err
		}
		start, length := numberValue(item["start"], math.NaN()), numberValue(item["duration"], math.NaN())
		if err := cloudAgentPrevisFiniteInRange(start, "动作开始", 0, 3600); err != nil {
			return nil, err
		}
		if err := cloudAgentPrevisFiniteInRange(length, "动作时长", 0, 3600); err != nil {
			return nil, err
		}
		if length == 0 {
			return nil, BadAuthRequest("动作时长必须大于零")
		}
		output := map[string]any{"id": id, "motion": item["motion"], "start": start, "duration": length}
		if intensity, exists := item["intensity"]; exists {
			if err := cloudAgentPrevisFiniteInRange(numberValue(intensity, math.NaN()), "动作幅度", 0, 2); err != nil {
				return nil, err
			}
			output["intensity"] = intensity
		}
		result = append(result, output)
	}
	return result, nil
}

func cloudAgentDirectorWorldMotionPatch(state map[string]any, operation cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), operation.ID)
	if entity == nil || boolValue(entity["locked"], false) {
		return empty, BadAuthRequest("世界人偶不存在或已锁定")
	}
	if _, err := cloudAgentDirectorWorldActorSummary(entity); err != nil {
		return empty, err
	}
	actor := previsMapSafe(entity["worldActor"])
	// 复用原始工具校验和动作目录，候选成功后再写原生主数据。
	candidate := map[string]any{"id": entity["id"], "kind": "actor", "motions": actor["motions"]}
	if operation.Type == "actor_motion_add" {
		id, err := cloudAgentPrevisDirectorNewClipID(operation.KeyframeID, operation.ID, creationMaps(actor["motions"]))
		if err != nil {
			return empty, err
		}
		operation.KeyframeID = &id
	}
	duration := numberValue(state["duration"], 0)
	if err := cloudAgentPrevisApplyActorMotion(candidate, operation, duration); err != nil {
		return empty, err
	}
	motions, err := cloudAgentDirectorWorldMotions(candidate["motions"])
	if err != nil {
		return empty, err
	}
	if operation.Type == "actor_motion_add" {
		last := previsMapSafe(motions[len(motions)-1])
		if numberValue(last["start"], 0)+numberValue(last["duration"], 0) > duration+1e-8 {
			return empty, BadAuthRequest("动作超出当前戏段，请先延长戏段")
		}
	}
	actor["motions"] = motions
	return cloudAgentApprovalPreviewItem{Operation: operation.Type, NodeID: operation.ID, NodeTitle: stringValue(entity["name"]), Summary: "编辑原始人偶动作，保留层叠顺序与规范骨骼"}, nil
}

func cloudAgentDirectorWorldActorPatch(scene, state map[string]any, operation cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), operation.ID)
	if entity == nil || boolValue(entity["locked"], false) {
		return empty, cloudAgentFieldError("id", "native_entity_unavailable", "世界人偶不存在或已锁定")
	}
	summary, err := cloudAgentDirectorWorldActorSummary(entity)
	if err != nil {
		return empty, err
	}
	source := previsMapSafe(entity["worldActor"])
	next := map[string]any{}
	for key, value := range source {
		next[key] = value
	}
	profile := previsMapSafe(summary["profile"])
	if operation.Archetype != "" {
		if err := cloudAgentPrevisValidateEnum(operation.Archetype, "archetype", "adult", "child", "elderly", "man", "woman", "monster"); err != nil {
			return empty, err
		}
		next["archetype"] = operation.Archetype
		profile = directorWorldActorProfile(operation.Archetype)
	}
	if operation.Pose != "" {
		if err := cloudAgentPrevisValidatePose(operation.Pose); err != nil {
			return empty, err
		}
		next["pose"] = operation.Pose
	}
	for key, value := range operation.Params {
		if key != "height" && key != "headRatio" && key != "shoulderWidth" && key != "torsoRatio" && key != "accessory" {
			return empty, cloudAgentFieldError("params", "native_field_unsupported", "世界人偶仅接受身高、头部、肩宽、躯干和配件参数")
		}
		profile[key] = value
	}
	next["profile"] = profile
	candidate := map[string]any{"kind": "actor", "asset": "world:actor", "worldActor": next}
	validated, err := cloudAgentDirectorWorldActorSummary(candidate)
	if err != nil {
		return empty, err
	}
	profile = previsMapSafe(validated["profile"])
	next["profile"] = profile
	height := 1.83 * numberValue(profile["height"], 1)
	if profile["accessory"] == "horns" {
		height *= 1.06
	}
	entity["worldActor"], entity["height"] = next, height
	// 画布对象只是当前戏段的读取投影，来源中不再留第二份原始体型与骨骼。
	if object := cloudAgentPrevisFindByID(creationMaps(scene["objects"]), operation.ID); object != nil {
		object["archetype"], object["actorProfile"], object["pose"] = validated["archetype"], validated["profile"], validated["pose"]
	}
	return cloudAgentApprovalPreviewItem{Operation: operation.Type, NodeID: operation.ID, NodeTitle: stringValue(entity["name"]), Summary: fmt.Sprintf("更新世界人偶体型 %s、姿势 %s，站立身高 %.3f 米", stringValue(next["archetype"]), stringValue(next["pose"]), height)}, nil
}
