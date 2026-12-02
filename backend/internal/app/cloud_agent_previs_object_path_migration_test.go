package app

import (
	"encoding/json"
	"os"
	"testing"
)

// 浏览器先迁入旧路径并人工续改，再用正式 Agent 存储写路径接手，核对新旧合同的实际交界。
func TestCloudAgentDirectorMigratedObjectPathRoundTrip(t *testing.T) {
	path := os.Getenv("DIRECTOR_OBJECT_PATH_CONTRACT_PATH")
	if path == "" {
		t.Skip("通过 director-object-path-chrome-e2e.mjs 提供真实迁移及人工续改样本")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var scene map[string]any
	if err := json.Unmarshal(raw, &scene); err != nil {
		t.Fatal(err)
	}
	document, state, err := cloudAgentPrevisDirectorContext(scene)
	if err != nil {
		t.Fatal(err)
	}
	other := creationHash(creationMaps(document["scenes"])[1])
	rotations := map[string]string{}
	for _, entity := range creationMaps(state["entities"]) {
		rotations[stringValue(entity["id"])] = creationHash(entity["rotationAnimation"])
	}
	box := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	if numberValue(creationMaps(previsMapSafe(box["path"])["points"])[0]["position"].([]any)[0], 0) != 1 {
		t.Fatal("样本未包含人工修改的迁入位置点")
	}
	s, canvas := previsMutationFixture(t)
	payload, _ := json.Marshal(map[string]any{"nodes": []any{}, "connections": []any{}, "previsScenes": []any{scene}})
	canvas.PayloadJSON = string(payload)
	if err := s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		t.Fatal(err)
	}
	call := previsMutationCall(t, "migrated-object-agent", "previs_apply_patch", map[string]any{
		"sceneId": scene["id"], "snapshotHash": creationHash(scene),
		"operations": []any{
			map[string]any{"type": "object_motion_path_clear", "id": "repro-cylinder-1", "time": 1.2},
			map[string]any{"type": "object_motion_path_set", "id": "repro-sphere-1", "pathId": "repro-box-1", "duration": 3.0, "startDelay": 0.5},
		},
	})
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, call, policy); err != nil {
		t.Fatal(err)
	}
	stored, err := s.repo.CanvasProjectForUser("user", canvas.ID)
	if err != nil {
		t.Fatal(err)
	}
	persisted, err := creationDocument(stored.PayloadJSON)
	if err != nil {
		t.Fatal(err)
	}
	saved := creationMaps(persisted["previsScenes"])[0]
	savedDocument, savedState, err := cloudAgentPrevisDirectorContext(saved)
	if err != nil {
		t.Fatal(err)
	}
	if creationHash(creationMaps(savedDocument["scenes"])[1]) != other {
		t.Fatal("Agent 路径接手改变了其他戏段")
	}
	if creationHash(cloudAgentPrevisFindByID(creationMaps(savedState["entities"]), "repro-box-1")) != creationHash(box) {
		t.Fatal("复制路径改变了人工来源对象")
	}
	for _, entity := range creationMaps(savedState["entities"]) {
		if creationHash(entity["rotationAnimation"]) != rotations[stringValue(entity["id"])] {
			t.Fatal("Agent 接手位置路径不能改写对象旋转轨道")
		}
	}
	if os.Getenv("DIRECTOR_OBJECT_ROTATION") == "1" {
		entity := cloudAgentPrevisFindByID(creationMaps(savedState["entities"]), "repro-sphere-1")
		first := creationMaps(previsMapSafe(entity["rotationAnimation"])["keys"])[0]
		call := previsMutationCall(t, "migrated-object-keys", "previs_apply_patch", map[string]any{"sceneId": saved["id"], "snapshotHash": creationHash(saved), "operations": []any{
			map[string]any{"type": "object_keyframe_upsert", "id": "repro-sphere-1", "keyframeChannel": "rotation", "keyframeId": first["id"], "time": first["time"], "rotation": []any{0.3, 0.4, 1.0}},
			map[string]any{"type": "object_keyframe_upsert", "id": "repro-sphere-1", "keyframeChannel": "rotation", "keyframeId": "agent-object-rotation", "time": 1.111, "rotation": []any{0.1, 0.2, 0.7}, "easing": "smooth"},
			map[string]any{"type": "object_keyframe_upsert", "id": "repro-sphere-1", "keyframeChannel": "position", "keyframeId": "agent-object-position", "time": 2.123, "position": []any{3, 4, 5}},
		}})
		if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, call, policy); err != nil {
			t.Fatal(err)
		}
		stored, err = s.repo.CanvasProjectForUser("user", canvas.ID)
		if err != nil {
			t.Fatal(err)
		}
		persisted, err = creationDocument(stored.PayloadJSON)
		if err != nil {
			t.Fatal(err)
		}
		saved = creationMaps(persisted["previsScenes"])[0]
		_, savedState, err = cloudAgentPrevisDirectorContext(saved)
		if err != nil {
			t.Fatal(err)
		}
	}
	samples := []any{}
	if os.Getenv("DIRECTOR_OBJECT_SCALE") == "1" {
		call := previsMutationCall(t, "migrated-object-scale", "previs_apply_patch", map[string]any{"sceneId": saved["id"], "snapshotHash": creationHash(saved), "operations": []any{map[string]any{"type": "object_keyframe_upsert", "id": "repro-sphere-1", "keyframeChannel": "scale", "keyframeId": "agent-object-scale", "time": 1.333, "scale": []any{1.4, .6, 1.8}, "easing": "smooth"}}})
		if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, call, policy); err != nil {
			t.Fatal(err)
		}
		stored, err = s.repo.CanvasProjectForUser("user", canvas.ID)
		if err != nil {
			t.Fatal(err)
		}
		persisted, err = creationDocument(stored.PayloadJSON)
		if err != nil {
			t.Fatal(err)
		}
		saved = creationMaps(persisted["previsScenes"])[0]
		_, savedState, err = cloudAgentPrevisDirectorContext(saved)
		if err != nil {
			t.Fatal(err)
		}
	}
	objectSamples := []any{}
	for _, id := range []string{"repro-sphere-1", "repro-cylinder-1"} {
		entity := cloudAgentPrevisFindByID(creationMaps(savedState["entities"]), id)
		for _, time := range []float64{0, 0.5, 1, 1.2, 2, 3.5, 4.9} {
			position, ok := cloudAgentPrevisNumberVec3(entity["position"])
			if !ok {
				t.Fatal("对象基础位置无效")
			}
			if entity["path"] != nil {
				position, err = cloudAgentDirectorPathPosition(previsMapSafe(entity["path"]), time)
				if err != nil {
					t.Fatal(err)
				}
			}
			samples = append(samples, map[string]any{"id": id, "time": time, "position": position})
			actual, q, err := cloudAgentDirectorObjectFrameAt(entity, time)
			if err != nil {
				t.Fatal(err)
			}
			scale, err := cloudAgentDirectorObjectScaleAt(entity, time)
			if err != nil {
				t.Fatal(err)
			}
			objectSamples = append(objectSamples, map[string]any{"id": id, "time": time, "position": actual, "quaternion": q, "scale": scale})
		}
	}
	output, err := json.Marshal(map[string]any{"scene": saved, "samples": samples, "objectSamples": objectSamples})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path+".agent.json", output, 0600); err != nil {
		t.Fatal(err)
	}
}
