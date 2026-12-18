package app

import "math"

func cloudAgentDirectorPanoramaPatch(scene, state map[string]any, operation cloudAgentPrevisPatchOperation) (cloudAgentApprovalPreviewItem, error) {
	var empty cloudAgentApprovalPreviewItem
	if operation.ID != stringValue(scene["id"]) {
		return empty, cloudAgentFieldError("id", "native_scene_scope", "全景操作 id 必须为当前导演场景 ID")
	}
	lighting := previsMapSafe(state["lighting"])
	panorama := previsMapSafe(lighting["panorama"])
	if stringValue(panorama["canvasResourceId"]) == "" {
		return empty, cloudAgentFieldError("id", "native_panorama_missing", "当前戏段没有全景背景，请先在导演台环境面板选择正式图片")
	}
	if operation.Type == "director_panorama_remove" {
		lighting["panorama"] = nil
		delete(scene, "environment")
		return cloudAgentApprovalPreviewItem{Operation: operation.Type, Summary: "移除当前戏段全景背景"}, nil
	}
	if operation.Intensity != nil {
		if err := cloudAgentPrevisFiniteInRange(*operation.Intensity, "intensity", 0.0625, 16); err != nil {
			return empty, err
		}
	}
	if operation.EnvironmentIntensity != nil {
		if err := cloudAgentPrevisFiniteInRange(*operation.EnvironmentIntensity, "environmentIntensity", 0, 20); err != nil {
			return empty, err
		}
	}
	if operation.Rotation != nil {
		rotation := *operation.Rotation
		if len(rotation) != 3 {
			return empty, cloudAgentFieldError("rotation", "invalid_panorama_rotation", "全景旋转需要三个数值")
		}
		if rotation[0] != 0 || rotation[2] != 0 {
			return empty, cloudAgentFieldError("rotation", "invalid_panorama_rotation", "全景仅支持 Y 轴旋转，请给 [0,yaw,0]")
		}
		if err := cloudAgentPrevisFiniteInRange(rotation[1], "rotation", -2*math.Pi, 2*math.Pi); err != nil {
			return empty, err
		}
		panorama["rotationY"] = rotation[1]
	}
	if operation.Intensity != nil {
		panorama["intensity"] = *operation.Intensity
	}
	if operation.EnvironmentIntensity != nil {
		panorama["lightingIntensity"] = *operation.EnvironmentIntensity
	}
	if operation.UseAsLighting != nil {
		panorama["useAsLighting"] = *operation.UseAsLighting
	}
	// 旧视图仅派生稳定引用；不恢复原图片的临时签名地址。
	scene["environment"] = map[string]any{"mode": "panorama", "storageKey": "resource:" + stringValue(panorama["canvasResourceId"]), "rotationY": panorama["rotationY"], "opacity": 1, "exposure": math.Log2(numberValue(panorama["intensity"], 1)), "useAsLighting": panorama["useAsLighting"], "lightingIntensity": panorama["lightingIntensity"]}
	if node := stringValue(panorama["sourceNodeId"]); node != "" {
		previsMapSafe(scene["environment"])["sourceNodeId"] = node
	}
	return cloudAgentApprovalPreviewItem{Operation: operation.Type, Summary: "更新当前戏段全景背景与贴图照明"}, nil
}
