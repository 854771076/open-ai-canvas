package app

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestCloudAgentPrevisReadStoredMaterialParamsWithoutPrivateMetadata(t *testing.T) {
	object := map[string]any{"id": "wall", "kind": "prop", "propId": "wall", "params": map[string]any{"material": "wood", "length": 4.0, "private": "https://private.invalid/secret"}, "url": "https://private.invalid/source", "storageKey": "private-key"}
	entry := map[string]any{}
	cloudAgentPrevisProjectCatalogFields(entry, object)
	params := previsMapSafe(entry["params"])
	if params["material"] != "wood" || params["length"] != 4.0 || len(params) != 2 || entry["paramsBasis"] != "stored" {
		t.Fatalf("材质与长度须可读，不能补造未存字段：%+v", entry)
	}
	raw, _ := json.Marshal(entry)
	if strings.Contains(string(raw), "private") {
		t.Fatal("读取目录参数泄露了自由元数据")
	}
	previsMapSafe(object["params"])["material"] = "https://private.invalid/invalid-material"
	entry = map[string]any{}
	cloudAgentPrevisProjectCatalogFields(entry, object)
	if entry["paramsStatus"] != "invalid_saved_params" || entry["params"] != nil {
		t.Fatal("无效已存材质应明确标记")
	}
}

func TestCloudAgentDirectorReadLightsFromAuthorityAndLabelDynamicValues(t *testing.T) {
	scene := directorAgentFixture(t)
	_, state, err := cloudAgentPrevisDirectorContext(scene)
	if err != nil {
		t.Fatal(err)
	}
	light := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-light-1")
	light["color"], light["visible"] = "#ffaa66", false
	config := previsMapSafe(light["light"])
	config["intensity"] = map[string]any{"keys": []any{map[string]any{"time": 0.0, "value": 4.0}, map[string]any{"time": 2.0, "value": 8.0}}}
	config["colorKeys"] = []any{map[string]any{"time": 0.0, "color": "#ffffff"}}
	// 旧读取投影故意过期，灯光明细必须从原生文档重建。
	scene["lights"] = []any{map[string]any{"id": light["id"], "color": "#000000", "intensity": 99.0, "url": "https://private.invalid/secret"}, map[string]any{"id": "stale-light"}}
	before := creationHash(scene)
	items := cloudAgentPrevisLightRead(scene, map[string]bool{"repro-light-1": true})
	if len(items) != 1 || items[0]["color"] != "#ffaa66" || items[0]["intensity"] != 4.0 || items[0]["visible"] != false || items[0]["intensityAnimated"] != true || items[0]["colorAnimated"] != true || items[0]["basis"] != "authored-or-first-key" {
		t.Fatalf("原生灯光读取事实不正确：%+v", items)
	}
	if len(cloudAgentPrevisLightRead(scene, map[string]bool{"other": true})) != 0 {
		t.Fatal("定向精读不应返回未选择的灯光")
	}
	raw, _ := json.Marshal(items)
	if strings.Contains(string(raw), "private") {
		t.Fatal("灯光读取不得透传资源地址")
	}
	projection := projectPrevisScene(scene, "", map[string]bool{"repro-light-1": true})
	spatial := cloudAgentPrevisSpatialLayout(scene, map[string]bool{"repro-light-1": true})
	if creationHash(projection["lights"]) != creationHash(items) || creationHash(spatial["lights"]) != creationHash(items) {
		t.Fatal("摘要与空间精读必须共用真实灯光合同")
	}
	if projection["lightCount"] != 1 {
		t.Fatal("灯光总数也必须按原生主数据计算")
	}
	if creationHash(scene) != before {
		t.Fatal("读取灯光不能修改原生工程或旧投影")
	}
}
