package app

import (
	"encoding/json"
	"os"
	"testing"
)

// 接收真实画布中的人工布景与光影修改，通过正式存储工具局部续改。
func TestCloudAgentDirectorWorldLightingRoundTrip(t *testing.T) {
	path := os.Getenv("DIRECTOR_WORLD_LIGHTING_CONTRACT_PATH")
	if path == "" {
		t.Skip("由真实Chrome提供布景与光影工程")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var input struct {
		Scene   map[string]any `json:"scene"`
		WallID  string         `json:"wallId"`
		LightID string         `json:"lightId"`
	}
	if err = json.Unmarshal(raw, &input); err != nil {
		t.Fatal(err)
	}
	document, state, err := cloudAgentPrevisDirectorContext(input.Scene)
	if err != nil {
		t.Fatal(err)
	}
	wall := cloudAgentPrevisFindByID(creationMaps(state["entities"]), input.WallID)
	params := previsMapSafe(previsMapSafe(wall["worldAsset"])["params"])
	if params["material"] != "wood" {
		t.Fatal("缺少人工选择的木材质")
	}
	beforeParams := map[string]any{}
	for key, value := range params {
		beforeParams[key] = value
	}
	other := creationHash(creationMaps(document["scenes"])[1])
	s, canvas := previsMutationFixture(t)
	payload, _ := json.Marshal(map[string]any{"nodes": []any{}, "connections": []any{}, "previsScenes": []any{input.Scene}})
	canvas.PayloadJSON = string(payload)
	if err = s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		t.Fatal(err)
	}
	args := map[string]any{"sceneId": input.Scene["id"], "snapshotHash": creationHash(input.Scene), "operations": []any{
		map[string]any{"type": "world_update", "id": input.Scene["id"], "timeOfDay": 16.0, "weather": "storm"},
		map[string]any{"type": "object_update", "id": input.WallID, "params": map[string]any{"height": 6.0}},
		map[string]any{"type": "light_update", "id": input.LightID, "intensity": 20.0},
	}}
	if _, err = applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "world-lighting-handoff", "previs_apply_patch", args), policy); err != nil {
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
	changed := previsMapSafe(previsMapSafe(cloudAgentPrevisFindByID(creationMaps(savedState["entities"]), input.WallID)["worldAsset"])["params"])
	for key, value := range beforeParams {
		if key != "height" && creationHash(changed[key]) != creationHash(value) {
			t.Fatalf("Agent覆盖人工参数:%s", key)
		}
	}
	if changed["height"] != 6.0 || creationHash(creationMaps(savedDocument["scenes"])[1]) != other {
		t.Fatal("高度修改或戏段隔离失败")
	}
	if _, err = applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "world-lighting-stale", "previs_apply_patch", args), policy); err == nil {
		t.Fatal("过期快照未拒绝")
	}
	out, _ := json.Marshal(saved)
	if err = os.WriteFile(path+".agent.json", out, 0600); err != nil {
		t.Fatal(err)
	}
}
