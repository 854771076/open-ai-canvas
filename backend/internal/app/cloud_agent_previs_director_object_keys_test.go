package app

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"testing"
)

func BenchmarkCloudAgentDirectorObjectKeys(b *testing.B) {
	for _, vertices := range []int{0, 250000} {
		b.Run(fmt.Sprintf("model_vertices_%d", vertices), func(b *testing.B) {
			raw, err := os.ReadFile("testdata/director-agent-scene.json")
			if err != nil {
				b.Fatal(err)
			}
			var scene map[string]any
			if err := json.Unmarshal(raw, &scene); err != nil {
				b.Fatal(err)
			}
			_, state, err := cloudAgentPrevisDirectorContext(scene)
			if err != nil {
				b.Fatal(err)
			}
			entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
			delete(entity, "rotationAnimation")
			// 合成大网格正文只用于比较写帧分配，不作为模型加载或真实 GPU 性能证据。
			entity["mesh"] = map[string]any{"positions": make([]float64, vertices*3)}
			op := cloudAgentPrevisPatchOperation{Type: "object_keyframe_upsert", ID: "repro-box-1", KeyframeID: previsStringPtr("bench"), Time: float64Ptr(1), Position: &[]float64{1, 2, 3}, Rotation: &[]float64{0.2, 0.3, 0.4}}
			if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
				b.Fatal(err)
			}
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

func TestCloudAgentDirectorObjectKeyframes(t *testing.T) {
	scene := directorAgentFixture(t)
	document, state, _ := cloudAgentPrevisDirectorContext(scene)
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	entity["rotationAnimation"] = map[string]any{"interpolation": "quaternion", "pivot": []any{1, 0.5, -0.3}, "keys": []any{map[string]any{"id": "start", "time": 0.0, "degrees": []any{0, 0, 0}}}}
	entity["rotation"] = []any{0.2, -0.3, 0.4}
	previsMapSafe(cloudAgentPrevisFindByID(creationMaps(scene["objects"]), "repro-box-1")["transform"])["rotation"] = entity["rotation"]
	other := creationHash(creationMaps(document["scenes"])[1])
	apply := func(op cloudAgentPrevisPatchOperation) {
		t.Helper()
		op.ID = "repro-box-1"
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
			t.Fatal(err)
		}
	}
	apply(cloudAgentPrevisPatchOperation{Type: "object_keyframe_upsert", KeyframeID: previsStringPtr("start"), Time: float64Ptr(0), Position: &[]float64{1, 2, 3}, Rotation: &[]float64{0.1, 0.2, 170 * math.Pi / 180}, Easing: "smooth"})
	apply(cloudAgentPrevisPatchOperation{Type: "object_keyframe_upsert", KeyframeID: previsStringPtr("end"), Time: float64Ptr(4), Position: &[]float64{5, 4, 7}, Rotation: &[]float64{-0.2, 0.4, -170 * math.Pi / 180}})
	pathBefore := creationHash(entity["path"])
	apply(cloudAgentPrevisPatchOperation{Type: "object_keyframe_upsert", KeyframeChannel: "rotation", KeyframeID: previsStringPtr("sampled"), Time: float64Ptr(1.25)})
	if creationHash(entity["path"]) != pathBefore {
		t.Fatal("录入旋转帧不能改动位置路径")
	}
	rotationBefore := creationHash(entity["rotationAnimation"])
	apply(cloudAgentPrevisPatchOperation{Type: "object_keyframe_upsert", KeyframeChannel: "position", KeyframeID: previsStringPtr("end"), Time: float64Ptr(3.5), Position: &[]float64{6, 5, 8}})
	if creationHash(entity["rotationAnimation"]) != rotationBefore {
		t.Fatal("位置重定时不能移动同名旋转帧")
	}
	if output := os.Getenv("DIRECTOR_AGENT_CONTRACT_PATH"); output != "" {
		samples := []any{}
		for _, time := range []float64{0, 0.25, 1, 1.25, 1.75, 2, 3.49, 3.5, 4, 5} {
			position, quaternion, err := cloudAgentDirectorObjectFrameAt(entity, time)
			if err != nil {
				t.Fatal(err)
			}
			samples = append(samples, map[string]any{"time": time, "position": position, "quaternion": quaternion})
		}
		raw, _ := json.Marshal(map[string]any{"scene": scene, "samples": samples})
		if err := os.WriteFile(output+".object-keys.json", raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, op := range []cloudAgentPrevisPatchOperation{
		{Type: "object_keyframe_upsert", KeyframeChannel: "position", KeyframeID: previsStringPtr("end"), Time: float64Ptr(0), Position: &[]float64{9, 9, 9}},
		{Type: "object_keyframe_upsert", KeyframeChannel: "position", Time: float64Ptr(1), Rotation: &[]float64{0, 0, 1}},
		{Type: "object_keyframe_upsert", Time: float64Ptr(1), Position: &[]float64{9, 9, 9}, Rotation: &[]float64{0, math.NaN(), 1}},
		{Type: "object_keyframe_remove", KeyframeChannel: "rotation", KeyframeID: previsStringPtr("missing")},
	} {
		before := creationHash(scene)
		op.ID = "repro-box-1"
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil {
			t.Fatal("必须拒绝冲突、无效通道或角度")
		}
		if creationHash(scene) != before {
			t.Fatal("失败不能部分写入")
		}
	}
	apply(cloudAgentPrevisPatchOperation{Type: "object_keyframe_remove", KeyframeChannel: "rotation", KeyframeID: previsStringPtr("start")})
	if cloudAgentPrevisFindByID(creationMaps(previsMapSafe(entity["path"])["points"]), "start") == nil {
		t.Fatal("删除旋转帧不能删除同名位置帧")
	}
	if creationHash(creationMaps(document["scenes"])[1]) != other {
		t.Fatal("对象写帧改变了其他戏段")
	}
}

func TestCloudAgentDirectorObjectLastRotationFrameFreezesPivot(t *testing.T) {
	scene := directorAgentFixture(t)
	_, state, _ := cloudAgentPrevisDirectorContext(scene)
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	entity["rotationAnimation"] = map[string]any{"interpolation": "quaternion", "pivot": []any{1, 0.5, 0}, "keys": []any{map[string]any{"id": "only", "time": 0.0, "degrees": []any{20, 40, 70}}}}
	entity["path"] = map[string]any{"smooth": false, "points": []any{map[string]any{"id": "p0", "time": 0.0, "position": []any{0, 2, 0}}, map[string]any{"id": "p1", "time": 4.0, "position": []any{4, 3, 0}}}}
	position, quaternion, err := cloudAgentDirectorObjectFrameAt(entity, 2)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_keyframe_remove", ID: "repro-box-1", KeyframeChannel: "rotation", KeyframeID: previsStringPtr("only")}, 0); err != nil {
		t.Fatal(err)
	}
	if entity["rotationAnimation"] != nil {
		t.Fatal("删除末帧应移除旋转轨道")
	}
	after, rot, err := cloudAgentDirectorObjectFrameAt(entity, 2)
	if err != nil {
		t.Fatal(err)
	}
	for i := range position {
		if math.Abs(position[i]-after[i]) > 1e-10 {
			t.Fatal("冻结丢失轴心位移")
		}
	}
	dot := 0.0
	for i := range quaternion {
		dot += quaternion[i] * rot[i]
	}
	if math.Abs(dot) < 1-1e-10 {
		t.Fatal("冻结丢失完整朝向")
	}
	if stringValue(creationMaps(previsMapSafe(entity["path"])["points"])[0]["id"]) != "p0" {
		t.Fatal("冻结不能改变位置帧身份")
	}
}

func TestCloudAgentDirectorObjectKeysWorldPositionAndAtomicity(t *testing.T) {
	scene := directorAgentFixture(t)
	_, state, _ := cloudAgentPrevisDirectorContext(scene)
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	entity["rotationAnimation"] = map[string]any{"interpolation": "quaternion", "pivot": []any{1, 0.5, 0}, "keys": []any{map[string]any{"id": "r0", "time": 0.0, "degrees": []any{20, 40, 70}}}}
	op := cloudAgentPrevisPatchOperation{Type: "object_keyframe_upsert", ID: "repro-box-1", KeyframeID: previsStringPtr("new"), Time: float64Ptr(2), Position: &[]float64{7, 8, 9}, Rotation: &[]float64{0.2, 0.6, 1.4}}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
		t.Fatal(err)
	}
	position, q, err := cloudAgentDirectorObjectFrameAt(entity, 2)
	if err != nil {
		t.Fatal(err)
	}
	for i, value := range position {
		if math.Abs(value-(*op.Position)[i]) > 1e-10 {
			t.Fatal("带轴心组合写帧未落在请求的世界位置")
		}
	}
	expected := cloudAgentDirectorQuaternion(*op.Rotation)
	dot := 0.0
	for i := range q {
		dot += q[i] * expected[i]
	}
	if math.Abs(dot) < 1-1e-10 {
		t.Fatal("rotation 未按完整弧度朝向写入")
	}
	before := creationHash(scene)
	// 先在副本修改旋转，再因位置时间碰撞失败，必须连同旋转一起回滚。
	op.KeyframeID = previsStringPtr("collision")
	op.Rotation = &[]float64{0, 0, 0}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil {
		t.Fatal("应拒绝同时间不同身份")
	}
	if creationHash(scene) != before {
		t.Fatal("组合写帧失败污染了旋转轨道")
	}
}

func TestCloudAgentDirectorObjectLastRotationWithoutPath(t *testing.T) {
	scene := directorAgentFixture(t)
	_, state, _ := cloudAgentPrevisDirectorContext(scene)
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	delete(entity, "path")
	entity["rotationAnimation"] = map[string]any{"interpolation": "quaternion", "pivot": []any{1, 0.5, 0}, "keys": []any{map[string]any{"id": "last", "time": 0.0, "degrees": []any{20, 40, 70}}}}
	position, q, err := cloudAgentDirectorObjectFrameAt(entity, 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_keyframe_remove", ID: "repro-box-1", KeyframeChannel: "rotation", KeyframeID: previsStringPtr("last")}, 0); err != nil {
		t.Fatal(err)
	}
	after, orientation, err := cloudAgentDirectorObjectFrameAt(entity, 0)
	if err != nil {
		t.Fatal(err)
	}
	dot := 0.0
	for i := range q {
		dot += q[i] * orientation[i]
	}
	if math.Abs(dot) < 1-1e-10 {
		t.Fatal("无位置路径时冻结丢失朝向")
	}
	for i := range position {
		if math.Abs(position[i]-after[i]) > 1e-10 {
			t.Fatal("无位置路径时冻结丢失轴心位移")
		}
	}
	if entity["rotationAnimation"] != nil {
		t.Fatal("末旋转轨道未清除")
	}
}

func TestCloudAgentDirectorObjectKeysPersistAndRejectStaleBatch(t *testing.T) {
	s, canvas := previsMutationFixture(t)
	scene := directorAgentFixture(t)
	_, initialState, _ := cloudAgentPrevisDirectorContext(scene)
	delete(cloudAgentPrevisFindByID(creationMaps(initialState["entities"]), "repro-box-1"), "rotationAnimation")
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
		map[string]any{"type": "object_keyframe_upsert", "id": "repro-box-1", "keyframeId": "a", "time": 0.0, "position": []any{1, 2, 3}, "rotation": []any{0, 0, 0}, "scale": []any{1, 2, 1}},
		map[string]any{"type": "object_keyframe_upsert", "id": "repro-box-1", "keyframeId": "b", "time": 4.0, "position": []any{4, 5, 6}, "rotation": []any{0, 0, 1}, "scale": []any{2, 1, 2}},
	}}
	call := previsMutationCall(t, "native-object-keys", "previs_apply_patch", args)
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, call, policy); err != nil {
		t.Fatal(err)
	}
	stored, _ := s.repo.CanvasProjectForUser("user", canvas.ID)
	doc, _ := creationDocument(stored.PayloadJSON)
	saved := creationMaps(doc["previsScenes"])[0]
	_, state, _ := cloudAgentPrevisDirectorContext(saved)
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	if len(creationMaps(previsMapSafe(entity["path"])["points"])) != 2 || len(creationMaps(previsMapSafe(entity["rotationAnimation"])["keys"])) != 2 || len(creationMaps(previsMapSafe(entity["scaleAnimation"])["keys"])) != 2 {
		t.Fatal("正式写路径未保存独立三通道")
	}
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "object-stale", "previs_apply_patch", args), policy); err == nil {
		t.Fatal("过期快照应拒绝")
	}
	if _, err := applyCloudAgentPrevisMutation(s.repo, "other-user", canvas.ID, call, policy); err == nil {
		t.Fatal("其他账号不能写入对象帧")
	}
	before := creationHash(saved)
	bad := previsMutationCall(t, "object-bad-batch", "previs_apply_patch", map[string]any{"sceneId": scene["id"], "snapshotHash": before, "operations": []any{
		map[string]any{"type": "object_keyframe_upsert", "id": "repro-box-1", "keyframeChannel": "rotation", "time": 1.0, "rotation": []any{0, 0, 2}},
		map[string]any{"type": "object_keyframe_remove", "id": "repro-box-1", "keyframeChannel": "position", "keyframeId": "missing"},
	}})
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, bad, policy); err == nil {
		t.Fatal("失败批次必须拒绝")
	}
	stored, _ = s.repo.CanvasProjectForUser("user", canvas.ID)
	doc, _ = creationDocument(stored.PayloadJSON)
	if creationHash(creationMaps(doc["previsScenes"])[0]) != before {
		t.Fatal("失败批次不得持久化前一项")
	}
}

