package app

import (
	"encoding/json"
	"math"
	"os"
	"strings"
	"testing"
)

func TestCloudAgentPrevisNativeDocumentCannotBeChangedThroughLegacyProjection(t *testing.T) {
	s, canvas := previsMutationFixture(t)
	scene := previsCameraTestScene(t)
	scene["directorDocument"] = map[string]any{"format": "director-desk", "version": 3, "name": "原生工程"}
	doc, err := creationDocument(canvas.PayloadJSON)
	if err != nil {
		t.Fatal(err)
	}
	doc["previsScenes"] = []any{scene}
	raw, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	canvas.PayloadJSON = string(raw)
	if err := s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}

	patch := previsMutationCall(t, "native-patch", "previs_apply_patch", map[string]any{
		"sceneId": "s", "snapshotHash": creationHash(scene),
		"operations": []any{map[string]any{"type": "scene_update", "id": "s", "title": "不能只修改投影"}},
	})
	if _, err := prepareCloudAgentPrevisApplyPatch(s.repo, "user", canvas.ID, patch); err == nil || !strings.Contains(err.Error(), "原生文档") {
		t.Fatalf("旧补丁必须明确拒绝原生工程，得到 %v", err)
	}
	preview := previsMutationCall(t, "native-preview", "previs_preview", map[string]any{"sceneId": "s", "shotId": stringValue(creationMaps(scene["shots"])[0]["id"])})
	if _, err := cloudAgentPrevisPreview(s.repo, "user", canvas.ID, preview); err == nil || !strings.Contains(err.Error(), "原生文档") {
		t.Fatalf("损坏的原生工程必须明确拒绝预演，得到 %v", err)
	}
	read := previsMutationCall(t, "native-read", "previs_scene_read", map[string]any{"sceneId": "s"})
	_, err = cloudAgentPrevisSceneRead(s.repo, "user", canvas.ID, read)
	if err == nil {
		t.Fatal("损坏的原生文档不能作为有效时间线读取")
	}
	stored, err := s.repo.CanvasProjectForUser("user", canvas.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stored.PayloadJSON != canvas.PayloadJSON {
		t.Fatal("拒绝旧补丁和预演后，持久工程不得变化")
	}
}

func directorAgentFixture(t *testing.T) map[string]any {
	t.Helper()
	// 样本由真实前端 migratePrevisDocument/projectPrevisScene 生成，包含双镜头与原生旋转动画。
	raw, err := os.ReadFile("testdata/director-agent-scene.json")
	if err != nil {
		t.Fatal(err)
	}
	var scene map[string]any
	if err := json.Unmarshal(raw, &scene); err != nil {
		t.Fatal(err)
	}
	return scene
}

