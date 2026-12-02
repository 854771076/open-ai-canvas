package app

import (
	"encoding/json"
	"math"
	"strings"
)

func cloudAgentPrevisDirectorClearPath(scene, state map[string]any, operation cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	if err := validateCloudAgentID(operation.ID, "原生路径所属对象 ID", 80); err != nil {
		return empty, err
	}
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), operation.ID)
	if entity == nil || boolValue(entity["locked"], false) {
		return empty, cloudAgentFieldError("id", "native_entity_unavailable", "对象不存在或已锁定，不能清除位置路径")
	}
	if entity["handBinding"] != nil || entity["kind"] == "crowd" || entity["light"] != nil || entity["camera"] != nil && previsMapSafe(entity["camera"])["mode"] != "free" {
		return empty, cloudAgentFieldError("id", "native_path_binding", "此对象的绑定或运动类型尚未适配，请在导演台清除路径")
	}
	if operation.Time == nil {
		return empty, cloudAgentFieldError("time", "required", "清除原生路径必须明确指定冻结位置的播放头 time")
	}
	if err := cloudAgentPrevisFiniteInRange(*operation.Time, "time", 0, numberValue(state["duration"], 0)); err != nil {
		return empty, err
	}
	path := previsMapSafe(entity["path"])
	if len(path) == 0 {
		return empty, cloudAgentFieldError("id", "native_path_missing", "此对象已没有位置路径，请重新读取")
	}
	position, err := cloudAgentDirectorPathPosition(path, *operation.Time)
	if err != nil {
		return empty, err
	}
	for _, value := range position {
		if math.IsNaN(value) || math.IsInf(value, 0) {
			return empty, cloudAgentFieldError("id", "invalid_native_path", "路径求值超出可表示范围，请在导演台修复")
		}
	}
	collection := "objects"
	if entity["camera"] != nil {
		collection = "cameras"
	}
	projected := cloudAgentPrevisFindByID(creationMaps(scene[collection]), operation.ID)
	if projected == nil || len(previsMapSafe(projected["transform"])) == 0 {
		return empty, cloudAgentFieldError("id", "invalid_native_document", "对象投影无效，请在导演台重新保存")
	}
	// heading 与位置共享源时钟；移除路径前将它合入基座，保留独立表演和旋转轨道。
	if entity["kind"] == "actor" {
		heading, err := cloudAgentDirectorSourceHeading(path, cloudAgentDirectorPathSourceTime(path, *operation.Time))
		if err != nil {
			return empty, err
		}
		if heading != nil {
			rotation, ok := cloudAgentPrevisNumberVec3(entity["rotation"])
			if !ok || !cloudAgentPrevisFinite(rotation[1]+*heading) {
				return empty, cloudAgentFieldError("id", "invalid_native_document", "对象基础朝向无效，请在导演台修复后重试")
			}
			rotation[1] += *heading
			entity["rotation"] = cloudAgentPrevisVec3(rotation)
			entity["face"] = "fixed"
			previsMapSafe(projected["transform"])["rotation"] = cloudAgentPrevisVec3(rotation)
		}
	}
	entity["position"], entity["path"] = cloudAgentPrevisVec3(position), nil
	previsMapSafe(projected["transform"])["position"] = cloudAgentPrevisVec3(position)
	return cloudAgentApprovalPreviewItem{Operation: operation.Type, NodeID: operation.ID, NodeTitle: stringValue(entity["name"]), Summary: "按指定播放头冻结原生位置并清除路径，保留动作与其他轨道"}, nil
}

