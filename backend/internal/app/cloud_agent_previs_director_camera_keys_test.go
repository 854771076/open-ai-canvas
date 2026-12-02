package app

import (
	"encoding/json"
	"math"
	"os"
	"testing"
)

func TestCloudAgentDirectorCameraKeyframes(t *testing.T) {
	scene := directorAgentFixture(t)
	document, state, _ := cloudAgentPrevisDirectorContext(scene)
	other := creationHash(creationMaps(document["scenes"])[1])
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-camera-1")
	camera := previsMapSafe(entity["camera"])
	apply := func(op cloudAgentPrevisPatchOperation) {
		t.Helper()
		op.ID = "repro-camera-1"
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
			t.Fatal(err)
		}
	}
	apply(cloudAgentPrevisPatchOperation{Type: "camera_keyframe_upsert", KeyframeID: previsStringPtr("camera-start"), Time: float64Ptr(0), Position: &[]float64{4, 2, 6}, Rotation: &[]float64{0.1, -0.2, 170 * math.Pi / 180}, Easing: "smooth"})
	apply(cloudAgentPrevisPatchOperation{Type: "camera_keyframe_upsert", KeyframeID: previsStringPtr("camera-end"), Time: float64Ptr(4), Position: &[]float64{10, 4, 8}, Rotation: &[]float64{0.4, 0.6, -170 * math.Pi / 180}, Easing: "linear"})
	path := previsMapSafe(entity["path"])
	p, err := cloudAgentDirectorPathPosition(path, 1)
	if err != nil || math.Abs(p[0]-4.9375) > 1e-10 {
		t.Fatalf("起点缓动未进入位置求值：%v %v", p, err)
	}
	beforePath := creationHash(path)
	expectedRotation, err := cloudAgentDirectorCameraRotationAt(entity, previsMapSafe(camera["upRotation"]), 1.3)
	if err != nil {
		t.Fatal(err)
	}
	apply(cloudAgentPrevisPatchOperation{Type: "camera_keyframe_upsert", KeyframeChannel: "rotation", KeyframeID: previsStringPtr("camera-sampled"), Time: float64Ptr(1.3)})
	if creationHash(entity["path"]) != beforePath {
		t.Fatal("只录入取景帧不能改写位置轨道")
	}
	sampled := cloudAgentPrevisFindByID(creationMaps(previsMapSafe(camera["upRotation"])["keys"]), "camera-sampled")
	rotation, _ := cloudAgentPrevisNumberVec3(sampled["rotation"])
	for i := range rotation {
		if math.Abs(rotation[i]-expectedRotation[i]) > 1e-12 {
			t.Fatal("未显式给角度时应采样真实四元数轨道")
		}
	}
	beforeUp := creationHash(camera["upRotation"])
	apply(cloudAgentPrevisPatchOperation{Type: "camera_keyframe_upsert", KeyframeChannel: "position", KeyframeID: previsStringPtr("camera-end"), Time: float64Ptr(3.5), Position: &[]float64{12, 5, 8}})
	if creationHash(camera["upRotation"]) != beforeUp {
		t.Fatal("位置帧重定时不能拖动同名取景帧")
	}
	if numberValue(cloudAgentPrevisFindByID(creationMaps(previsMapSafe(entity["path"])["points"]), "camera-end")["time"], 0) != 3.5 {
		t.Fatal("稳定身份没有参与位置帧重定时")
	}
	if output := os.Getenv("DIRECTOR_AGENT_CONTRACT_PATH"); output != "" {
		samples := []any{}
		for _, time := range []float64{0, 0.25, 1, 1.3, 1.75, 2, 3.49, 3.5, 4, 5} {
			position, err := cloudAgentDirectorPathPosition(previsMapSafe(entity["path"]), time)
			if err != nil {
				t.Fatal(err)
			}
			angles, err := cloudAgentDirectorCameraRotationAt(entity, previsMapSafe(camera["upRotation"]), time)
			if err != nil {
				t.Fatal(err)
			}
			samples = append(samples, map[string]any{"time": time, "position": position, "rotation": angles})
		}
		raw, _ := json.Marshal(map[string]any{"scene": scene, "samples": samples})
		if err := os.WriteFile(output+".camera-keys.json", raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	pathBefore := creationHash(entity["path"])
	apply(cloudAgentPrevisPatchOperation{Type: "camera_keyframe_remove", KeyframeChannel: "rotation", KeyframeID: previsStringPtr("camera-start")})
	if creationHash(entity["path"]) != pathBefore {
		t.Fatal("删除取景通道不能删除同名位置帧")
	}
	for _, op := range []cloudAgentPrevisPatchOperation{
		{Type: "camera_keyframe_remove", KeyframeChannel: "rotation", KeyframeID: previsStringPtr("camera-start")},
		{Type: "camera_keyframe_upsert", KeyframeChannel: "position", KeyframeID: previsStringPtr("camera-end"), Time: float64Ptr(0), Position: &[]float64{8, 2, 4}},
		{Type: "camera_keyframe_upsert", Time: float64Ptr(1), Position: &[]float64{8, 2, 4}, Rotation: &[]float64{0, math.NaN(), 0}},
		{Type: "camera_keyframe_upsert", KeyframeChannel: "position", Time: float64Ptr(1), Rotation: &[]float64{0, 0, 1}},
	} {
		op.ID = "repro-camera-1"
		before := creationHash(scene)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil {
			t.Fatal("必须拒绝失效身份、时间冲突或无效通道", op.Type)
		}
		if creationHash(scene) != before {
			t.Fatal("失败操作不能部分修改机位")
		}
	}
	apply(cloudAgentPrevisPatchOperation{Type: "camera_keyframe_remove", KeyframeChannel: "position", KeyframeID: previsStringPtr("camera-end")})
	apply(cloudAgentPrevisPatchOperation{Type: "camera_keyframe_remove", KeyframeChannel: "position", KeyframeID: previsStringPtr("camera-start")})
	position, _ := cloudAgentPrevisNumberVec3(entity["position"])
	if entity["path"] != nil || position[0] != 4 || position[1] != 2 {
		t.Fatal("删除最后位置帧应冻结其位置，不能回到未参与求值的旧基座")
	}
	camera["aim"] = "manual"
	camera["upRotation"] = map[string]any{"keys": []any{map[string]any{"id": "inactive", "time": 0.0, "rotation": []any{0.0, 0.0, 1.0}}}}
	manual := creationHash(entity["rotation"])
	apply(cloudAgentPrevisPatchOperation{Type: "camera_keyframe_remove", KeyframeChannel: "rotation", KeyframeID: previsStringPtr("inactive")})
	if creationHash(entity["rotation"]) != manual {
		t.Fatal("清理停用取景帧不得改变实际手动朝向")
	}
	if creationHash(creationMaps(document["scenes"])[1]) != other {
		t.Fatal("关键帧操作改变了其他戏段")
	}
}

func TestCloudAgentDirectorCameraPositionKeyIdentityAndSections(t *testing.T) {
	scene := directorAgentFixture(t)
	_, state, _ := cloudAgentPrevisDirectorContext(scene)
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-camera-1")
	entity["path"] = map[string]any{"smooth": false, "points": []any{map[string]any{"time": 0.0, "position": []any{0.0, 2.0, 4.0}}, map[string]any{"time": 10.0, "position": []any{10.0, 2.0, 4.0}}}, "sections": []any{map[string]any{"start": 0.0, "end": 5.0, "from": 0.0, "to": 10.0}}}
	before := creationHash(scene)
	first, err := cloudAgentPrevisDirectorTimeline(scene, nil)
	if err != nil {
		t.Fatal(err)
	}
	second, err := cloudAgentPrevisDirectorTimeline(scene, nil)
	if err != nil {
		t.Fatal(err)
	}
	if creationHash(first) != creationHash(second) || creationHash(scene) != before {
		t.Fatal("读取身份不能随机分配或改动工程")
	}
	track := cloudAgentPrevisFindByID(creationMaps(first["entities"]), "repro-camera-1")
	oldID := stringValue(creationMaps(previsMapSafe(track["path"])["points"])[1]["id"])
	op := cloudAgentPrevisPatchOperation{Type: "camera_keyframe_upsert", ID: "repro-camera-1", KeyframeChannel: "position", KeyframeID: previsStringPtr("section-source"), Time: float64Ptr(2.5), Position: &[]float64{7, 3, 4}}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
		t.Fatal(err)
	}
	path := previsMapSafe(entity["path"])
	key := cloudAgentPrevisFindByID(creationMaps(path["points"]), "section-source")
	p, err := cloudAgentDirectorPathPosition(path, 2.5)
	if err != nil || numberValue(key["time"], 0) != 5 || p[0] != 7 || cloudAgentPrevisFindByID(creationMaps(path["points"]), oldID) == nil {
		t.Fatal("播放时间到共享源曲线的映射或稳定身份丢失")
	}
	before = creationHash(scene)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "camera_keyframe_remove", ID: "repro-camera-1", KeyframeChannel: "position", KeyframeID: &oldID}, 0); err == nil {
		t.Fatal("不能删除仍被片段边界引用的曲线终点")
	}
	if creationHash(scene) != before {
		t.Fatal("拒绝边界删除时不能留下一条损坏的路径")
	}
	path["interpolation"] = "continuous"
	before = creationHash(scene)
	op.Easing = "smooth"
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil {
		t.Fatal("不能静默改掉原生连贯曲线")
	}
	if creationHash(scene) != before {
		t.Fatal("拒绝缓动时改变了原生曲线")
	}
	op.Easing = ""
	op.Position = &[]float64{8, 3, 4}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
		t.Fatal(err)
	}
	if previsMapSafe(entity["path"])["interpolation"] != "continuous" {
		t.Fatal("未指定缓动应保留连贯运动")
	}
}

