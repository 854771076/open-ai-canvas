package app

import (
	"encoding/json"
	"os"
	"testing"
)

// 人工拆出的参数道具继续使用正式对象工具，不能恢复被移除的布景实例。
func TestCloudAgentDirectorExtractedLayoutHandoff(t *testing.T) {
	path := os.Getenv("DIRECTOR_LAYOUT_EXTRACTION_CONTRACT_PATH")
	if path == "" {
		t.Skip("由真实Chrome提供人工拆出结果")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var input struct {
		Scene    map[string]any `json:"scene"`
		SourceID string         `json:"sourceId"`
		PropID   string         `json:"propId"`
	}
	if err = json.Unmarshal(raw, &input); err != nil {
		t.Fatal(err)
	}
	_, state, err := cloudAgentPrevisDirectorContext(input.Scene)
	if err != nil {
		t.Fatal(err)
	}
	source := cloudAgentPrevisFindByID(creationMaps(state["entities"]), input.SourceID)
	prop := cloudAgentPrevisFindByID(creationMaps(state["entities"]), input.PropID)
	if source == nil || prop == nil || len(creationAnyList(previsMapSafe(previsMapSafe(source["worldAsset"])["layout"])["removed"])) != 1 {
		t.Fatal("缺少人工拆出的独立道具")
	}
	sourceHash, transformHash := creationHash(source), creationHash([]any{prop["position"], prop["rotation"], prop["scale"]})
	s, canvas := previsMutationFixture(t)
	payload, err := json.Marshal(map[string]any{"nodes": []any{}, "connections": []any{}, "previsScenes": []any{input.Scene}})
	if err != nil {
		t.Fatal(err)
	}
	canvas.PayloadJSON = string(payload)
	if err = s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		t.Fatal(err)
	}
	args := map[string]any{"sceneId": input.Scene["id"], "snapshotHash": creationHash(input.Scene), "operations": []any{map[string]any{"type": "object_update", "id": input.PropID, "color": "#ff8811", "variant": 6.0}}}
	if _, err = applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "extract-handoff", "previs_apply_patch", args), policy); err != nil {
		t.Fatal(err)
	}
	storedCanvas, err := s.repo.CanvasProjectForUser("user", canvas.ID)
	if err != nil {
		t.Fatal(err)
	}
	stored, err := creationDocument(storedCanvas.PayloadJSON)
	if err != nil {
		t.Fatal(err)
	}
	scene := creationMaps(stored["previsScenes"])[0]
	_, next, err := cloudAgentPrevisDirectorContext(scene)
	if err != nil {
		t.Fatal(err)
	}
	changed := cloudAgentPrevisFindByID(creationMaps(next["entities"]), input.PropID)
	if creationHash(cloudAgentPrevisFindByID(creationMaps(next["entities"]), input.SourceID)) != sourceHash || creationHash([]any{changed["position"], changed["rotation"], changed["scale"]}) != transformHash || changed["color"] != "#ff8811" || previsMapSafe(changed["worldAsset"])["variant"] != 6.0 {
		t.Fatal("Agent未保留源布景或人工摆位")
	}
	if _, err = applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "extract-stale", "previs_apply_patch", args), policy); err == nil {
		t.Fatal("过期快照未拒绝")
	}
	out, err := json.Marshal(scene)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(path+".agent.json", out, 0600); err != nil {
		t.Fatal(err)
	}
}