// 路径节奏沿用公开工具合同，但只写 V3 权威轨道，不保留另一份会与人工编辑冲突的旧关键帧。
func cloudAgentPrevisDirectorSetPath(state map[string]any, operation cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	if err := validateCloudAgentID(operation.ID, "原生路径所属对象 ID", 80); err != nil {
		return empty, err
	}
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), operation.ID)
	if entity == nil || boolValue(entity["locked"], false) {
		return empty, cloudAgentFieldError("id", "native_entity_unavailable", "对象不存在或已锁定，不能修改位置路径")
	}
	if entity["handBinding"] != nil || entity["kind"] == "crowd" || entity["light"] != nil {
		return empty, cloudAgentFieldError("id", "native_path_binding", "手持道具、群演和灯光的路径请在导演台编辑")
	}
	if camera := previsMapSafe(entity["camera"]); entity["camera"] != nil && camera["mode"] != "free" {
		return empty, cloudAgentFieldError("id", "native_camera_animated", "跟随或环绕机位请先在导演台切换为自由机位，再设置独立位置路径")
	}
	actor := entity["kind"] == "actor"
	if entity["worldActor"] != nil && entity["rotationAnimation"] != nil && (operation.OrientToPath == nil || *operation.OrientToPath) {
		return empty, cloudAgentFieldError("orientToPath", "native_rotation_conflict", "世界人偶已有独立朝向轨道；设置 orientToPath=false 保留朝向，或先在导演台冻结旋转后再沿路径转向")
	}
	rotation, validRotation := cloudAgentPrevisNumberVec3(entity["rotation"])
	if !validRotation || !cloudAgentPrevisFinite(rotation[0]) || !cloudAgentPrevisFinite(rotation[1]) || !cloudAgentPrevisFinite(rotation[2]) {
		return empty, cloudAgentFieldError("id", "invalid_native_document", "对象基础旋转无效，请在导演台修复后重试")
	}
	if !actor && operation.OrientToPath != nil && *operation.OrientToPath {
		return empty, cloudAgentFieldError("orientToPath", "native_field_unsupported", "路径自动朝向目前适用于人物，道具和机位保留原有朝向")
	}
	if operation.PathID != nil {
		blocking := previsMapSafe(state["blocking"])
		if state["blocking"] != nil {
			if err := cloudAgentDirectorValidateBlocking(state, blocking); err != nil {
				return empty, err
			}
		}
		wanted := strings.TrimSpace(*operation.PathID)
		if cloudAgentPrevisFindByID(creationMaps(state["entities"]), wanted) != nil {
			operation.PathID = &wanted
			return cloudAgentPrevisDirectorCopyPath(state, entity, operation, rotation)
		}
		var reference map[string]any
		for _, candidate := range creationMaps(blocking["paths"]) {
			if stringValue(candidate["id"]) == strings.TrimSpace(*operation.PathID) || strings.EqualFold(stringValue(candidate["label"]), strings.TrimSpace(*operation.PathID)) {
				reference = candidate
				break
			}
		}
		if reference == nil {
			return cloudAgentPrevisDirectorCopyPath(state, entity, operation, rotation)
		}
		if len(operation.PathPoints) > 0 {
			return empty, BadAuthRequest("pathPoints 与 pathId 只能给一个")
		}
		if err := cloudAgentDirectorValidateBlocking(state, blocking); err != nil {
			return empty, err
		}
		operation.PathID = nil
		for _, raw := range creationAnyList(reference["points"]) {
			point, _ := cloudAgentPrevisNumberVec3(raw)
			operation.PathPoints = append(operation.PathPoints, point)
		}
	}
	// 在临时对象上完成全部校验和采样；失败不能留下半条路径或改变人物朝向。
	temporary := map[string]any{"id": operation.ID, "name": entity["name"], "transform": map[string]any{
		"position": entity["position"], "rotation": entity["rotation"], "scale": entity["scale"],
	}}
	summary, err := cloudAgentPrevisSetMotionPath(nil, temporary, operation, numberValue(state["duration"], 5), actor)
	if err != nil {
		return empty, err
	}
	frames := creationMaps(temporary["keyframes"])
	if len(frames) < 2 {
		return empty, cloudAgentFieldError("startDelay", "native_path_empty", "剩余戏段时间不足以形成位置路径，请提前开始或延长戏段")
	}
	orient := actor
	if operation.OrientToPath != nil {
		orient = *operation.OrientToPath
	}
	points := make([]any, 0, len(frames))
	for _, frame := range frames {
		transform := previsMapSafe(frame["transform"])
		position, _ := cloudAgentPrevisNumberVec3(transform["position"])
		if actor {
			position[1] += numberValue(frame["lift"], 0)
		}
		point := map[string]any{"time": frame["time"], "position": cloudAgentPrevisVec3(position), "easing": "linear"}
		if orient {
			heading, _ := cloudAgentPrevisNumberVec3(transform["rotation"])
			point["heading"] = heading[1] - rotation[1]
		}
		points = append(points, point)
	}
	entity["path"] = map[string]any{"smooth": false, "points": points}
	if actor && (orient || entity["face"] != "target") {
		entity["face"] = "fixed"
	}
	return cloudAgentApprovalPreviewItem{Operation: operation.Type, NodeID: operation.ID, NodeTitle: stringValue(entity["name"]), Summary: summary + "；写入原生位置轨道，保留动作片段"}, nil
}

