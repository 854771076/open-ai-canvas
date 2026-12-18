package app

import "testing"

func TestCloudAgentDirectorCameraRemovalRetargetsEveryCutInCurrentScene(t *testing.T) {
	scene := directorAgentFixture(t)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "camera_add", ID: "second-active-camera"}, 0); err != nil {
		t.Fatal(err)
	}
	document, state, _ := cloudAgentPrevisDirectorContext(scene)
	state["cuts"] = append(state["cuts"].([]any), map[string]any{"time": 2, "cameraId": "second-active-camera"})
	otherBefore := creationHash(creationMaps(document["scenes"])[1])
	before := creationHash(scene)
	operation := cloudAgentPrevisPatchOperation{Type: "camera_remove", ID: "second-active-camera"}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err == nil || creationHash(scene) != before {
		t.Fatal("删除被后续切镜引用的机位，必须先指定替代机位，失败不能改变工程")
	}
	operation.CameraID = previsStringPtr("missing-camera")
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err == nil {
		t.Fatal("替代机位必须属于当前戏段")
	}
	operation.CameraID = previsStringPtr("repro-camera-1")
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err != nil {
		t.Fatal(err)
	}
	for _, cut := range creationMaps(state["cuts"]) {
		if cut["cameraId"] != "repro-camera-1" {
			t.Fatal("所有切镜引用都必须迁移到明确指定的替代机位")
		}
	}
	if cloudAgentPrevisFindByID(creationMaps(state["entities"]), "second-active-camera") != nil || otherBefore != creationHash(creationMaps(document["scenes"])[1]) {
		t.Fatal("删除只影响当前戏段，不得残留实体或改变另一戏段")
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "camera_remove", ID: "repro-camera-1"}, 0); err == nil {
		t.Fatal("不能删除最后一个输出机位")
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "camera_add", ID: "replacement-output"}, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "camera_remove", ID: "repro-camera-1", CameraID: previsStringPtr("replacement-output")}, 0); err != nil {
		t.Fatal(err)
	}
	if creationMaps(scene["shots"])[0]["cameraId"] != "replacement-output" || creationMaps(state["cuts"])[0]["cameraId"] != "replacement-output" {
		t.Fatal("删除首个切镜的机位时，原生切镜和画布输出机位必须同步迁移")
	}
}

func TestCloudAgentDirectorRemovalPreservesBindingsAndLockedVisibility(t *testing.T) {
	for _, reference := range []string{"targetId", "faceTarget", "handBinding", "lockedHidden"} {
		t.Run(reference, func(t *testing.T) {
			scene := directorAgentFixture(t)
			if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_add", ID: "actor-referenced", Kind: "actor"}, 0); err != nil {
				t.Fatal(err)
			}
			_, state, _ := cloudAgentPrevisDirectorContext(scene)
			camera := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-camera-1")
			prop := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
			switch reference {
			case "targetId":
				previsMapSafe(camera["camera"])["targetId"] = "actor-referenced"
			case "faceTarget":
				prop["faceTarget"], prop["face"] = "actor-referenced", "target"
			case "handBinding":
				prop["handBinding"] = map[string]any{"actorId": "actor-referenced", "hand": "left", "offset": []any{0, 0, 0}, "rotation": []any{0, 0, 0}}
			case "lockedHidden":
				camera["locked"] = true
				previsMapSafe(camera["camera"])["hiddenEntityIds"] = []any{"actor-referenced"}
			}
			before := creationHash(scene)
			if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_remove", ID: "actor-referenced"}, 0); err == nil || creationHash(scene) != before {
				t.Fatal("有绑定或锁定引用时必须拒绝删除，并保持整个工程不变")
			}
		})
	}
}

func TestCloudAgentDirectorRemovalCleansUnlockedCameraVisibility(t *testing.T) {
	scene := directorAgentFixture(t)
	_, state, _ := cloudAgentPrevisDirectorContext(scene)
	camera := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-camera-1")
	previsMapSafe(camera["camera"])["hiddenEntityIds"] = []any{"repro-box-1", "repro-sphere-1"}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_remove", ID: "repro-box-1"}, 0); err != nil {
		t.Fatal(err)
	}
	hidden := toStringSlice(previsMapSafe(camera["camera"])["hiddenEntityIds"])
	if len(hidden) != 1 || hidden[0] != "repro-sphere-1" {
		t.Fatal("删除后清理本机位隐藏引用，保留其余对象")
	}
}