func TestCloudAgentDirectorPatchWritesAuthorityAndPreservesOtherScenes(t *testing.T) {
	s, canvas := previsMutationFixture(t)
	scene := directorAgentFixture(t)
	document := previsMapSafe(scene["directorDocument"])
	second := creationMaps(document["scenes"])[1]
	secondState := previsMapSafe(second["state"])
	cloudAgentPrevisFindByID(creationMaps(secondState["entities"]), "repro-camera-1")["id"] = "second-camera-only"
	creationMaps(secondState["cuts"])[0]["cameraId"] = "second-camera-only"
	creationMaps(scene["shots"])[1]["cameraId"] = "second-camera-only"
	secondBefore := creationHash(creationMaps(document["scenes"])[1])
	state := previsMapSafe(creationMaps(document["scenes"])[0]["state"])
	animationBefore := creationHash(previsMapSafe(creationMaps(state["entities"])[0]["rotationAnimation"]))
	payload, _ := json.Marshal(map[string]any{"nodes": []any{}, "connections": []any{}, "previsScenes": []any{scene}})
	canvas.PayloadJSON = string(payload)
	if err := s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}
	wrongScope := previsMutationCall(t, "native-other-shot", "previs_scene_read", map[string]any{"sceneId": scene["id"], "shotId": "second-shot"})
	if _, err := cloudAgentPrevisSceneRead(s.repo, "user", canvas.ID, wrongScope); err == nil {
		t.Fatal("读取未激活戏段不能返回当前戏段的对象冒充该镜头")
	}
	call := previsMutationCall(t, "native-edit", "previs_apply_patch", map[string]any{
		"sceneId": scene["id"], "snapshotHash": creationHash(scene), "operations": []any{
			map[string]any{"type": "object_update", "id": "repro-box-1", "position": []any{3, 1, 2}, "color": "#123456"},
			map[string]any{"type": "object_update", "id": "agent-wall", "params": map[string]any{"material": "wood", "height": 5}},
			map[string]any{"type": "object_update", "id": "agent-layout", "seed": 42, "density": 0.8},
			map[string]any{"type": "object_add", "id": "agent-actor-new", "kind": "actor", "archetype": "woman", "name": "新角色"},
			map[string]any{"type": "object_add", "id": "agent-prop-new", "kind": "prop", "propId": "street_lamp"},
			map[string]any{"type": "object_add", "id": "agent-primitive-new", "kind": "primitive", "primitive": "sphere"},
			map[string]any{"type": "object_add", "id": "agent-layout-new", "kind": "layout", "layoutTemplate": "forest", "size": 100, "density": 0.2, "crowd": false},
			map[string]any{"type": "object_add", "id": "agent-sculpt-new", "kind": "sculpt", "sculpt": map[string]any{"version": 1, "parts": []any{map[string]any{"id": "body", "shape": "box", "size": []any{1, 2, 1}}}}},
			map[string]any{"type": "object_add", "id": "agent-mesh-new", "kind": "mesh", "mesh": map[string]any{"version": 1, "vertices": []any{[]any{0, 0, 0}, []any{1, 0, 0}, []any{0, 1, 0}}, "triangles": []any{[]any{0, 1, 2}}, "colors": []any{"#888888"}}},
			map[string]any{"type": "camera_add", "id": "agent-camera-new", "focalLength": 50, "target": []any{1, 1, 0}},
			map[string]any{"type": "light_add", "id": "agent-light-new", "lightType": "spot", "angle": 0.7, "intensity": 10},
			map[string]any{"type": "object_add", "id": "agent-prop-removed", "kind": "primitive", "primitive": "box"},
			map[string]any{"type": "object_remove", "id": "agent-prop-removed"},
			map[string]any{"type": "light_add", "id": "agent-light-removed", "lightType": "point"},
			map[string]any{"type": "light_remove", "id": "agent-light-removed"},
			map[string]any{"type": "camera_add", "id": "agent-camera-removed"},
			map[string]any{"type": "camera_remove", "id": "agent-camera-removed"},
			map[string]any{"type": "object_remove", "id": "repro-cylinder-1"},
			map[string]any{"type": "camera_update", "id": "repro-camera-1", "focalLength": 85},
			map[string]any{"type": "world_update", "id": scene["id"], "weather": "snow", "timeOfDay": 18},
			map[string]any{"type": "scene_update", "id": scene["id"], "title": "Agent 修改后的工程", "environmentIntensity": 1.8},
			map[string]any{"type": "light_update", "id": "repro-light-1", "lightType": "spot", "angle": 0.5, "intensity": 12, "castShadow": false},
			map[string]any{"type": "director_clip_add", "id": "agent-actor-new", "action": "wave", "keyframeId": "agent-wave", "time": 0, "duration": 2, "speed": 1.2},
			map[string]any{"type": "director_clip_split", "id": "agent-actor-new", "keyframeId": "agent-wave", "time": 1, "newKeyframeId": "agent-wave-right"},
			map[string]any{"type": "director_clip_update", "id": "agent-actor-new", "keyframeId": "agent-wave-right", "time": 1.5, "duration": 1, "speed": 0.8, "name": "分割后挥手", "blendIn": 0.2},
			map[string]any{"type": "director_clip_add", "id": "agent-actor-new", "action": "idle", "keyframeId": "agent-removed-clip", "time": 2.5, "duration": 1},
			map[string]any{"type": "director_clip_remove", "id": "agent-actor-new", "keyframeId": "agent-removed-clip"},
			map[string]any{"type": "actor_motion_add", "id": "agent-actor-new", "motion": "walk", "keyframeId": "agent-walk", "time": 2.5, "duration": 1.5},
			map[string]any{"type": "object_motion_path_set", "id": "agent-actor-new", "pathPoints": []any{[]any{0, 2, 0}, []any{3, 3, 0}}, "startDelay": 1, "duration": 2},
			map[string]any{"type": "director_clip_add", "id": "agent-actor-new", "action": "kick", "keyframeId": "agent-kick", "time": 1, "duration": 0.5},
			map[string]any{"type": "actor_motion_remove", "id": "agent-actor-new", "keyframeId": "agent-walk"},
			map[string]any{"type": "actor_motion_add", "id": "agent-actor-new", "motion": "walk", "keyframeId": "agent-walk", "time": 2.5, "duration": 1.5},
		},
	})
	policy, err := s.RuntimePolicy()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, call, policy); err != nil {
		t.Fatal(err)
	}
	stored, err := s.repo.CanvasProjectForUser("user", canvas.ID)
	if err != nil {
		t.Fatal(err)
	}
	doc, _ := creationDocument(stored.PayloadJSON)
	saved := creationMaps(doc["previsScenes"])[0]
	native := previsMapSafe(saved["directorDocument"])
	if secondBefore != creationHash(creationMaps(native["scenes"])[1]) {
		t.Fatal("Agent 编辑当前戏段不能改写其他镜头")
	}
	active := previsMapSafe(creationMaps(native["scenes"])[0]["state"])
	for _, id := range []string{"agent-prop-removed", "agent-light-removed", "agent-camera-removed"} {
		if cloudAgentPrevisFindByID(creationMaps(active["entities"]), id) != nil {
			t.Fatal("Agent 删除后原生实体不得残留：" + id)
		}
	}
	box := cloudAgentPrevisFindByID(creationMaps(active["entities"]), "repro-box-1")
	wall := cloudAgentPrevisFindByID(creationMaps(active["entities"]), "agent-wall")
	layout := cloudAgentPrevisFindByID(creationMaps(active["entities"]), "agent-layout")
	if previsMapSafe(previsMapSafe(wall["worldAsset"])["params"])["material"] != "wood" || numberValue(previsMapSafe(previsMapSafe(layout["worldAsset"])["layout"])["seed"], 0) != 42 {
		t.Fatal("材质枚举与布景种子必须修改权威配方")
	}
	if box["color"] != "#123456" || numberValue(box["position"].([]any)[0], 0) != 3 || creationHash(previsMapSafe(box["rotationAnimation"])) != animationBefore {
		t.Fatalf("原生实体未正确修改或丢失动画：%#v", box)
	}
	cam := cloudAgentPrevisFindByID(creationMaps(active["entities"]), "repro-camera-1")
	actor := cloudAgentPrevisFindByID(creationMaps(active["entities"]), "agent-actor-new")
	if actor == nil || actor["asset"] != "woman" || actor["gender"] != "female" || cloudAgentPrevisFindByID(creationMaps(active["entities"]), "agent-light-new") == nil || cloudAgentPrevisFindByID(creationMaps(active["entities"]), "agent-camera-new") == nil {
		t.Fatal("Agent 新增角色、机位和灯光必须进入原生实体列表")
	}
	light := cloudAgentPrevisFindByID(creationMaps(active["entities"]), "repro-light-1")
	if numberValue(previsMapSafe(cam["camera"])["focal"], 0) != 85 || light["asset"] != "light-spot" || previsMapSafe(light["light"])["shadows"] != false || math.Abs(numberValue(previsMapSafe(light["light"])["angle"], 0)-0.5*180/math.Pi) > 1e-8 {
		t.Fatal("摄影机、灯光原生参数与补丁不一致")
	}
	if native["name"] != "Agent 修改后的工程" || previsMapSafe(active["world"])["weather"] != "snow" || numberValue(previsMapSafe(active["lighting"])["ambient"], 0) != 1.8 {
		t.Fatal("场景或天气未写入权威文档")
	}
	pathBatch := previsMutationCall(t, "native-path-copy-clear", "previs_apply_patch", map[string]any{"sceneId": saved["id"], "snapshotHash": creationHash(saved), "operations": []any{
		map[string]any{"type": "object_motion_path_set", "id": "agent-prop-new", "pathId": "agent-actor-new", "height": 1},
		map[string]any{"type": "object_motion_path_clear", "id": "agent-prop-new", "time": 2},
		map[string]any{"type": "object_motion_path_set", "id": "agent-camera-new", "pathId": "agent-actor-new", "height": 4, "startDelay": 0, "duration": 4},
		map[string]any{"type": "camera_move", "id": "repro-camera-1", "technique": "push_in", "keyframeId": "agent-push", "time": 1, "duration": 2, "params": map[string]any{"distance": 2}},
		map[string]any{"type": "camera_move", "id": "repro-camera-1", "technique": "zoom_in", "keyframeId": "agent-zoom", "time": 1, "duration": 2, "params": map[string]any{"focalLength": 120}},
		map[string]any{"type": "camera_move", "id": "agent-camera-new", "technique": "follow", "keyframeId": "agent-follow", "subjectId": "agent-actor-new", "time": 0, "duration": 4, "params": map[string]any{"lag": 0, "blend": 0, "side": "behind"}},
	}})
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, pathBatch, policy); err != nil {
		t.Fatal(err)
	}
	stored, err = s.repo.CanvasProjectForUser("user", canvas.ID)
	if err != nil {
		t.Fatal(err)
	}
	doc, _ = creationDocument(stored.PayloadJSON)
	saved = creationMaps(doc["previsScenes"])[0]
	read := previsMutationCall(t, "native-timeline-read", "previs_scene_read", map[string]any{"sceneId": saved["id"], "objectIds": []string{"agent-actor-new"}})
	result, err := cloudAgentPrevisSceneRead(s.repo, "user", canvas.ID, read)
	if err != nil {
		t.Fatal(err)
	}
	readResult := result.(map[string]any)
	tracks := creationMaps(previsMapSafe(readResult["directorTimeline"])["entities"])
	if len(tracks) != 1 || tracks[0]["id"] != "agent-actor-new" || len(creationMaps(tracks[0]["clips"])) != 4 || readResult["review"] != nil {
		t.Fatal("原生片段读取必须提供准确 ID 和范围，不能返回旧轨道的质量误判")
	}
	if _, err := prepareCloudAgentPrevisApplyPatch(s.repo, "user", canvas.ID, call); err == nil {
		t.Fatal("旧 snapshotHash 不得再次写入")
	}
	invalidBatch := previsMutationCall(t, "native-invalid-batch", "previs_apply_patch", map[string]any{
		"sceneId": saved["id"], "snapshotHash": creationHash(saved), "operations": []any{
			map[string]any{"type": "object_update", "id": "repro-box-1", "name": "不能部分保存"},
			map[string]any{"type": "camera_move", "id": "repro-camera-1", "technique": "unknown_move"},
		},
	})
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, invalidBatch, policy); err == nil {
		t.Fatal("混合批次存在未适配操作时必须整体失败")
	}
	unchanged, err := s.repo.CanvasProjectForUser("user", canvas.ID)
	if err != nil || unchanged.PayloadJSON != stored.PayloadJSON {
		t.Fatal("失败批次不能保存前半部分修改")
	}
	if path := os.Getenv("DIRECTOR_AGENT_CONTRACT_PATH"); path != "" {
		raw, _ := json.Marshal(saved)
		if err := os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
		capabilities, _ := json.Marshal(cloudAgentPrevisDirectorCapabilities())
		if err := os.WriteFile(path+".capabilities.json", capabilities, 0600); err != nil {
			t.Fatal(err)
		}
	}
}

