package app

import (
	"encoding/json"
	"math"
	"os"
	"testing"
)

func TestCloudAgentDirectorPathWritesNativeHeightHeadingAndPreservesClips(t *testing.T) {
	scene, _, actor := directorClipFixture(t)
	actor["rotation"] = []any{0.0, 0.7, 0.0}
	actor["clips"] = []any{map[string]any{"id": "walk", "action": "walk", "start": 0.0, "end": 4.0, "speed": 1.0}}
	before := creationHash(previsMapSafe(map[string]any{"clips": actor["clips"]}))
	op := cloudAgentPrevisPatchOperation{Type: "object_motion_path_set", ID: "clip-actor", PathPoints: [][]float64{{0, 2, 0}, {3, 3, 0}}, StartDelay: float64Ptr(1), Duration: float64Ptr(2)}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
		t.Fatal(err)
	}
	points := creationMaps(previsMapSafe(actor["path"])["points"])
	if len(points) != 3 || numberValue(points[2]["time"], 0) != 3 {
		t.Fatal("路径应保留起步等待与移动用时：", points)
	}
	position, _ := cloudAgentPrevisNumberVec3(points[2]["position"])
	if position[1] != 3 || math.Abs(numberValue(points[2]["heading"], 0)+0.7-math.Pi/2) > 1e-4 {
		t.Fatal("不能丢失悬空高度或重复叠加基础朝向：", points[2])
	}
	if creationHash(map[string]any{"clips": actor["clips"]}) != before || actor["motionPath"] != nil || actor["keyframes"] != nil {
		t.Fatal("路径只写原生轨道并保留表演，不能生成第二份旧运动数据")
	}
}

func TestCloudAgentDirectorPathClearMatchesNativeSampling(t *testing.T) {
	point := func(time float64, p []any, easing any) map[string]any {
		return map[string]any{"time": time, "position": p, "easing": easing}
	}
	points := []any{point(0, []any{0, 1, 2}, "linear"), point(1, []any{3, 2, -1}, "smooth"), point(3, []any{-1, 4, 2}, "ease-in"), point(4, []any{2, 3, 0}, "whip")}
	cases := []map[string]any{
		{"smooth": false, "points": points},
		{"smooth": true, "points": points},
		{"smooth": true, "points": []any{point(0, []any{0, 0, 0}, "linear"), point(1, []any{0, 0, 0}, "hold"), point(2, []any{2, 4, 3}, "ease-out"), point(4, []any{4, 3, 2}, map[string]any{"bezier": []any{0.2, 0.8, 0.9, 0.3}})}},
		{"smooth": true, "interpolation": "continuous", "points": []any{point(0, []any{0, 0, 0}, "linear"), point(0.1, []any{0.2, 0, 1}, "linear"), point(3.8, []any{3, 4, 2}, "linear"), point(4, []any{0, 4, -2}, "linear")}},
		{"smooth": false, "points": points, "sections": []any{map[string]any{"start": 0.5, "end": 1.5, "from": 0, "to": 1}, map[string]any{"start": 2, "end": 3.5, "from": 1, "to": 4}}},
	}
	var contract []map[string]any
	for _, path := range cases {
		for _, time := range []float64{0, 0.01, 0.1, 0.5, 0.99, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 3.99, 4} {
			scene, _, actor := directorClipFixture(t)
			actor["path"] = path
			actor["clips"] = []any{map[string]any{"id": "keep", "action": "walk", "start": 0, "end": 4, "speed": 1}}
			if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_motion_path_clear", ID: "clip-actor", Time: float64Ptr(time)}, 0); err != nil {
				t.Fatal(err)
			}
			if actor["path"] != nil || len(creationMaps(actor["clips"])) != 1 {
				t.Fatal("清除路径不能删除表演")
			}
			projected := cloudAgentPrevisFindByID(creationMaps(scene["objects"]), "clip-actor")
			if creationHash(map[string]any{"position": previsMapSafe(projected["transform"])["position"]}) != creationHash(map[string]any{"position": actor["position"]}) {
				t.Fatal("冻结位置必须同步读取投影")
			}
			contract = append(contract, map[string]any{"path": path, "time": time, "position": actor["position"]})
		}
	}
	if output := os.Getenv("DIRECTOR_AGENT_CONTRACT_PATH"); output != "" {
		raw, err := json.Marshal(contract)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(output+".paths.json", raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
}

func TestCloudAgentDirectorPathClearRejectsInvalidWritesAtomically(t *testing.T) {
	for _, mutate := range []func(map[string]any, *cloudAgentPrevisPatchOperation){
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) { op.Time = nil },
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) { op.Time = float64Ptr(-1) },
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) { op.Time = float64Ptr(5) },
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) { e["locked"] = true },
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) { e["path"] = nil },
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) {
			e["path"] = map[string]any{"points": []any{map[string]any{"time": 0, "position": []any{1}}}}
		},
	} {
		scene, _, actor := directorClipFixture(t)
		actor["path"] = map[string]any{"smooth": false, "points": []any{map[string]any{"time": 0, "position": []any{0, 0, 0}}, map[string]any{"time": 4, "position": []any{4, 0, 0}}}}
		op := cloudAgentPrevisPatchOperation{Type: "object_motion_path_clear", ID: "clip-actor", Time: float64Ptr(2)}
		mutate(actor, &op)
		before := creationHash(scene)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil || creationHash(scene) != before {
			t.Fatal("非法清除不能修改工程：", err)
		}
	}
}

