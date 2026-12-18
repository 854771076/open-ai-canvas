package app

import (
	"encoding/json"
	"os"
	"testing"
)

func TestCloudAgentDirectorCameraUpRotation(t *testing.T) {
	scene := directorAgentFixture(t)
	_, state, _ := cloudAgentPrevisDirectorContext(scene)
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-camera-1")
	camera := previsMapSafe(entity["camera"])
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "camera_update", ID: "repro-camera-1", Rotation: &[]float64{0.2, 0, 0.7}}, 0); err != nil {
		t.Fatal(err)
	}
	if camera["upRotation"] == nil {
		t.Fatal("静态旋转必须启用参与取景的 up 通道，不能只写不参与渲染的字段")
	}
	if output := os.Getenv("DIRECTOR_AGENT_CONTRACT_PATH"); output != "" {
		raw, _ := json.Marshal(scene)
		if err := os.WriteFile(output+".camera-up.json", raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	camera["upRotation"] = map[string]any{"keys": []any{map[string]any{"id": "roll-key", "time": 0.0, "rotation": []any{0.2, 0.0, 0.7}, "easing": "smooth"}}}
	timeline, err := cloudAgentPrevisDirectorTimeline(scene, nil)
	if err != nil {
		t.Fatal(err)
	}
	track := cloudAgentPrevisFindByID(creationMaps(timeline["entities"]), "repro-camera-1")
	if creationHash(track["upRotation"]) != creationHash(camera["upRotation"]) {
		t.Fatal("取景轨道未进入 Agent 读取")
	}
	if !boolValue(previsMapSafe(track["cameraControls"])["upRotationActive"], false) {
		t.Fatal("读取必须说明取景轨道的生效模式")
	}
	before := creationHash(scene)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "camera_update", ID: "repro-camera-1", Rotation: &[]float64{0, 0, 1}}, 0); err == nil {
		t.Fatal("静态旋转不能覆盖已编排的取景关键帧")
	}
	if before != creationHash(scene) {
		t.Fatal("拒绝写入不得改变原生工程")
	}
	camera["upRotation"] = map[string]any{"keys": []any{}}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "camera_update", ID: "repro-camera-1", Rotation: &[]float64{0.1, 0, 0.4}}, 0); err != nil {
		t.Fatal(err)
	}
	rotation, _ := cloudAgentPrevisNumberVec3(entity["rotation"])
	if rotation[2] != 0.4 {
		t.Fatal("静态取景旋转没有写入原生主数据")
	}
	camera["upRotation"] = map[string]any{"keys": []any{map[string]any{"id": "inactive-key", "time": 0.0, "rotation": []any{0.0, 0.0, 0.7}}}}
	camera["aim"] = "manual"
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "camera_update", ID: "repro-camera-1", Rotation: &[]float64{0.1, 0, 0.2}}, 0); err != nil {
		t.Fatal("手动朝向的静态编辑不能被停用的取景轨道阻挡", err)
	}
	if len(creationMaps(previsMapSafe(camera["upRotation"])["keys"])) != 1 {
		t.Fatal("手动编辑不能删除停用轨道")
	}
	for _, invalid := range []any{
		map[string]any{"keys": []any{}, "url": "不可透传"},
		map[string]any{"keys": []any{map[string]any{"id": "bad", "time": 0.0, "rotation": []any{0, 0}}}},
		map[string]any{"keys": []any{map[string]any{"id": "bad", "time": 0.0, "rotation": []any{0, 0, 0}, "unknown": true}}},
	} {
		if _, err := cloudAgentDirectorCameraUpSummary(invalid); err == nil {
			t.Fatal("必须拒绝未知字段或无效角度")
		}
	}
}
