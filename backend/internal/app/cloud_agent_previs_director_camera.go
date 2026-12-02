package app

func cloudAgentPrevisDirectorCameraMove(scene, state map[string]any, operation cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), operation.ID)
	if entity == nil || entity["camera"] == nil || boolValue(entity["locked"], false) {
		return empty, cloudAgentFieldError("id", "native_entity_unavailable", "机位不存在或已锁定，请重新读取")
	}
	if operation.SubjectID != nil {
		subject := cloudAgentPrevisFindByID(creationMaps(state["entities"]), *operation.SubjectID)
		if subject == nil || subject["camera"] != nil || subject["light"] != nil || subject["handBinding"] != nil || subject["kind"] == "crowd" {
			return empty, cloudAgentFieldError("subjectId", "native_camera_subject", "主体需为当前戏段中的人物或道具，群演及手持绑定尚未适配")
		}
	}
	projected := cloudAgentPrevisFindByID(creationMaps(scene["cameras"]), operation.ID)
	if projected == nil {
		return empty, cloudAgentFieldError("id", "invalid_native_document", "机位投影无效，请在导演台重新保存")
	}
	// 共用已有手法、配方和参数验证，临时相机避免失败时只改到读取投影。
	temporary := make(map[string]any, len(projected))
	for key, value := range projected {
		temporary[key] = value
	}
	config := previsMapSafe(entity["camera"])
	start := 0.0
	if operation.Time != nil {
		start = *operation.Time
	}
	if operation.Type == "camera_move" && operation.Duration == nil && cloudAgentPrevisShotDuration(scene)-start > 60 {
		duration := 60.0
		if technique, ok := cloudAgentPrevisFindCameraTechnique(operation.Technique); ok && technique.Duration > 0 {
			duration = technique.Duration
		}
		operation.Duration = &duration
	}
	if config["worldMoves"] != nil {
		temporary["moves"] = config["worldMoves"]
	} else {
		delete(temporary, "moves")
	}
	summary, err := cloudAgentPrevisApplyCameraMove(cloudAgentPrevisDirectorActiveProjection(scene), temporary, operation)
	if err != nil {
		return empty, err
	}
	if moves := temporary["moves"]; moves != nil {
		config["worldMoves"], projected["moves"] = moves, moves
	} else {
		delete(config, "worldMoves")
		delete(projected, "moves")
	}
	return cloudAgentApprovalPreviewItem{Operation: operation.Type, NodeID: operation.ID, NodeTitle: stringValue(entity["name"]), Summary: summary + "；写入原生世界运镜轨道"}, nil
}