func TestCloudAgentDirectorPathClearFreezesHeadingWithSplitClock(t *testing.T) {
	for _, sample := range []struct{ time, heading float64 }{{0, 0}, {1, 0.25}, {1.75, 0.5}, {2.75, 0.75}, {4, 1}} {
		scene, _, actor := directorClipFixture(t)
		actor["rotation"] = []any{0.1, 0.7, 0.2}
		actor["face"] = "path"
		actor["path"] = map[string]any{"smooth": false, "points": []any{
			map[string]any{"time": 0, "position": []any{0, 0, 0}, "heading": 0.0},
			map[string]any{"time": 4, "position": []any{4, 0, 0}, "heading": 1.0},
		}, "sections": []any{map[string]any{"start": 0.5, "end": 1.5, "from": 0, "to": 2}, map[string]any{"start": 2, "end": 3.5, "from": 2, "to": 4}}}
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_motion_path_clear", ID: "clip-actor", Time: &sample.time}, 0); err != nil {
			t.Fatal(err)
		}
		rotation, _ := cloudAgentPrevisNumberVec3(actor["rotation"])
		if math.Abs(rotation[1]-(0.7+sample.heading)) > 1e-9 || rotation[0] != 0.1 || rotation[2] != 0.2 || actor["face"] != "fixed" {
			t.Fatalf("播放%v秒冻结朝向错误：%v", sample.time, actor)
		}
		projected := cloudAgentPrevisFindByID(creationMaps(scene["objects"]), "clip-actor")
		projectedRotation, _ := cloudAgentPrevisNumberVec3(previsMapSafe(projected["transform"])["rotation"])
		if math.Abs(projectedRotation[1]-rotation[1]) > 1e-9 {
			t.Fatal("冻结朝向必须同步读取投影")
		}
	}
}

func TestCloudAgentDirectorPathWithoutOrientationPreservesTarget(t *testing.T) {
	for _, copyPath := range []bool{false, true} {
		scene, state, actor := directorClipFixture(t)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_add", ID: "path-source", Kind: "actor"}, 0); err != nil {
			t.Fatal(err)
		}
		source := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "path-source")
		source["path"] = map[string]any{"smooth": false, "points": []any{map[string]any{"time": 0, "position": []any{0, 0, 0}, "heading": 0.0}, map[string]any{"time": 2, "position": []any{2, 0, 0}, "heading": 1.0}}}
		actor["face"], actor["faceTarget"] = "target", "path-source"
		orient := false
		op := cloudAgentPrevisPatchOperation{Type: "object_motion_path_set", ID: "clip-actor", PathPoints: [][]float64{{0, 0, 0}, {2, 0, 0}}, OrientToPath: &orient}
		if copyPath {
			op.PathPoints, op.PathID = nil, previsStringPtr("path-source")
		}
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
			t.Fatal(err)
		}
		if actor["face"] != "target" || actor["faceTarget"] != "path-source" {
			t.Fatalf("禁止路径朝向时必须保留目标注视：%v", actor)
		}
		for _, point := range creationMaps(previsMapSafe(actor["path"])["points"]) {
			if point["heading"] != nil {
				t.Fatal("禁止路径朝向时不能用heading覆盖目标注视")
			}
		}
	}
}