func TestCloudAgentDirectorCameraQuaternionSamplingContract(t *testing.T) {
	cases := [][][]float64{
		{{0.2, -0.4, 170 * math.Pi / 180}, {-0.3, 0.6, -170 * math.Pi / 180}},
		{{0.01, 0.02, 0.03}, {0.01001, 0.02002, 0.03001}},
		{{0.7, math.Pi / 2, 0.4}, {0.71, math.Pi/2 - 0.00001, 0.41}},
		{{0, 0, 0}, {0, 0, 2*math.Pi - 0.1}},
	}
	output := []any{}
	for _, angles := range cases {
		for _, easing := range []string{"linear", "smooth", "step"} {
			entity := map[string]any{"rotation": []any{0, 0, 0}, "camera": map[string]any{"upRotation": map[string]any{}}}
			track := map[string]any{"keys": []any{map[string]any{"id": "start", "time": 0.0, "rotation": cloudAgentPrevisVec3(angles[0]), "easing": easing}, map[string]any{"id": "end", "time": 3.0, "rotation": cloudAgentPrevisVec3(angles[1])}}}
			for _, time := range []float64{0, 0.001, 0.5, 1.5, 2.999, 3, 4} {
				rotation, err := cloudAgentDirectorCameraRotationAt(entity, track, time)
				if err != nil {
					t.Fatal(err)
				}
				for _, value := range rotation {
					if !cloudAgentPrevisFinite(value) {
						t.Fatal("四元数采样产生无效角度")
					}
				}
				output = append(output, map[string]any{"track": track, "time": time, "rotation": rotation})
			}
		}
	}
	if path := os.Getenv("DIRECTOR_AGENT_CONTRACT_PATH"); path != "" {
		raw, _ := json.Marshal(output)
		if err := os.WriteFile(path+".camera-rotation-samples.json", raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
}

func TestCloudAgentDirectorCameraKeyframeSectionBoundary(t *testing.T) {
	path := map[string]any{"sections": []any{
		map[string]any{"start": 0.0, "end": 2.0, "from": 0.0, "to": 2.0},
		map[string]any{"start": 2.0, "end": 4.0, "from": 6.0, "to": 8.0},
	}}
	for _, sample := range [][2]float64{{0, 0}, {1, 1}, {2, 6}, {3, 7}, {4, 8}} {
		actual, err := cloudAgentDirectorPositionSourceTime(path, sample[0])
		if err != nil || actual != sample[1] {
			t.Fatalf("片段边界写入应使用播放求值的同一源时间：%v -> %v, %v", sample, actual, err)
		}
	}
	for _, time := range []float64{-0.00000001, 4.00000001} {
		if _, err := cloudAgentDirectorPositionSourceTime(path, time); err == nil {
			t.Fatal("片段外不能生成不可见位置帧")
		}
	}
}

func TestCloudAgentDirectorCameraKeyframesPersistAndRejectStaleBatch(t *testing.T) {
	s, canvas := previsMutationFixture(t)
	scene := directorAgentFixture(t)
	raw, _ := json.Marshal(map[string]any{"nodes": []any{}, "connections": []any{}, "previsScenes": []any{scene}})
	canvas.PayloadJSON = string(raw)
	if err := s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		t.Fatal(err)
	}
	args := map[string]any{"sceneId": scene["id"], "snapshotHash": creationHash(scene), "operations": []any{
		map[string]any{"type": "camera_keyframe_upsert", "id": "repro-camera-1", "time": 0.0, "position": []any{4, 2, 6}, "rotation": []any{0, 0, 0}},
		map[string]any{"type": "camera_keyframe_upsert", "id": "repro-camera-1", "time": 4.0, "position": []any{8, 3, 6}, "rotation": []any{0, 0, 0.5}},
	}}
	call := previsMutationCall(t, "native-camera-keys", "previs_apply_patch", args)
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, call, policy); err != nil {
		t.Fatal(err)
	}
	stored, _ := s.repo.CanvasProjectForUser("user", canvas.ID)
	document, _ := creationDocument(stored.PayloadJSON)
	saved := creationMaps(document["previsScenes"])[0]
	_, state, _ := cloudAgentPrevisDirectorContext(saved)
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-camera-1")
	if len(creationMaps(previsMapSafe(entity["path"])["points"])) != 2 || len(creationMaps(previsMapSafe(previsMapSafe(entity["camera"])["upRotation"])["keys"])) != 2 {
		t.Fatal("正式写路径未保存两个原生通道")
	}
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "native-camera-stale", "previs_apply_patch", args), policy); err == nil {
		t.Fatal("过期快照不能重放帧编辑")
	}
	if _, err := applyCloudAgentPrevisMutation(s.repo, "other-user", canvas.ID, call, policy); err == nil {
		t.Fatal("其他账号不能写入机位帧")
	}
	before := creationHash(saved)
	bad := previsMutationCall(t, "native-camera-invalid-batch", "previs_apply_patch", map[string]any{"sceneId": scene["id"], "snapshotHash": before, "operations": []any{
		map[string]any{"type": "camera_keyframe_upsert", "id": "repro-camera-1", "keyframeChannel": "position", "time": 1.0, "position": []any{100, 2, 6}},
		map[string]any{"type": "camera_keyframe_remove", "id": "repro-camera-1", "keyframeChannel": "rotation", "keyframeId": "missing-frame"},
	}})
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, bad, policy); err == nil {
		t.Fatal("无效整批必须失败")
	}
	stored, _ = s.repo.CanvasProjectForUser("user", canvas.ID)
	document, _ = creationDocument(stored.PayloadJSON)
	if creationHash(creationMaps(document["previsScenes"])[0]) != before {
		t.Fatal("后续操作失败时不能持久化前一条位置修改")
	}
}
