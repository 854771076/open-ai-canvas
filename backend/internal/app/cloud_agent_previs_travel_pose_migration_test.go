package app

import (
	"encoding/json"
	"os"
	"testing"
)

// 真实浏览器提供人工高度，正式工具事务接手并验证其他轨道、戏段和快照边界。
func TestCloudAgentDirectorTravelPoseRoundTrip(t *testing.T) {
	path := os.Getenv("DIRECTOR_WORLD_TRAVEL_CONTRACT_PATH")
	if path == "" {
		t.Skip("由真实Chrome提供位移姿态工程")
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
	sword := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "travel-sword_fly")
	walk := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "travel-walk")
	swordTravel := creationMaps(previsMapSafe(sword["worldActor"])["travels"])[0]
	walkTravel := creationMaps(previsMapSafe(walk["worldActor"])["travels"])[0]
	if swordTravel["height"] != 4.0 {
		t.Fatal("缺少人工修改的御剑高度")
	}
	untouched := map[string]string{}
	for _, entity := range creationMaps(state["entities"]) {
		copy := map[string]any{}
		for key, value := range entity {
			copy[key] = value
		}
		actor := map[string]any{}
		for key, value := range previsMapSafe(entity["worldActor"]) {
			if key != "travels" || entity["id"] != "travel-sword_fly" && entity["id"] != "travel-walk" {
				actor[key] = value
			}
		}
		if entity["worldActor"] != nil {
			copy["worldActor"] = actor
		}
		untouched[stringValue(entity["id"])] = creationHash(copy)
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
	readResult, err := cloudAgentPrevisSceneRead(s.repo, "user", canvas.ID, previsMutationCall(t, "travel-read", "previs_scene_read", map[string]any{"sceneId": scene["id"], "includeTransforms": true}))
	if err != nil {
		t.Fatal(err)
	}
	wire, err := json.Marshal(readResult)
	if err != nil {
		t.Fatal(err)
	}
	var readSummary map[string]any
	if err = json.Unmarshal(wire, &readSummary); err != nil {
		t.Fatal(err)
	}
	fields := previsMapSafe(previsMapSafe(readSummary["directorCapabilities"])["patchFields"])
	if fields["director_travel_update"] == nil {
		t.Fatal("正式读取未公布位移写能力")
	}
	readSword := cloudAgentPrevisFindByID(creationMaps(previsMapSafe(readSummary["directorTimeline"])["entities"]), "travel-sword_fly")
	if creationMaps(previsMapSafe(readSword["worldActor"])["travels"])[0]["id"] != swordTravel["id"] {
		t.Fatal("正式读取缺少稳定的位移身份")
	}
	args := map[string]any{"sceneId": scene["id"], "snapshotHash": creationHash(scene), "operations": []any{
		map[string]any{"type": "director_travel_update", "id": "travel-sword_fly", "keyframeId": swordTravel["id"], "travelHeight": 6.0},
		map[string]any{"type": "director_travel_remove", "id": "travel-walk", "keyframeId": walkTravel["id"]},
		map[string]any{"type": "director_travel_add", "id": "travel-walk", "keyframeId": "agent-floating", "travelStyle": "float", "time": .25, "duration": 2.5, "travelHeight": 1.2},
	}}
	if _, err = applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "travel-handoff", "previs_apply_patch", args), policy); err != nil {
		t.Fatal(err)
	}
	read := func() map[string]any {
		t.Helper()
		canvas, err := s.repo.CanvasProjectForUser("user", canvas.ID)
		if err != nil {
			t.Fatal(err)
		}
		stored, err := creationDocument(canvas.PayloadJSON)
		if err != nil {
			t.Fatal(err)
		}
		return creationMaps(stored["previsScenes"])[0]
	}
	saved := read()
	savedDocument, savedState, err := cloudAgentPrevisDirectorContext(saved)
	if err != nil {
		t.Fatal(err)
	}
	for _, entity := range creationMaps(savedState["entities"]) {
		copy := map[string]any{}
		for key, value := range entity {
			copy[key] = value
		}
		actor := map[string]any{}
		for key, value := range previsMapSafe(entity["worldActor"]) {
			if key != "travels" || entity["id"] != "travel-sword_fly" && entity["id"] != "travel-walk" {
				actor[key] = value
			}
		}
		if entity["worldActor"] != nil {
			copy["worldActor"] = actor
		}
		if untouched[stringValue(entity["id"])] != creationHash(copy) {
			t.Fatal("位移工具覆盖其他轨道或实体")
		}
	}
	if creationHash(creationMaps(savedDocument["scenes"])[1]) != other {
		t.Fatal("位移工具改写其他戏段")
	}
	if _, err = applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "travel-stale", "previs_apply_patch", args), policy); err == nil {
		t.Fatal("过期快照未拒绝")
	}
	atomic := map[string]any{"sceneId": scene["id"], "snapshotHash": creationHash(saved), "operations": []any{
		map[string]any{"type": "director_travel_update", "id": "travel-sword_fly", "keyframeId": swordTravel["id"], "travelHeight": 9.0},
		map[string]any{"type": "director_travel_remove", "id": "travel-walk", "keyframeId": "missing"},
	}}
	if _, err = applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "travel-invalid-batch", "previs_apply_patch", atomic), policy); err == nil {
		t.Fatal("无效批次被接受")
	}
	if creationHash(read()) != creationHash(saved) {
		t.Fatal("失败批次留下部分写入")
	}
	out, _ := json.Marshal(saved)
	if err = os.WriteFile(path+".agent.json", out, 0600); err != nil {
		t.Fatal(err)
	}
}
