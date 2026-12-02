package app

import (
	"encoding/json"
	"os"
	"testing"
)

// 浏览器先人工精修，再由正式 Agent 写路径接手；独立运行时由浏览器脚本提供真实样本。
func TestCloudAgentDirectorManualModelingRoundTrip(t *testing.T) {
	path := os.Getenv("DIRECTOR_MODELING_CONTRACT_PATH")
	if path == "" {
		t.Skip("通过 director-modeling-chrome-e2e.mjs 生成真实人工精修样本")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var scene map[string]any
	if err := json.Unmarshal(raw, &scene); err != nil {
		t.Fatal(err)
	}
	s, canvas := previsMutationFixture(t)
	objects := creationMaps(scene["objects"])
	sculptObject := cloudAgentPrevisFindByID(objects, "agent-sculpt-new")
	meshObject := cloudAgentPrevisFindByID(objects, "agent-mesh-new")
	if sculptObject == nil || meshObject == nil {
		t.Fatal("缺少人工精修的造型与网格")
	}
	recipe, err := cloudAgentPrevisNormalizeSculpt(sculptObject["sculpt"])
	if err != nil {
		t.Fatal(err)
	}
	part := creationMaps(recipe["parts"])[0]
	part["size"] = []any{1, 5, 1}
	mesh, err := cloudAgentPrevisNormalizeMesh(meshObject["mesh"])
	if err != nil {
		t.Fatal(err)
	}
	if len(mesh["vertices"].([][]float64)) <= 3 {
		t.Fatal("需要经过人工挤出的真实网格")
	}
	colors := mesh["colors"].([]string)
	colors[0] = "#336699"
	beforeNative := previsMapSafe(scene["directorDocument"])
	otherBefore := creationHash(creationMaps(beforeNative["scenes"])[1])
	payload, _ := json.Marshal(map[string]any{"nodes": []any{}, "connections": []any{}, "previsScenes": []any{scene}})
	canvas.PayloadJSON = string(payload)
	if err := s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}
	call := previsMutationCall(t, "manual-modeling-agent", "previs_apply_patch", map[string]any{
		"sceneId": scene["id"], "snapshotHash": creationHash(scene),
		"operations": []any{
			map[string]any{"type": "object_update", "id": "agent-sculpt-new", "sculpt": recipe},
			map[string]any{"type": "object_update", "id": "agent-mesh-new", "mesh": mesh},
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
	doc, err := creationDocument(stored.PayloadJSON)
	if err != nil {
		t.Fatal(err)
	}
	saved := creationMaps(doc["previsScenes"])[0]
	native := previsMapSafe(saved["directorDocument"])
	if creationHash(creationMaps(native["scenes"])[1]) != otherBefore {
		t.Fatal("Agent 接手精修不能修改其他戏段")
	}
	active := previsMapSafe(creationMaps(native["scenes"])[0]["state"])
	sculpt := cloudAgentPrevisFindByID(creationMaps(active["entities"]), "agent-sculpt-new")
	if stringValue(sculpt["name"]) != "人工精修造型" {
		t.Fatal("Agent 接手后丢失人工名称")
	}
	worldMesh := previsMapSafe(cloudAgentPrevisFindByID(creationMaps(active["entities"]), "agent-mesh-new")["worldAsset"])
	if previsMapSafe(worldMesh["mesh"])["colors"].([]any)[0] != "#336699" {
		t.Fatal("Agent 没有写入权威网格")
	}
	output, err := json.Marshal(saved)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path+".agent.json", output, 0600); err != nil {
		t.Fatal(err)
	}
}