func TestCloudAgentDirectorDoesNotOverwriteAnimatedChannels(t *testing.T) {
	for _, field := range []string{"path", "intensity", "ambient", "targetPath", "focalKeys", "colorKeys"} {
		t.Run(field, func(t *testing.T) {
			scene := directorAgentFixture(t)
			_, state, _ := cloudAgentPrevisDirectorContext(scene)
			entities := creationMaps(state["entities"])
			op := cloudAgentPrevisPatchOperation{Type: "object_update", ID: "repro-box-1"}
			switch field {
			case "path":
				entities[0]["path"] = map[string]any{"points": []any{}}
				position := []float64{1, 0, 0}
				op.Position = &position
			case "ambient":
				previsMapSafe(state["lighting"])["ambient"] = map[string]any{"keys": []any{}}
				op.Type, op.ID, op.EnvironmentIntensity = "scene_update", "repro-scene-1", float64Ptr(2)
			case "targetPath", "focalKeys":
				config := previsMapSafe(cloudAgentPrevisFindByID(entities, "repro-camera-1")["camera"])
				op.Type, op.ID = "camera_update", "repro-camera-1"
				if field == "targetPath" {
					config[field] = map[string]any{"points": []any{}}
					target := []float64{0, 1, 0}
					op.Target = &target
				} else {
					config[field] = []any{map[string]any{"time": 0, "value": 35}}
					op.FocalLength = float64Ptr(50)
				}
			default:
				config := previsMapSafe(cloudAgentPrevisFindByID(entities, "repro-light-1")["light"])
				op.Type, op.ID = "light_update", "repro-light-1"
				if field == "intensity" {
					config[field] = map[string]any{"keys": []any{}}
					op.Intensity = float64Ptr(3)
				} else {
					config[field] = []any{map[string]any{"time": 0, "color": "#ffffff"}}
					op.Color = previsStringPtr("#112233")
				}
			}
			if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil {
				t.Fatal("静态编辑不得替换或绕过原生动画轨道")
			}
		})
	}
}