func cloudAgentPrevisDirectorCopyPath(state, entity map[string]any, operation cloudAgentPrevisPatchOperation, rotation []float64) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	if len(operation.PathPoints) > 0 || operation.PathSpeed != "" || operation.Easing != "" {
		return empty, cloudAgentFieldError("pathId", "native_path_copy_fields", "复制原生路径时保留原曲线与节奏；可用 duration/startDelay 重定时，或改用 pathPoints 设置步速与缓动")
	}
	source := cloudAgentPrevisFindByID(creationMaps(state["entities"]), *operation.PathID)
	if source == nil || len(previsMapSafe(source["path"])) == 0 {
		return empty, cloudAgentFieldError("pathId", "native_path_missing", "pathId 必须是当前戏段内带原生路径的实体 ID，请先读取 directorTimeline")
	}
	raw, err := json.Marshal(source["path"])
	if err != nil {
		return empty, err
	}
	var path map[string]any
	if err := json.Unmarshal(raw, &path); err != nil {
		return empty, err
	}
	if _, err := cloudAgentDirectorPathPosition(path, 0); err != nil {
		return empty, err
	}
	points := creationMaps(path["points"])
	first, last := numberValue(points[0]["time"], 0), numberValue(points[len(points)-1]["time"], 0)
	sections := creationMaps(path["sections"])
	if len(sections) > 0 {
		first, last = math.Inf(1), math.Inf(-1)
		for _, section := range sections {
			first = math.Min(first, numberValue(section["start"], 0))
			last = math.Max(last, numberValue(section["end"], 0))
		}
	}
	start, duration := first, last-first
	if operation.StartDelay != nil {
		start = *operation.StartDelay
	}
	if operation.Duration != nil {
		if err := cloudAgentPrevisFiniteInRange(*operation.Duration, "duration", 0.1, 60); err != nil {
			return empty, err
		}
		duration = *operation.Duration
	}
	limit := numberValue(state["duration"], 0)
	if err := cloudAgentPrevisFiniteInRange(start, "startDelay", 0, limit); err != nil {
		return empty, err
	}
	stationary := len(points) == 1 && len(sections) == 0 && operation.Duration == nil && operation.StartDelay == nil
	if !stationary && (last <= first || math.Min(duration, limit-start) <= 0) {
		return empty, cloudAgentFieldError("duration", "native_path_empty", "路径或剩余戏段没有可移动时长")
	}
	scale := 1.0
	if !stationary {
		scale = math.Min(duration, limit-start) / (last - first)
	}
	if operation.Duration != nil || operation.StartDelay != nil || last > limit {
		if len(sections) == 0 {
			sections = []map[string]any{{"start": first, "end": last, "from": first, "to": last}}
		}
		for _, section := range sections {
			begin := start + (numberValue(section["start"], 0)-first)*scale
			end := start + (numberValue(section["end"], 0)-first)*scale
			if !cloudAgentPrevisFinite(begin) || !cloudAgentPrevisFinite(end) || end <= begin {
				return empty, cloudAgentFieldError("duration", "native_path_empty", "重定时后的路径片段范围无效")
			}
			section["start"], section["end"] = begin, end
		}
		path["sections"] = sections
	}
	if operation.Height != nil {
		if err := cloudAgentPrevisFiniteInRange(*operation.Height, "height", 0, 50); err != nil {
			return empty, err
		}
	}
	orient := entity["kind"] == "actor"
	if operation.OrientToPath != nil {
		orient = *operation.OrientToPath
	}
	sourceRotation, ok := cloudAgentPrevisNumberVec3(source["rotation"])
	for _, point := range points {
		position, _ := cloudAgentPrevisNumberVec3(point["position"])
		if operation.Height != nil {
			position[1] = *operation.Height
		} else if entity["kind"] == "actor" {
			position[1] = 0
		}
		point["position"] = cloudAgentPrevisVec3(position)
		if !orient {
			delete(point, "heading")
		} else if point["heading"] != nil {
			if !ok || !cloudAgentPrevisFinite(sourceRotation[1]) {
				return empty, cloudAgentFieldError("pathId", "invalid_native_path", "来源基础朝向无效")
			}
			heading := numberValue(point["heading"], math.NaN()) + sourceRotation[1] - rotation[1]
			if !cloudAgentPrevisFinite(heading) {
				return empty, cloudAgentFieldError("pathId", "invalid_native_path", "来源路径朝向无效或超出可表示范围")
			}
			point["heading"] = heading
		}
	}
	entity["path"] = path
	if entity["kind"] == "actor" && (orient || entity["face"] != "target") {
		entity["face"] = "fixed"
		if orient {
			entity["face"] = "path"
		}
	}
	return cloudAgentApprovalPreviewItem{Operation: operation.Type, NodeID: operation.ID, NodeTitle: stringValue(entity["name"]), Summary: "复制原生位置路径与节奏，保留曲线、分割片段和表演；重定时不改源曲线"}, nil
}
