package app

import (
	"encoding/json"
	"os"
	"testing"
)

func TestCloudAgentDirectorCharacterBinding(t *testing.T) {
	s, canvas := previsMutationFixture(t)
	scene := directorAgentFixture(t)
	document := previsMapSafe(scene["directorDocument"])
	otherBefore := creationHash(creationMaps(document["scenes"])[1])
	payload, _ := json.Marshal(map[string]any{
		"nodes":       []any{map[string]any{"id": "hero-card", "type": "text", "metadata": map[string]any{"workflowKind": "character", "characterAssetId": "hero-asset", "characterVersionId": "hero-v1"}}},
		"connections": []any{}, "previsScenes": []any{scene},
	})
	canvas.PayloadJSON = string(payload)
	if err := s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		t.Fatal(err)
	}
	apply := func(operations []any) error {
		t.Helper()
		stored, err := s.repo.CanvasProjectForUser("user", canvas.ID)
		if err != nil {
			t.Fatal(err)
		}
		doc, _ := creationDocument(stored.PayloadJSON)
		scene = creationMaps(doc["previsScenes"])[0]
		call := previsMutationCall(t, "native-bind", "previs_apply_patch", map[string]any{"sceneId": scene["id"], "snapshotHash": creationHash(scene), "operations": operations})
		_, err = applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, call, policy)
		return err
	}
	if err := apply([]any{map[string]any{"type": "object_add", "id": "native-hero", "kind": "actor", "characterAssetId": "hero-asset", "characterVersionId": "hero-v1", "referenceNodeId": "hero-card", "characterName": "主角"}}); err != nil {
		t.Fatal(err)
	}
	if err := apply([]any{map[string]any{"type": "object_add", "id": "native-unbound", "kind": "actor"}, map[string]any{"type": "object_update", "id": "native-unbound", "characterAssetId": "hero-asset", "characterVersionId": "hero-v1", "referenceNodeId": "hero-card", "characterName": "替身"}}); err != nil {
		t.Fatal(err)
	}
	stored, _ := s.repo.CanvasProjectForUser("user", canvas.ID)
	doc, _ := creationDocument(stored.PayloadJSON)
	scene = creationMaps(doc["previsScenes"])[0]
	document = previsMapSafe(scene["directorDocument"])
	state := previsMapSafe(creationMaps(document["scenes"])[0]["state"])
	for _, id := range []string{"native-hero", "native-unbound"} {
		actor := cloudAgentPrevisFindByID(creationMaps(state["entities"]), id)
		extra := previsMapSafe(previsMapSafe(actor["previs"])["extra"])
		projected := cloudAgentPrevisFindByID(creationMaps(scene["objects"]), id)
		if stringValue(previsMapSafe(extra["characterBinding"])["characterAssetId"]) != "hero-asset" || extra["sourceNodeId"] != "hero-card" || creationHash(previsMapSafe(extra["characterBinding"])) != creationHash(previsMapSafe(projected["characterBinding"])) {
			t.Fatalf("原生身份与读取视图不一致：%#v", actor)
		}
	}
	if creationHash(creationMaps(document["scenes"])[1]) != otherBefore {
		t.Fatal("绑定修改了其他戏段")
	}
	if path := os.Getenv("DIRECTOR_AGENT_CONTRACT_PATH"); path != "" {
		raw, _ := json.Marshal(scene)
		if err := os.WriteFile(path+".characters.json", raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	before := stored.PayloadJSON
	for _, op := range []map[string]any{
		{"type": "object_update", "id": "native-hero", "characterAssetId": "wrong-asset", "characterVersionId": "hero-v1", "referenceNodeId": "hero-card"},
		{"type": "object_update", "id": "native-hero", "characterAssetId": "hero-asset"},
		{"type": "object_update", "id": "repro-box-1", "characterAssetId": "hero-asset", "characterVersionId": "hero-v1", "referenceNodeId": "hero-card"},
	} {
		if err := apply([]any{map[string]any{"type": "object_update", "id": "native-hero", "name": "不能部分保存"}, op}); err == nil {
			t.Fatalf("错误绑定被接受：%#v", op)
		}
		after, _ := s.repo.CanvasProjectForUser("user", canvas.ID)
		if after.PayloadJSON != before {
			t.Fatal("绑定失败后仍部分写入工程")
		}
	}
}
