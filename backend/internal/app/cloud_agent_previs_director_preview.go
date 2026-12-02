package app

// 画布产物引用和保存时间不改变工程可见内容；预演指纹与前端使用相同的排除范围。
func cloudAgentDirectorPreviewSource(value any) any {
	switch item := value.(type) {
	case map[string]any:
		result := make(map[string]any, len(item))
		for key, value := range item {
			// 根 previs 是旧读取上下文副本；可见世界／光影已由 scenes.state 管理，宿主补齐副本不应改变预演身份。
			if key == "previs" && item["format"] == "director-desk" && numberValue(item["version"], 0) == 3 {
				result[key] = map[string]any{"id": previsMapSafe(value)["id"]}
				continue
			}
			switch key {
			case "previewNodeId", "depthNodeId", "normalNodeId", "updatedAt":
				continue
			}
			result[key] = cloudAgentDirectorPreviewSource(value)
		}
		return result
	case []any:
		result := make([]any, len(item))
		for i, value := range item {
			result[i] = cloudAgentDirectorPreviewSource(value)
		}
		return result
	default:
		return value
	}
}

func cloudAgentNativePrevisPreview(scene map[string]any, shotID string, requestedDuration *float64, requestedFPS *int) (map[string]any, error) {
	document, state, err := cloudAgentPrevisDirectorContext(scene)
	if err != nil {
		return nil, err
	}
	if shotID != stringValue(scene["activeShotId"]) {
		return nil, cloudAgentFieldError("shotId", "native_scene_not_active", "请先在导演台切换并保存指定戏段，再请求原生预演")
	}
	duration := numberValue(state["duration"], 0)
	if duration <= 0 {
		return nil, BadAuthRequest("原生戏段时长无效，请在导演台修复工程")
	}
	if requestedDuration != nil {
		if *requestedDuration > duration {
			return nil, BadAuthRequest("原生预演时长不能超出当前戏段")
		}
		duration = *requestedDuration
	}
	if duration > 60 {
		return nil, BadAuthRequest("原生戏段超过60秒，请明确指定不超过60秒的预演时长")
	}
	fps := int(numberValue(state["fps"], 0))
	if requestedFPS != nil {
		fps = *requestedFPS
	}
	switch fps {
	case 24, 25, 30, 50, 59, 60:
	default:
		return nil, BadAuthRequest("原生预演 fps 仅支持24、25、30、50、59或60；高帧率工程须明确指定预演帧率")
	}
	return map[string]any{
		"editor": "director-desk-v3", "execution": "browser_director_desk", "status": "requested",
		"duration": duration, "fps": fps, "cameraId": "program", "renderMode": "clay",
		"directorSourceHash": creationHash(cloudAgentDirectorPreviewSource(document)),
		"text":               "已请求浏览器按 V3 原生时间线编码白模预演；需保持当前画布打开，导演台确认正式上传与画布保存后才算交付。请求回执不代表视频已完成。",
	}, nil
}