func TestCloudAgentDirectorCanDisableWorldWithoutChangingOtherScenes(t *testing.T) {
	scene := directorAgentFixture(t)
	document, state, err := cloudAgentPrevisDirectorContext(scene)
	if err != nil {
		t.Fatal(err)
	}
	other := creationHash(creationMaps(document["scenes"])[1])
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "world_update", ID: "repro-scene-1", Weather: "snow"}, 0); err != nil {
		t.Fatal(err)
	}
	off := false
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "world_update", ID: "repro-scene-1", WorldEnabled: &off}, 0); err != nil {
		t.Fatal(err)
	}
	if scene["world"] != nil || state["world"] != nil || creationHash(creationMaps(document["scenes"])[1]) != other {
		t.Fatal("关闭世界必须删除当前原生和投影设置，并保留其他戏段")
	}
}

func TestCloudAgentDirectorRejectsUnsupportedOrLockedEdits(t *testing.T) {
	for _, operation := range []map[string]any{
		{"type": "object_update", "id": "repro-box-1", "pose": "sit"},
		{"type": "scene_update", "id": "repro-scene-1", "gridVisible": false},
		{"type": "object_add", "id": "repro-camera-1", "kind": "actor"},
		{"type": "object_add", "id": "new", "kind": "actor", "archetype": "monster"},
		{"type": "object_add", "id": "new", "kind": "actor", "primitive": "box"},
		{"type": "object_add", "id": "new", "kind": "actor", "pose": "sit"},
		{"type": "object_add", "id": "new", "kind": "primitive", "propId": "wall"},
		{"type": "camera_move", "id": "repro-camera-1", "technique": "unknown_move"},
		{"type": "scene_update", "id": "repro-scene-1", "environmentIntensity": 21},
		{"type": "camera_update", "id": "repro-camera-1", "focalLength": 1},
		{"type": "light_update", "id": "repro-light-1", "angle": 0},
		{"type": "object_update", "id": "repro-box-1", "color": "#fff"},
		{"type": "object_update", "id": "repro-box-1", "scale": []any{1, -1, 1}},
		{"type": "light_update", "id": "repro-box-1", "intensity": 3},
	} {
		t.Run(stringValue(operation["type"])+"-"+creationHash(operation)[:8], func(t *testing.T) {
			scene := directorAgentFixture(t)
			raw, _ := json.Marshal(operation)
			var op cloudAgentPrevisPatchOperation
			if err := json.Unmarshal(raw, &op); err != nil {
				t.Fatal(err)
			}
			if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil {
				t.Fatalf("必须拒绝未适配或非法操作：%v", operation)
			}
		})
	}
	scene := directorAgentFixture(t)
	_, state, _ := cloudAgentPrevisDirectorContext(scene)
	creationMaps(state["entities"])[0]["locked"] = true
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_update", ID: "repro-box-1", Name: previsStringPtr("禁止修改")}, 0); err == nil {
		t.Fatal("Agent 不得修改锁定实体")
	}
}
