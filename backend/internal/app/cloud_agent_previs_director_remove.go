package app

import "fmt"

// 删除不隐式改写绑定表演。相机跟随或手持解绑需要在选定时刻冻结求值，服务端没有该帧时必须明确拒绝。
func cloudAgentPrevisDirectorPrepareRemoval(scene, state map[string]any, operation cloudAgentPrevisPatchOperation) error {
	entities := creationMaps(state["entities"])
	for _, candidate := range entities {
		if stringValue(candidate["id"]) == operation.ID {
			continue
		}
		camera := previsMapSafe(candidate["camera"])
		for _, move := range creationMaps(camera["worldMoves"]) {
			if stringValue(move["subjectId"]) == operation.ID {
				return cloudAgentFieldError("id", "native_entity_referenced", "对象仍被世界运镜引用，请先删除相关运镜段")
			}
		}
		if stringValue(camera["targetId"]) == operation.ID || stringValue(candidate["faceTarget"]) == operation.ID || stringValue(previsMapSafe(candidate["handBinding"])["actorId"]) == operation.ID {
			return cloudAgentFieldError("id", "native_entity_referenced", fmt.Sprintf("对象仍被「%s」（%s）的跟随、朝向或手持绑定引用；请先在导演台冻结并解除绑定", stringValue(candidate["name"]), stringValue(candidate["id"])))
		}
		for _, hidden := range toStringSlice(camera["hiddenEntityIds"]) {
			if hidden == operation.ID && boolValue(candidate["locked"], false) {
				return cloudAgentFieldError("id", "native_entity_referenced", "锁定摄影机引用了该对象，请先解锁或移除本机位隐藏设置")
			}
		}
	}
	usedByCut := false
	for _, cut := range creationMaps(state["cuts"]) {
		usedByCut = usedByCut || stringValue(cut["cameraId"]) == operation.ID
	}
	if operation.CameraID != nil || usedByCut {
		if operation.CameraID == nil || *operation.CameraID == "" || *operation.CameraID == operation.ID {
			return cloudAgentFieldError("cameraId", "native_camera_replacement_required", "该机位仍被时间线切镜引用，删除时必须用 cameraId 明确指定当前戏段的替代机位")
		}
		replacement := cloudAgentPrevisFindByID(entities, *operation.CameraID)
		if replacement == nil || replacement["camera"] == nil {
			return cloudAgentFieldError("cameraId", "native_camera_replacement_invalid", "替代机位不存在或不属于当前戏段")
		}
		for _, cut := range creationMaps(state["cuts"]) {
			if stringValue(cut["cameraId"]) == operation.ID {
				cut["cameraId"] = *operation.CameraID
			}
		}
		// 旧读取投影只显示第一切镜；其他戏段及其独立机位保持原样。
		for _, shot := range creationMaps(scene["shots"]) {
			if stringValue(shot["id"]) == stringValue(scene["activeShotId"]) && stringValue(shot["cameraId"]) == operation.ID {
				shot["cameraId"] = *operation.CameraID
			}
		}
	}
	for _, candidate := range entities {
		camera := previsMapSafe(candidate["camera"])
		if camera["hiddenEntityIds"] == nil {
			continue
		}
		hidden := make([]any, 0)
		for _, id := range toStringSlice(camera["hiddenEntityIds"]) {
			if id != operation.ID {
				hidden = append(hidden, id)
			}
		}
		camera["hiddenEntityIds"] = hidden
	}
	return nil
}
