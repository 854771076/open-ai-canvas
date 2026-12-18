package app

import (
	"fmt"
	"math"
)

// 原生位移工具只编辑姿态段，位置、旋转、比例及路径源时钟都由已有轨道持有。
func cloudAgentDirectorTravelPosePatch(state map[string]any, op cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), op.ID)
	if entity == nil || boolValue(entity["locked"], false) {
		return empty, cloudAgentFieldError("id", "native_entity_unavailable", "世界人偶不存在或已锁定")
	}
	summary, err := cloudAgentDirectorWorldActorSummary(entity)
	if err != nil {
		return empty, err
	}
	// 有界摘要已经重新创建白名单对象，候选编辑不与原始工程共享可写位移段。
	items := creationMaps(summary["travels"])
	id := ""
	if op.KeyframeID != nil {
		id = *op.KeyframeID
		if err := validateCloudAgentID(id, "keyframeId", 200); err != nil {
			return empty, err
		}
	}
	adding, removing := op.Type == "director_travel_add", op.Type == "director_travel_remove"
	target := cloudAgentPrevisFindByID(items, id)
	if !adding && target == nil {
		return empty, cloudAgentFieldError("keyframeId", "native_travel_unavailable", "位移姿态不存在，请重新读取")
	}
	if adding {
		if op.Time == nil || op.Duration == nil || op.TravelStyle == "" {
			return empty, BadAuthRequest("新增位移姿态需要time、duration和travelStyle，时间为路径源秒")
		}
		if id == "" {
			id = cloudAgentDirectorUnusedFrameID(op.ID, items)
		}
		if target != nil {
			return empty, cloudAgentFieldError("keyframeId", "native_travel_duplicate", "位移身份已存在，修改请用director_travel_update")
		}
		target = map[string]any{"id": id, "start": *op.Time, "duration": *op.Duration, "style": op.TravelStyle}
		if height, exists := cloudAgentPrevisTravelDefaultHeight[op.TravelStyle]; exists {
			target["height"] = height
		}
		items = append(items, target)
	}
	if removing {
		next := []map[string]any{}
		for _, item := range items {
			if item["id"] != id {
				next = append(next, item)
			}
		}
		items = next
	} else {
		if !adding && op.Time == nil && op.Duration == nil && op.TravelStyle == "" && op.TravelHeight == nil {
			return empty, BadAuthRequest("位移修改至少需要一个姿态参数")
		}
		previousStart, previousDuration := numberValue(target["start"], 0), numberValue(target["duration"], 0)
		if op.Time != nil {
			target["start"] = *op.Time
		}
		if op.Duration != nil {
			target["duration"] = *op.Duration
		}
		if op.TravelStyle != "" {
			target["style"] = op.TravelStyle
		}
		if op.TravelHeight != nil {
			target["height"] = *op.TravelHeight
		}
		if _, err = cloudAgentDirectorWorldTravels(items); err != nil {
			return empty, err
		}
		start, duration := numberValue(target["start"], 0), numberValue(target["duration"], 0)
		sourceEnd := numberValue(state["duration"], 0)
		if entity["path"] != nil {
			path := previsMapSafe(entity["path"])
			if _, err = cloudAgentDirectorPathPosition(path, 0); err != nil {
				return empty, err
			}
			points := creationMaps(path["points"])
			sourceEnd = numberValue(points[len(points)-1]["time"], 0)
		}
		if (adding || op.Time != nil || op.Duration != nil) && start+duration > sourceEnd+1e-8 {
			return empty, BadAuthRequest("位移姿态超出路径源时间范围；time和duration不是片段变速后的播放秒")
		}
		// 旧工程允许保留已有层次；仅新增或改变区间时拒绝制造新的相互遮盖。
		if adding || start != previousStart || duration != previousDuration {
			for _, other := range items {
				at, length := numberValue(other["start"], 0), numberValue(other["duration"], 0)
				if other["id"] != id && start < at+length-1e-8 && at < start+duration-1e-8 {
					return empty, cloudAgentFieldError("time", "native_travel_overlap", "位移姿态时间重叠，请先编辑或删除已有段")
				}
			}
		}
	}
	if _, err = cloudAgentDirectorWorldTravels(items); err != nil {
		return empty, err
	}
	previsMapSafe(entity["worldActor"])["travels"] = items
	verb := "写入"
	if removing {
		verb = "删除"
	}
	details := fmt.Sprintf("%s位移姿态 %s：%s，路径源 %.3f–%.3f 秒，离地 %.3f 米；保留位置、朝向、比例与其他表演", verb, id, stringValue(target["style"]), numberValue(target["start"], 0), numberValue(target["start"], 0)+numberValue(target["duration"], 0), numberValue(target["height"], cloudAgentPrevisTravelDefaultHeight[stringValue(target["style"])]))
	return cloudAgentApprovalPreviewItem{Operation: op.Type, NodeID: op.ID, NodeTitle: stringValue(entity["name"]), Summary: details}, nil
}

// 位移姿态与原生路径分开保存；读取也须校验，不能让坏数据混入Agent编辑事务。
func cloudAgentDirectorWorldTravels(value any) ([]map[string]any, error) {
	items, valid := cloudAgentSkeletalList(value)
	if !valid || len(items) > 32 {
		return nil, BadAuthRequest("世界人偶最多32个位移段")
	}
	result := []map[string]any{}
	ids := map[string]bool{}
	for _, travel := range items {
		for key := range travel {
			if key != "id" && key != "style" && key != "start" && key != "duration" && key != "height" {
				return nil, BadAuthRequest("世界人偶位移包含未知字段")
			}
		}
		id, style := stringValue(travel["id"]), stringValue(travel["style"])
		if err := validateCloudAgentID(id, "travelId", 200); err != nil {
			return nil, err
		}
		if ids[id] {
			return nil, BadAuthRequest("世界人偶位移身份重复")
		}
		if err := cloudAgentPrevisValidateEnum(style, "style", "walk", "run", "dash", "jump", "fly", "sword_fly", "float", "teleport"); err != nil {
			return nil, err
		}
		start, duration := numberValue(travel["start"], math.NaN()), numberValue(travel["duration"], math.NaN())
		if err := cloudAgentPrevisFiniteInRange(start, "start", 0, 3600); err != nil {
			return nil, err
		}
		if err := cloudAgentPrevisFiniteInRange(duration, "duration", .1, 60); err != nil {
			return nil, err
		}
		item := map[string]any{"id": id, "style": style, "start": start, "duration": duration}
		if value, present := travel["height"]; present {
			height := numberValue(value, math.NaN())
			if err := cloudAgentPrevisFiniteInRange(height, "height", 0, 1000); err != nil {
				return nil, err
			}
			item["height"] = height
		}
		ids[id] = true
		result = append(result, item)
	}
	return result, nil
}
