package app

import "testing"

func TestCloudAgentDirectorCameraMovesWriteAuthorityAndProtectSubjects(t *testing.T) {
	scene, state, actor := directorClipFixture(t)
	camera := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-camera-1")
	op := cloudAgentPrevisPatchOperation{Type: "camera_move", ID: "repro-camera-1", Technique: "follow", SubjectID: previsStringPtr("clip-actor"), KeyframeID: previsStringPtr("native-follow"), Duration: float64Ptr(2), Params: map[string]any{"side": "front", "lag": 0.0}}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
		t.Fatal(err)
	}
	moves := creationMaps(previsMapSafe(camera["camera"])["worldMoves"])
	if len(moves) != 1 || moves[0]["subjectId"] != actor["id"] || moves[0]["id"] != "native-follow" {
		t.Fatal("运镜必须进入原生机位配置：", moves)
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_remove", ID: "clip-actor"}, 0); err == nil {
		t.Fatal("运镜仍引用主体时不能删除人物")
	}
	op.Params = map[string]any{"side": "behind", "lag": 0.0}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
		t.Fatal(err)
	}
	if len(creationMaps(previsMapSafe(camera["camera"])["worldMoves"])) != 1 {
		t.Fatal("相同 ID 更新运镜不能追加副本")
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "camera_move_remove", ID: "repro-camera-1", KeyframeID: previsStringPtr("native-follow")}, 0); err != nil {
		t.Fatal(err)
	}
	if previsMapSafe(camera["camera"])["worldMoves"] != nil {
		t.Fatal("删除末段运镜必须清理原生字段")
	}
}

func TestCloudAgentDirectorCameraMoveRejectsInvalidBatchWithoutPartialWrite(t *testing.T) {
	for _, change := range []func(map[string]any, *cloudAgentPrevisPatchOperation){
		func(c map[string]any, op *cloudAgentPrevisPatchOperation) { c["locked"] = true },
		func(c map[string]any, op *cloudAgentPrevisPatchOperation) {
			op.Params = map[string]any{"distance": 1000}
		},
		func(c map[string]any, op *cloudAgentPrevisPatchOperation) { op.SubjectID = previsStringPtr("missing") },
	} {
		scene := directorAgentFixture(t)
		_, state, _ := cloudAgentPrevisDirectorContext(scene)
		camera := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-camera-1")
		op := cloudAgentPrevisPatchOperation{Type: "camera_move", ID: "repro-camera-1", Technique: "push_in"}
		change(camera, &op)
		before := creationHash(scene)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil || creationHash(scene) != before {
			t.Fatal("非法运镜不能部分修改原生或投影：", err)
		}
	}
}
