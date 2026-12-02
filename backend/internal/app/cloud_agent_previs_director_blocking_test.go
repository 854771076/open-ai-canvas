package app

import (
	"encoding/json"
	"os"
	"testing"
)

func TestCloudAgentDirectorBlockingReferences(t *testing.T) {
	scene := directorAgentFixture(t)
	document, state, _ := cloudAgentPrevisDirectorContext(scene)
	other := creationHash(creationMaps(document["scenes"])[1])
	beforeEntity := creationHash(creationMaps(state["entities"])[0])
	ops := []cloudAgentPrevisPatchOperation{
		{Type: "director_marker_add", ID: "marker-a", Name: previsStringPtr("A"), Position: &[]float64{1, 0, 2}},
		{Type: "director_marker_update", ID: "marker-a", Position: &[]float64{2, 1, 3}},
		{Type: "director_sketch_add", ID: "reference-route", Name: previsStringPtr("路径1"), PathPoints: [][]float64{{0, 0, 0}, {3, 4, 0}, {6, 4, 0}}},
	}
	for _, operation := range ops {
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err != nil {
			t.Fatal(err)
		}
	}
	if creationHash(creationMaps(state["entities"])[0]) != beforeEntity {
		t.Fatal("画参考线不应移动对象")
	}
	timeline, err := cloudAgentPrevisDirectorTimeline(scene, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(creationMaps(previsMapSafe(timeline["blocking"])["markers"])) != 1 || len(creationMaps(previsMapSafe(timeline["blocking"])["paths"])) != 1 {
		t.Fatal("原生空间参考未进入 Agent 读取")
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_motion_path_set", ID: "repro-box-1", PathID: previsStringPtr("路径1"), Duration: float64Ptr(4), Easing: "linear"}, 0); err != nil {
		t.Fatal(err)
	}
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	path := previsMapSafe(entity["path"])
	position, err := cloudAgentDirectorPathPosition(path, 4)
	if err != nil || position[0] != 6 || position[1] != 4 {
		t.Fatalf("参考轨迹高度没有参与实际运动：%v %v", position, err)
	}
	beforePath := creationHash(path)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "director_sketch_update", ID: "reference-route", Name: previsStringPtr("新参考线")}, 0); err != nil {
		t.Fatal(err)
	}
	if creationHash(previsMapSafe(entity["path"])) != beforePath {
		t.Fatal("参考线修改不能改写已应用的对象轨道")
	}
	for _, invalid := range []cloudAgentPrevisPatchOperation{
		{Type: "director_marker_add", ID: "marker-b", Name: previsStringPtr("A"), Position: &[]float64{0, 0, 0}},
		{Type: "director_marker_add", ID: "marker-b", Name: previsStringPtr("\ufeffB"), Position: &[]float64{0, 0, 0}},
		{Type: "director_marker_add", ID: "marker-b", Name: previsStringPtr("B"), Position: &[]float64{0}},
		{Type: "director_sketch_update", ID: "reference-route", PathPoints: [][]float64{{0, 0, 0}}},
		{Type: "object_add", ID: "reference-route", Kind: "actor"},
	} {
		before := creationHash(scene)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, invalid, 0); err == nil {
			t.Fatalf("必须拒绝无效空间参考：%#v", invalid)
		}
		if creationHash(scene) != before {
			t.Fatal("无效操作不得部分修改原生工程")
		}
	}
	if creationHash(creationMaps(document["scenes"])[1]) != other {
		t.Fatal("空间参考操作改变了其他戏段")
	}
	if output := os.Getenv("DIRECTOR_AGENT_CONTRACT_PATH"); output != "" {
		raw, _ := json.Marshal(scene)
		if err := os.WriteFile(output+".blocking.json", raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, operation := range []cloudAgentPrevisPatchOperation{{Type: "director_marker_remove", ID: "marker-a"}, {Type: "director_sketch_remove", ID: "reference-route"}} {
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err != nil {
			t.Fatal(err)
		}
	}
	if len(creationMaps(scene["markers"])) != 0 || len(creationMaps(scene["paths"])) != 0 || creationHash(previsMapSafe(entity["path"])) != beforePath {
		t.Fatal("删除空间参考应保留已编排的对象运动")
	}
}
