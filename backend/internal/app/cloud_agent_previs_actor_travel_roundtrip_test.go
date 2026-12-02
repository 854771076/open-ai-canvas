package app

import (
	"encoding/json"
	"os"
	"testing"
)

// 浏览器提供真实人工工程，使用正式审批／存储事务写入，再交还同一画布继续编辑。
func TestCloudAgentDirectorActorTravelRoundTrip(t *testing.T) {
	path := os.Getenv("DIRECTOR_AB_TRAVEL_CONTRACT_PATH")
	if path == "" {
		t.Skip("由真实画布提供A→B位移工程")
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
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "travel-sword_fly")
	position, _ := cloudAgentPrevisNumberVec3(entity["position"])
	sections := creationHash(previsMapSafe(entity["path"])["sections"])
	other := creationHash(creationMaps(document["scenes"])[1])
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
	operation := map[string]any{"type": "actor_travel", "id": "travel-sword_fly", "time": .25, "duration": 2.5, "travelStyle": "sword_fly", "height": 6.0, "pathPoints": [][]float64{{position[0], 0, 0}, {position[0] + 4, 0, 10}}}
	args := map[string]any{"sceneId": scene["id"], "snapshotHash": creationHash(scene), "operations": []any{operation}}
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "ab-travel", "previs_apply_patch", args), policy); err != nil {
		t.Fatal(err)
	}
	read := func() map[string]any {
		t.Helper()
		stored, err := s.repo.CanvasProjectForUser("user", canvas.ID)
		if err != nil {
			t.Fatal(err)
		}
		payload, err := creationDocument(stored.PayloadJSON)
		if err != nil {
			t.Fatal(err)
		}
		return creationMaps(payload["previsScenes"])[0]
	}
	saved := read()
	savedDocument, savedState, err := cloudAgentPrevisDirectorContext(saved)
	if err != nil {
		t.Fatal(err)
	}
	savedEntity := cloudAgentPrevisFindByID(creationMaps(savedState["entities"]), "travel-sword_fly")
	if creationHash(previsMapSafe(savedEntity["path"])["sections"]) != sections || creationHash(creationMaps(savedDocument["scenes"])[1]) != other {
		t.Fatal("改写了分割节奏或其他戏段")
	}
	for _, original := range creationMaps(state["entities"]) {
		if original["id"] != "travel-sword_fly" && creationHash(original) != creationHash(cloudAgentPrevisFindByID(creationMaps(savedState["entities"]), stringValue(original["id"]))) {
			t.Fatal("覆盖其他演员、布景或灯光")
		}
	}
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "ab-stale", "previs_apply_patch", args), policy); err == nil {
		t.Fatal("过期A→B快照未拒绝")
	}
	atomic := map[string]any{"sceneId": scene["id"], "snapshotHash": creationHash(saved), "operations": []any{operation, map[string]any{"type": "actor_travel", "id": "missing", "pathPoints": [][]float64{{0, 0, 1}}}}}
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "ab-atomic", "previs_apply_patch", atomic), policy); err == nil || creationHash(read()) != creationHash(saved) {
		t.Fatal("失败批次未保持原子性")
	}
	out, _ := json.Marshal(saved)
	if err := os.WriteFile(path+".agent.json", out, 0600); err != nil {
		t.Fatal(err)
	}
}