func TestCloudAgentDirectorPathCopyPreservesSourceCurveSectionsAndIsolation(t *testing.T) {
	scene, state, source := directorClipFixture(t)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_add", ID: "copy-actor", Kind: "actor"}, 0); err != nil {
		t.Fatal(err)
	}
	target := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "copy-actor")
	source["rotation"] = []any{0, 0.7, 0}
	target["rotation"] = []any{0, -0.2, 0}
	source["path"] = map[string]any{"smooth": true, "interpolation": "continuous", "points": []any{
		map[string]any{"time": 0, "position": []any{0, 2, 0}, "heading": 0.1},
		map[string]any{"time": 2, "position": []any{3, 3, 2}, "heading": 0.6, "stop": true},
		map[string]any{"time": 4, "position": []any{4, 1, 0}, "heading": 1.0},
	}, "sections": []any{map[string]any{"start": 0, "end": 1, "from": 0, "to": 2}, map[string]any{"start": 2, "end": 4, "from": 2, "to": 4}}}
	before := creationHash(source)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_motion_path_set", ID: "copy-actor", PathID: previsStringPtr("clip-actor"), StartDelay: float64Ptr(1), Duration: float64Ptr(2), Height: float64Ptr(5)}, 0); err != nil {
		t.Fatal(err)
	}
	path := previsMapSafe(target["path"])
	sections := creationMaps(path["sections"])
	if path["interpolation"] != "continuous" || !boolValue(path["smooth"], false) || len(sections) != 2 || numberValue(sections[0]["start"], 0) != 1 || numberValue(sections[0]["end"], 0) != 1.5 || numberValue(sections[1]["start"], 0) != 2 || numberValue(sections[1]["end"], 0) != 3 {
		t.Fatal("复制必须保留源曲线、片段和中途等待：", path)
	}
	for i, point := range creationMaps(path["points"]) {
		p, _ := cloudAgentPrevisNumberVec3(point["position"])
		if p[1] != 5 || math.Abs(numberValue(point["heading"], 0)-numberValue(creationMaps(previsMapSafe(source["path"])["points"])[i]["heading"], 0)-0.9) > 1e-9 {
			t.Fatal("复制高度或世界朝向错误")
		}
	}
	if creationHash(source) != before {
		t.Fatal("复制不能修改来源；两条路径不能共享可变数据")
	}
	delete(creationMaps(path["points"])[0], "heading")
	if creationHash(source) != before {
		t.Fatal("复制后人工编辑不能反向修改源路径")
	}
}

func TestCloudAgentDirectorPathRejectsInvalidWritesAtomically(t *testing.T) {
	for _, change := range []func(map[string]any, *cloudAgentPrevisPatchOperation){
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) { e["locked"] = true },
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) {
			e["handBinding"] = map[string]any{"actorId": "other"}
		},
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) { op.StartDelay = float64Ptr(4) },
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) { op.PathPoints[1][0] = math.NaN() },
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) {
			op.PathID = previsStringPtr("legacy-projection")
		},
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) { e["kind"] = "crowd" },
		func(e map[string]any, op *cloudAgentPrevisPatchOperation) { e["rotation"] = []any{} },
	} {
		scene, _, actor := directorClipFixture(t)
		op := cloudAgentPrevisPatchOperation{Type: "object_motion_path_set", ID: "clip-actor", PathPoints: [][]float64{{0, 0, 0}, {2, 0, 0}}}
		change(actor, &op)
		before := creationHash(actor)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil || creationHash(actor) != before {
			t.Fatal("非法路径不能修改对象：", err)
		}
	}
}

func TestCloudAgentDirectorPathSupportsFreeCameraAndRejectsFollowingCamera(t *testing.T) {
	scene := directorAgentFixture(t)
	_, state, _ := cloudAgentPrevisDirectorContext(scene)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "camera_add", ID: "path-camera"}, 0); err != nil {
		t.Fatal(err)
	}
	camera := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "path-camera")
	op := cloudAgentPrevisPatchOperation{Type: "object_motion_path_set", ID: "path-camera", PathPoints: [][]float64{{0, 3, 2}, {2, 4, 2}}, Duration: float64Ptr(2)}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
		t.Fatal(err)
	}
	if len(creationMaps(previsMapSafe(camera["path"])["points"])) != 2 {
		t.Fatal("自由机位必须写入位置路径")
	}
	previsMapSafe(camera["camera"])["mode"] = "follow"
	before := creationHash(camera)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil || creationHash(camera) != before {
		t.Fatal("跟随机位不能写入不参与求值的独立位置路径")
	}
}
