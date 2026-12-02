package app

import (
	"fmt"
	"math"
	"sort"
)

// A→B与姿态工具共用源时钟；只修改目标区间的路径点和重叠姿态，保留分割、变速及独立表演轨道。
func cloudAgentDirectorActorTravel(state map[string]any, op cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), op.ID)
	if entity == nil || boolValue(entity["locked"], false) || entity["handBinding"] != nil {
		return empty, cloudAgentFieldError("id", "native_entity_unavailable", "世界人偶不存在、已锁定或绑定手持关系")
	}
	if entity["worldActor"] == nil {
		return empty, cloudAgentFieldError("id", "native_actor_travel_type", "actor_travel仅适用于worldActor世界人偶；简化白模请使用原生路径与动作，文件演员尚待适配")
	}
	actor, err := cloudAgentDirectorWorldActorSummary(entity)
	if err != nil {
		return empty, err
	}
	orient := op.OrientToPath == nil || *op.OrientToPath
	if orient && (entity["rotationAnimation"] != nil || entity["face"] == "target") {
		return empty, cloudAgentFieldError("orientToPath", "native_rotation_conflict", "已有独立朝向或注视目标；明确orientToPath=false保留它，或先在导演台冻结朝向")
	}
	path, err := cloudAgentDirectorPositionKeyPath(entity)
	if err != nil {
		return empty, err
	}
	if path == nil {
		path = map[string]any{"smooth": false, "points": []any{}}
	}
	points := creationMaps(path["points"])
	start, duration := 0.0, 3.0
	if op.Time != nil {
		start = *op.Time
	}
	if op.Duration != nil {
		duration = *op.Duration
	}
	limit := numberValue(state["duration"], 0)
	if len(creationMaps(path["sections"])) > 0 {
		limit = numberValue(points[len(points)-1]["time"], 0)
	}
	if err := cloudAgentPrevisFiniteInRange(start, "time", 0, math.Min(3600, limit)); err != nil {
		return empty, err
	}
	if err := cloudAgentPrevisFiniteInRange(duration, "duration", .1, 60); err != nil {
		return empty, err
	}
	if start+duration > limit+1e-8 {
		return empty, BadAuthRequest("A→B超出位置路径的源时间范围；有分割或变速时time/duration仍为源秒")
	}
	if op.Height != nil {
		if err := cloudAgentPrevisFiniteInRange(*op.Height, "height", 0, 50); err != nil {
			return empty, err
		}
	}
	position, ok := cloudAgentPrevisNumberVec3(entity["position"])
	if !ok {
		return empty, BadAuthRequest("世界人偶基础位置无效")
	}
	if len(points) > 0 {
		// 隐式起点从共享源曲线采样，不能把源秒再次按播放片段映射。
		raw := map[string]any{"smooth": path["smooth"], "interpolation": path["interpolation"], "points": path["points"]}
		position, err = cloudAgentDirectorPathPosition(raw, start)
		if err != nil {
			return empty, err
		}
	}
	blocking := previsMapSafe(state["blocking"])
	if state["blocking"] != nil {
		if err := cloudAgentDirectorValidateBlocking(state, blocking); err != nil {
			return empty, err
		}
	}
	// 复用旧工具的标记解析、贴地坐标、八种方式及height上限；候选对象不引用可写原生轨道。
	temporary := map[string]any{"id": op.ID, "kind": "actor", "name": entity["name"], "transform": map[string]any{"position": cloudAgentPrevisVec3(position), "rotation": entity["rotation"], "scale": entity["scale"]}, "travels": actor["travels"]}
	sourceScene := map[string]any{"activeShotId": "source", "shots": []any{map[string]any{"id": "source", "duration": limit}}, "markers": blocking["markers"]}
	summary, err := cloudAgentPrevisApplyActorTravel(sourceScene, temporary, op)
	if err != nil {
		return empty, err
	}
	travels, err := cloudAgentDirectorWorldTravels(temporary["travels"])
	if err != nil {
		return empty, err
	}
	frames := creationMaps(temporary["keyframes"])
	base, ok := cloudAgentPrevisNumberVec3(entity["rotation"])
	if !ok {
		return empty, BadAuthRequest("世界人偶基础朝向无效")
	}
	hasHeadings := len(points) > 0 && points[0]["heading"] != nil
	writeHeadings := hasHeadings || orient && entity["face"] == "fixed"
	next := []map[string]any{}
	for _, point := range points {
		at := numberValue(point["time"], 0)
		if at < start-1e-8 || at > start+duration+1e-8 {
			if writeHeadings && !hasHeadings {
				point["heading"] = 0.0
			}
			next = append(next, point)
		}
	}
	for index, frame := range frames {
		transform := previsMapSafe(frame["transform"])
		// 旧工具为旧帧四舍五入到毫秒；原生路径支持精确源秒，不能让位置与姿态时钟错开。
		at := start
		if index == 1 {
			at += duration
		}
		point := map[string]any{"id": frame["id"], "time": at, "position": transform["position"]}
		if cloudAgentPrevisFindByID(next, stringValue(point["id"])) != nil {
			point["id"] = cloudAgentDirectorUnusedFrameID(op.ID, next)
		}
		if index == 0 {
			easing := stringValue(frame["easing"])
			if easing == "step" {
				easing = "hold"
			}
			point["segmentEasing"] = easing
		}
		if path["interpolation"] == "continuous" {
			point["stop"] = true
		}
		if writeHeadings {
			heading := 0.0
			if orient {
				rotation, _ := cloudAgentPrevisNumberVec3(transform["rotation"])
				heading = rotation[1] - base[1]
			} else if hasHeadings {
				value, err := cloudAgentDirectorSourceHeading(path, at)
				if err != nil {
					return empty, err
				}
				heading = *value
			}
			point["heading"] = heading
		}
		next = append(next, point)
	}
	if len(next) > 4096 {
		return empty, BadAuthRequest("位置轨道最多4096个源点，请先精简")
	}
	sort.Slice(next, func(i, j int) bool { return numberValue(next[i]["time"], 0) < numberValue(next[j]["time"], 0) })
	path["points"] = cloudAgentDirectorKeyList(next)
	if err := cloudAgentDirectorValidateKeyPath(path); err != nil {
		return empty, err
	}
	entity["path"] = path
	previsMapSafe(entity["worldActor"])["travels"] = travels
	return cloudAgentApprovalPreviewItem{Operation: op.Type, NodeID: op.ID, NodeTitle: stringValue(entity["name"]), Summary: fmt.Sprintf("%s；路径源 %.3f–%.3f秒，替换区间内位置点与重叠位移姿态，保留分割、变速及其他表演", summary, start, start+duration)}, nil
}
