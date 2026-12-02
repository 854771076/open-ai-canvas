package app

import "math"

// 新实体使用 V3 的正式字段默认值；仅将未映射的旧语义留在来源元数据中。
// 配方、变换、摄影和灯光参数只有一处原生主数据，不复制整份旧对象充当可编辑文档。
func cloudAgentPrevisNewDirectorEntity(source map[string]any, collection string) (map[string]any, error) {
	transform := previsMapSafe(source["transform"])
	entity := map[string]any{
		"id": source["id"], "name": source["name"], "kind": "prop", "asset": "", "color": "#d5d5d0",
		"position": transform["position"], "rotation": transform["rotation"], "scale": transform["scale"],
		"visible": true, "locked": false, "height": 1.75, "build": "normal", "gender": "male",
		"path": nil, "face": "path", "faceTarget": "", "clips": []any{}, "pose": map[string]any{}, "poseKeys": []any{},
		"camera": nil, "count": 12, "spacing": 0.75, "seed": 42, "reference": "",
	}
	extra := make(map[string]any, len(source))
	for key, value := range source {
		extra[key] = value
	}
	for _, key := range []string{"id", "name", "transform"} {
		delete(extra, key)
	}
	metadata := map[string]any{"extra": extra}
	entity["previs"] = metadata
	if collection == "objects" {
		metadata["type"] = "object"
		entity["color"], entity["visible"] = source["color"], source["visible"]
		for _, key := range []string{"color", "visible", "propId", "variant", "params", "layout", "sculpt", "mesh"} {
			delete(extra, key)
		}
		kind := stringValue(source["kind"])
		world := map[string]any{"type": kind}
		switch kind {
		case "actor":
			entity["kind"], entity["asset"] = "actor", "person"
			if source["archetype"] == "woman" {
				entity["asset"], entity["gender"], entity["height"] = "woman", "female", 1.65
			}
			return entity, nil
		case "primitive":
			entity["asset"] = "world:primitive"
			world["primitive"] = source["primitive"]
		case "prop":
			entity["asset"] = "world:" + stringValue(source["propId"])
			world["propId"], world["variant"], world["params"] = source["propId"], source["variant"], source["params"]
			// 无可调参数的目录道具在旧投影中省略 params，原生工程仍须保存空对象。
			if source["params"] == nil {
				world["params"] = map[string]any{}
			}
		case "layout":
			entity["asset"], world["layout"] = "world:layout", source["layout"]
		case "sculpt":
			entity["asset"], world["recipe"] = "world:sculpt", source["sculpt"]
		case "mesh":
			entity["asset"], world["mesh"] = "world:mesh", source["mesh"]
		default:
			return nil, cloudAgentFieldError("kind", "native_field_unsupported", "此对象类型尚未适配 V3 新增")
		}
		entity["worldAsset"] = world
		return entity, nil
	}
	if collection == "cameras" {
		metadata["type"], metadata["importedFocal"] = "camera", source["focalLength"]
		delete(extra, "target")
		delete(extra, "focalLength")
		entity["kind"], entity["asset"] = "camera", "camera"
		entity["camera"] = map[string]any{
			"upRotation": map[string]any{"keys": []any{}},
			"aim":        "target", "focal": source["focalLength"], "target": source["target"], "targetId": "", "targetHeight": 1.2,
			"mode": "free", "offset": []any{0, 1.6, -1.8}, "inheritRotation": true, "hideWalls": []any{},
		}
		return entity, nil
	}
	metadata["type"] = "light"
	delete(extra, "color")
	delete(extra, "intensity")
	entity["color"] = source["color"]
	entity["asset"] = map[string]string{"directional": "light-sun", "point": "light-point", "spot": "light-spot", "ambient": "light-ambient"}[stringValue(source["type"])]
	entity["light"] = map[string]any{
		"intensity": source["intensity"], "range": 20, "angle": numberValue(source["angle"], math.Pi/4) * 180 / math.Pi,
		"penumbra": numberValue(source["penumbra"], 0.3), "width": 3, "height": 2, "shadows": source["castShadow"],
	}
	return entity, nil
}