func TestCloudAgentDirectorObjectKeysProtectNativeTracks(t *testing.T) {
	for _, blocked := range []string{"locked", "actor", "light", "handBinding", "euler"} {
		t.Run(blocked, func(t *testing.T) {
			scene := directorAgentFixture(t)
			_, state, _ := cloudAgentPrevisDirectorContext(scene)
			entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
			switch blocked {
			case "locked":
				entity["locked"] = true
			case "actor":
				entity["kind"] = "actor"
			case "light":
				entity["light"] = map[string]any{}
			case "handBinding":
				entity["handBinding"] = map[string]any{}
			case "euler":
			}
			before := creationHash(scene)
			if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_keyframe_upsert", ID: "repro-box-1", Time: float64Ptr(1), Rotation: &[]float64{0, 0, 1}}, 0); err == nil {
				t.Fatal("必须保护锁定、绑定和多圈轨道")
			}
			if creationHash(scene) != before {
				t.Fatal("拒绝操作不能污染工程")
			}
		})
	}
	scene := directorAgentFixture(t)
	_, state, _ := cloudAgentPrevisDirectorContext(scene)
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	before := creationHash(entity["rotationAnimation"])
	entity["path"] = map[string]any{"smooth": false, "points": []any{map[string]any{"id": "first", "time": 0.0, "position": []any{0, 2, 0}, "heading": 0.0}, map[string]any{"id": "last", "time": 4.0, "position": []any{4, 2, 0}, "heading": 1.0}}, "sections": []any{map[string]any{"start": 1.0, "end": 3.0, "from": 0.0, "to": 4.0}}}
	op := cloudAgentPrevisPatchOperation{Type: "object_keyframe_upsert", ID: "repro-box-1", KeyframeChannel: "position", KeyframeID: previsStringPtr("source-mid"), Time: float64Ptr(2), Position: &[]float64{9, 3, 1}}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
		t.Fatal(err)
	}
	if creationHash(entity["rotationAnimation"]) != before {
		t.Fatal("位置工具不能改写逐轴多圈轨道")
	}
	point := cloudAgentPrevisFindByID(creationMaps(previsMapSafe(entity["path"])["points"]), "source-mid")
	if numberValue(point["time"], -1) != 2 || numberValue(point["heading"], -1) != 0.5 {
		t.Fatal("分割路径源时间或朝向未保留")
	}
	op.Time = float64Ptr(0.5)
	snapshot := creationHash(scene)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil {
		t.Fatal("片段外帧必须拒绝")
	}
	if creationHash(scene) != snapshot {
		t.Fatal("片段外写入污染工程")
	}
}
