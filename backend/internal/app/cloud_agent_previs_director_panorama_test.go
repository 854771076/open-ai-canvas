package app

import (
	"encoding/json"
	"math"
	"os"
	"strings"
	"testing"
)

func TestCloudAgentDirectorPanoramaSettings(t *testing.T) {
	scene := directorAgentFixture(t)
	document, state, err := cloudAgentPrevisDirectorContext(scene)
	if err != nil {
		t.Fatal(err)
	}
	beforeOther := creationHash(creationMaps(document["scenes"])[1])
	lighting := previsMapSafe(state["lighting"])
	lighting["panorama"] = map[string]any{"canvasResourceId": "panorama-image", "sourceNodeId": "background-node", "name": "背景", "rotationY": 0.0, "intensity": 1.0, "useAsLighting": false, "lightingIntensity": 0.2, "url": "https://example.invalid?private"}
	panorama := previsMapSafe(lighting["panorama"])
	timeline, err := cloudAgentPrevisDirectorTimeline(scene, nil)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(timeline)
	if strings.Contains(string(raw), "private") || previsMapSafe(timeline["panorama"])["canvasResourceId"] != "panorama-image" {
		t.Fatalf("全景读取必须返回安全摘要：%s", raw)
	}
	delete(panorama, "url")
	for _, invalid := range []cloudAgentPrevisPatchOperation{
		{Type: "director_panorama_update", ID: "other"},
		{Type: "director_panorama_update", ID: stringValue(scene["id"]), Intensity: float64Ptr(0)},
		{Type: "director_panorama_update", ID: stringValue(scene["id"]), Rotation: &[]float64{0}},
		{Type: "director_panorama_update", ID: stringValue(scene["id"]), Rotation: &[]float64{1, 0, 0}},
		{Type: "director_panorama_update", ID: stringValue(scene["id"]), EnvironmentIntensity: float64Ptr(21)},
	} {
		before := creationHash(scene)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, invalid, 0); err == nil {
			t.Fatalf("必须拒绝非法全景更新：%#v", invalid)
		}
		if creationHash(scene) != before {
			t.Fatal("非法全景参数改变了工程")
		}
	}
	_, err = cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "director_panorama_update", ID: stringValue(scene["id"]), Rotation: &[]float64{0, math.Pi, 0}, Intensity: float64Ptr(0.25), EnvironmentIntensity: float64Ptr(0.7), UseAsLighting: boolPtr(true)}, 0)
	if err != nil {
		t.Fatal(err)
	}
	if panorama["rotationY"] != math.Pi || panorama["intensity"] != 0.25 || panorama["lightingIntensity"] != 0.7 || panorama["useAsLighting"] != true || previsMapSafe(scene["environment"])["exposure"] != -2.0 {
		t.Fatalf("全景更新未进入权威文档：%#v", panorama)
	}
	if creationHash(creationMaps(document["scenes"])[1]) != beforeOther {
		t.Fatal("更新影响其他戏段")
	}
	if path := os.Getenv("DIRECTOR_AGENT_CONTRACT_PATH"); path != "" {
		raw, _ := json.Marshal(scene)
		if err := os.WriteFile(path+".panorama.json", raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "director_panorama_remove", ID: stringValue(scene["id"])}, 0); err != nil {
		t.Fatal(err)
	}
	if lighting["panorama"] != nil || scene["environment"] != nil {
		t.Fatal("移除后原生和投影全景必须同时消失")
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "director_panorama_update", ID: stringValue(scene["id"])}, 0); err == nil {
		t.Fatal("不能修改不存在的全景")
	}
}
