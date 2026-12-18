package app

import "math"

// 灯光读取只返回可核对的数值和封闭字段；原生动画标出来源口径，避免把投影的首值当作整段光照。
func cloudAgentPrevisLightRead(scene map[string]any, filters ...map[string]bool) []map[string]any {
	var filter map[string]bool
	if len(filters) > 0 {
		filter = filters[0]
	}
	nativeLights := map[string]map[string]any{}
	lights := creationMaps(scene["lights"])
	if scene["directorDocument"] != nil {
		if _, state, err := cloudAgentPrevisDirectorContext(scene); err == nil {
			lights = make([]map[string]any, 0)
			for _, entity := range creationMaps(state["entities"]) {
				config := previsMapSafe(entity["light"])
				if len(config) == 0 {
					continue
				}
				nativeLights[stringValue(entity["id"])] = entity
				light := map[string]any{"id": entity["id"], "name": entity["name"], "color": entity["color"], "intensity": config["intensity"], "castShadow": config["shadows"], "transform": map[string]any{"position": entity["position"], "rotation": entity["rotation"], "scale": entity["scale"]}}
				light["type"] = map[string]string{"light-sun": "directional", "light-point": "point", "light-spot": "spot", "light-ambient": "ambient", "light-area": "area"}[stringValue(entity["asset"])]
				if keys := creationMaps(previsMapSafe(config["intensity"])["keys"]); len(keys) > 0 {
					light["intensity"] = keys[0]["value"]
				}
				if entity["asset"] == "light-spot" {
					light["angle"] = numberValue(config["angle"], math.NaN()) * math.Pi / 180
					light["penumbra"] = config["penumbra"]
				}
				lights = append(lights, light)
			}
		}
	}
	items := make([]map[string]any, 0)
	for _, light := range lights {
		id := stringValue(light["id"])
		if len(filter) > 0 && !filter[id] {
			continue
		}
		entry := map[string]any{"id": id, "name": truncateRunes(stringValue(light["name"]), 160), "type": stringValue(light["type"]), "transform": projectPrevisTransform(light["transform"]), "castShadow": boolValue(light["castShadow"], false)}
		if cloudAgentPrevisValidateEnum(stringValue(light["type"]), "灯光类型", "directional", "point", "spot", "ambient", "area") != nil {
			entry["type"] = "unknown"
		}
		if color := stringValue(light["color"]); cloudAgentPrevisIsHexColor(color) {
			entry["color"] = color
		}
		for _, field := range []string{"intensity", "angle", "penumbra"} {
			value := numberValue(light[field], math.NaN())
			if !math.IsNaN(value) && !math.IsInf(value, 0) {
				entry[field] = value
			}
		}
		if native := nativeLights[id]; native != nil {
			config := previsMapSafe(native["light"])
			_, intensityAnimated := config["intensity"].(map[string]any)
			_, temperatureAnimated := config["temperature"].(map[string]any)
			colorAnimated := len(creationMaps(config["colorKeys"])) > 0
			entry["visible"], entry["locked"] = boolValue(native["visible"], true), boolValue(native["locked"], false)
			entry["basis"] = "authored-or-first-key"
			entry["intensityAnimated"], entry["colorAnimated"], entry["temperatureAnimated"] = intensityAnimated, colorAnimated, temperatureAnimated
			entry["flicker"] = len(previsMapSafe(config["flicker"])) > 0
			entry["guidance"] = "数值为静态编排值或强度首关键帧；色温、颜色关键帧与闪烁可能改变实际画面，须用导演台按时刻预览。"
		}
		items = append(items, entry)
	}
	return items
}
