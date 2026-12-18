package app

import (
	"encoding/json"
	"math"
	"os"
	"testing"
)

// 浏览器提供原始人偶与人工续改结果，正式存储工具接手体型、姿势和规范骨骼。
func TestCloudAgentDirectorWorldActorRoundTrip(t *testing.T) {
	path := os.Getenv("DIRECTOR_WORLD_ACTOR_CONTRACT_PATH")
	if path == "" {
		t.Skip("由真实Chrome提供世界人偶迁移样本")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var scene map[string]any
	if err = json.Unmarshal(raw, &scene); err != nil {
		t.Fatal(err)
	}
	document, state, err := cloudAgentPrevisDirectorContext(scene)
	if err != nil {
		t.Fatal(err)
	}
	other := creationHash(creationMaps(document["scenes"])[1])
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "legacy-child")
	actor := previsMapSafe(entity["worldActor"])
	profile := previsMapSafe(actor["profile"])
	head := cloudAgentPrevisFindByID(creationMaps(previsMapSafe(actor["skeletalAnimation"])["tracks"]), "head")
	if profile["headRatio"] != 1.4 || len(creationMaps(head["keys"])) != 1 {
		t.Fatal("缺少真实人工体型与规范骨骼续改")
	}
	headBefore := creationHash(head)
	pathMode := entity["path"] != nil
	rotationBefore, scaleBefore := creationHash(entity["rotationAnimation"]), creationHash(entity["scaleAnimation"])
	if pathMode {
		points := creationMaps(previsMapSafe(entity["path"])["points"])
		position, _ := cloudAgentPrevisNumberVec3(points[0]["position"])
		if position[0] != -1.25 {
			t.Fatal("缺少真实人工路径续改")
		}
	}
	motionsBefore := creationMaps(actor["motions"])
	if len(motionsBefore) != 3 || motionsBefore[2]["motion"] != "nod" || motionsBefore[2]["intensity"] != 1.5 {
		t.Fatal("缺少真实人工动作续改")
	}
	motionsHash := creationHash(motionsBefore)
	others := map[string]string{}
	for _, item := range creationMaps(state["entities"]) {
		if stringValue(item["id"]) != "legacy-child" {
			others[stringValue(item["id"])] = creationHash(item)
		}
	}
	s, canvas := previsMutationFixture(t)
	payload, _ := json.Marshal(map[string]any{"nodes": []any{}, "connections": []any{}, "previsScenes": []any{scene}})
	canvas.PayloadJSON = string(payload)
	if err = s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		t.Fatal(err)
	}
	rotation := []float64{.2, -.1, .3}
	args := map[string]any{"sceneId": scene["id"], "snapshotHash": creationHash(scene), "operations": []any{
		map[string]any{"type": "world_actor_update", "id": "legacy-child", "pose": "kneel_double", "params": map[string]any{"shoulderWidth": 1.25, "accessory": "crown"}},
		map[string]any{"type": "director_bone_keyframe_upsert", "id": "legacy-child", "bone": "leftShoulder", "keyframeId": "agent-shoulder", "time": 1.0, "rotation": rotation, "easing": "smooth"},
		map[string]any{"type": "actor_motion_add", "id": "legacy-child", "motion": "wave", "keyframeId": "agent-wave", "time": .5, "duration": 1, "intensity": .8},
	}}
	if pathMode {
		args["operations"] = append(args["operations"].([]any), map[string]any{"type": "object_motion_path_set", "id": "legacy-child", "pathPoints": []any{[]any{-1.0, .2, 0.0}, []any{1.0, .2, .5}}, "duration": 3.0, "orientToPath": false, "easing": "linear", "pathSpeed": "walk"})
	}
	if actor["lift"] != nil {
		keys := creationMaps(previsMapSafe(actor["lift"])["keys"])
		if len(keys) != 3 || numberValue(cloudAgentPrevisFindByID(keys, "path-b")["value"], -1) != 1.2 {
			t.Fatal("缺少人工离地高度续改")
		}
		args["operations"] = append(args["operations"].([]any), map[string]any{"type": "actor_lift_keyframe_upsert", "id": "legacy-child", "keyframeId": "agent-lift", "time": 1.0, "lift": 2.0, "easing": "linear"})
	}
	call := previsMutationCall(t, "world-actor-roundtrip", "previs_apply_patch", args)
	if _, err = applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, call, policy); err != nil {
		t.Fatal(err)
	}
	savedCanvas, err := s.repo.CanvasProjectForUser("user", canvas.ID)
	if err != nil {
		t.Fatal(err)
	}
	stored, err := creationDocument(savedCanvas.PayloadJSON)
	if err != nil {
		t.Fatal(err)
	}
	saved := creationMaps(stored["previsScenes"])[0]
	savedDocument, savedState, err := cloudAgentPrevisDirectorContext(saved)
	if err != nil {
		t.Fatal(err)
	}
	changedEntity := cloudAgentPrevisFindByID(creationMaps(savedState["entities"]), "legacy-child")
	changed := previsMapSafe(changedEntity["worldActor"])
	if pathMode {
		position, err := cloudAgentDirectorPathPosition(previsMapSafe(changedEntity["path"]), 1.5)
		if err != nil || math.Abs(position[0]) > 1e-8 || math.Abs(position[2]-.25) > 1e-8 || creationHash(changedEntity["rotationAnimation"]) != rotationBefore || creationHash(changedEntity["scaleAnimation"]) != scaleBefore {
			t.Fatal("Agent位置走位没有保留原朝向、缩放或实际中点")
		}
	}
	motionsAfter := creationMaps(changed["motions"])
	if len(motionsAfter) != 4 || creationHash(motionsAfter[:3]) != motionsHash || motionsAfter[3]["id"] != "agent-wave" {
		t.Fatal("Agent接手改变人工动作或层叠顺序")
	}
	if previsMapSafe(changed["profile"])["headRatio"] != 1.4 || changed["pose"] != "kneel_double" || creationHash(cloudAgentPrevisFindByID(creationMaps(previsMapSafe(changed["skeletalAnimation"])["tracks"]), "head")) != headBefore {
		t.Fatal("接手体型或姿势丢失人工骨骼")
	}
	if creationHash(creationMaps(savedDocument["scenes"])[1]) != other {
		t.Fatal("世界人偶修改影响另一戏段")
	}
	for _, item := range creationMaps(savedState["entities"]) {
		if hash, ok := others[stringValue(item["id"])]; ok && creationHash(item) != hash {
			t.Fatal("世界人偶修改影响其他实体")
		}
	}
	if _, err = applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "world-actor-stale", "previs_apply_patch", args), policy); err == nil {
		t.Fatal("过期世界人偶快照必须拒绝")
	}
	out, err := json.Marshal(map[string]any{"scene": saved, "rotation": cloudAgentDirectorQuaternion(rotation)})
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(path+".agent.json", out, 0600); err != nil {
		t.Fatal(err)
	}
}
