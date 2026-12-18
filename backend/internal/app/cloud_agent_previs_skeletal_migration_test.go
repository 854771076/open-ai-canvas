package app

import (
	"encoding/json"
	"os"
	"testing"
)

// 由真实产品提供已迁入且经人工修改的蒙皮场景，正式工具只接手骨骼轨道。
func TestCloudAgentDirectorSkeletalRoundTrip(t *testing.T) {
	path := os.Getenv("DIRECTOR_SKELETAL_CONTRACT_PATH")
	if path == "" {
		t.Skip("由真实Chrome提供骨骼迁移样本")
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
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	source := creationHash(entity["clips"])
	animation := previsMapSafe(previsMapSafe(entity["external"])["skeletalAnimation"])
	if len(creationMaps(creationMaps(animation["tracks"])[0]["keys"])) != 3 {
		t.Fatal("缺少真实人工骨骼续改")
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
	angles := []float64{.1, .2, .7}
	args := map[string]any{"sceneId": scene["id"], "snapshotHash": creationHash(scene), "operations": []any{map[string]any{"type": "director_bone_keyframe_upsert", "id": "repro-box-1", "bone": "leftUpperArm", "keyframeId": "agent-bone", "time": 1.5, "rotation": angles, "easing": "smooth"}}}
	call := previsMutationCall(t, "migrated-bone", "previs_apply_patch", args)
	if _, err = applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, call, policy); err != nil {
		t.Fatal(err)
	}
	stored, err := s.repo.CanvasProjectForUser("user", canvas.ID)
	if err != nil {
		t.Fatal(err)
	}
	data, err := creationDocument(stored.PayloadJSON)
	if err != nil {
		t.Fatal(err)
	}
	saved := creationMaps(data["previsScenes"])[0]
	savedDocument, savedState, err := cloudAgentPrevisDirectorContext(saved)
	if err != nil {
		t.Fatal(err)
	}
	if creationHash(creationMaps(savedDocument["scenes"])[1]) != other || creationHash(cloudAgentPrevisFindByID(creationMaps(savedState["entities"]), "repro-box-1")["clips"]) != source {
		t.Fatal("骨骼编辑影响了其他戏段或文件动作")
	}
	if _, err = applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "migrated-bone-stale", "previs_apply_patch", args), policy); err == nil {
		t.Fatal("过期骨骼写入必须拒绝")
	}
	q := cloudAgentDirectorQuaternion(angles)
	out, err := json.Marshal(map[string]any{"scene": saved, "rotation": q})
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(path+".agent.json", out, 0600); err != nil {
		t.Fatal(err)
	}
}
