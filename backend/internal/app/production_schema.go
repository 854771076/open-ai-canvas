package app

// ProductionToolSchema 是 REST 与 MCP 共用参数发现面；服务端仍独立校验归属、预算和状态。
func ProductionToolSchema(name string) map[string]any {
	str := func(description string) map[string]any {
		return map[string]any{"type": "string", "description": description}
	}
	object := func(properties map[string]any, required ...string) map[string]any {
		schema := map[string]any{"type": "object", "properties": properties, "additionalProperties": false}
		if len(required) > 0 {
			schema["required"] = required
		}
		return schema
	}
	run := str("production_start 返回的 runId")
	key := str("8–120 字节稳定幂等键，同一操作重试不得更换")
	revision := map[string]any{"type": "integer", "minimum": 0}
	limits := object(map[string]any{"budgetMicrocredits": map[string]any{"type": "integer", "minimum": 1, "maximum": 1_000_000_000_000}, "maxTasks": map[string]any{"type": "integer", "minimum": 1, "maximum": 5000}, "maxVideoSeconds": map[string]any{"type": "integer", "minimum": 0, "maximum": 36000}}, "budgetMicrocredits", "maxTasks", "maxVideoSeconds")
	switch name {
	case "production_input_create":
		return object(map[string]any{"name": str("作品名称"), "text": str("UTF-8 小说或剧本文本；大文本可用同名 REST 工具上传")}, "text")
	case "production_preview":
		return object(map[string]any{
			"request": map[string]any{"type": "object", "description": "CreateDramaRequest；可从 capabilities.defaultRequest 复制，填 name、chapters、settings.models。模型选择来自 capabilities.models。", "properties": map[string]any{"name": str("作品名称"), "chapters": map[string]any{"type": "array", "items": object(map[string]any{"title": str("章标题"), "text": str("章正文")}, "text")}, "settings": map[string]any{"type": "object", "description": "短剧模型、风格、画幅、时长及审阅设置"}, "sourceFormat": map[string]any{"type": "string", "enum": []string{"novel", "script", "storyboard"}}, "selectedChapters": map[string]any{"type": "array", "items": map[string]any{"type": "integer", "minimum": 0}}}},
			"inputId": str("可使用输入工具返回的 inputId 代替 chapters"), "limits": limits,
			"destinationCanvasId": str("可选：本人未关联项目或关联本次草稿的个人画布 ID，成片追加回填"),
			"draftProjectId":      str("可选：本人尚未开工的草稿 ID；授权后在原项目启动，草稿版本由服务端冻结"),
		}, "request", "limits")
	case "production_start":
		return object(map[string]any{"previewId": str("预览返回的 previewId"), "digest": str("预览返回的 digest"), "idempotencyKey": key}, "previewId", "digest", "idempotencyKey")
	case "production_get", "production_artifacts":
		return object(map[string]any{"runId": run}, "runId")
	case "production_events":
		return object(map[string]any{"runId": run, "after": map[string]any{"type": "integer", "minimum": 0}}, "runId")
	case "production_control":
		return object(map[string]any{"runId": run, "action": map[string]any{"type": "string", "enum": []string{"pause", "resume", "retry", "cancel"}}, "expectedRevision": revision, "idempotencyKey": key}, "runId", "action", "expectedRevision", "idempotencyKey")
	case "production_review":
		return object(map[string]any{"runId": run, "episodeId": str("待审阅集 ID"), "revision": revision, "approved": map[string]any{"type": "boolean"}, "idempotencyKey": key}, "runId", "episodeId", "revision", "approved", "idempotencyKey")
	default:
		return object(map[string]any{})
	}
}
