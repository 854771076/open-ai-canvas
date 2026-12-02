package app

import (
	"encoding/json"
	"math"
	"os"
	"testing"
)

func TestCloudAgentDirectorPreviewUsesNativeSceneAndPreservesStorage(t *testing.T) {
	s, canvas := previsMutationFixture(t)
	scene := directorAgentFixture(t)
	payload, _ := json.Marshal(map[string]any{"nodes": []any{}, "connections": []any{}, "previsScenes": []any{scene}})
	canvas.PayloadJSON = string(payload)
	if err := s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}
	args := map[string]any{"sceneId": scene["id"], "shotId": scene["activeShotId"], "duration": 0.25, "fps": 24}
	call := previsMutationCall(t, "native-preview-contract", "previs_preview", args)
	value, err := cloudAgentPrevisPreview(s.repo, "user", canvas.ID, call)
	if err != nil {
		t.Fatal(err)
	}
	result := value.(map[string]any)
	if result["execution"] != "browser_director_desk" || result["status"] != "requested" || result["renderMode"] != "clay" || result["duration"] != 0.25 || result["fps"] != 24 || result["previewRequestId"] != call.ID || len(stringValue(result["directorSourceHash"])) != 64 {
		t.Fatalf("原生预演请求没有携带实际来源和状态：%+v", result)
	}
	if _, err := cloudAgentPrevisPreview(s.repo, "other-user", canvas.ID, call); err == nil {
		t.Fatal("跨用户预演不得读取工程")
	}
	for _, patch := range []map[string]any{{"shotId": "second-shot"}, {"fps": 12}, {"duration": 60}, {"output": "unknown"}} {
		next := map[string]any{}
		for key, value := range args {
			next[key] = value
		}
		for key, value := range patch {
			next[key] = value
		}
		if _, err := cloudAgentPrevisPreview(s.repo, "user", canvas.ID, previsMutationCall(t, "invalid-preview", "previs_preview", next)); err == nil {
			t.Fatalf("非法原生预演不得提交：%+v", patch)
		}
	}
	stored, err := s.repo.CanvasProjectForUser("user", canvas.ID)
	if err != nil || stored.PayloadJSON != canvas.PayloadJSON {
		t.Fatal("只读预演请求不得写入或替换持久工程")
	}
	if path := os.Getenv("DIRECTOR_PREVIEW_CONTRACT_PATH"); path != "" {
		vectors := []any{map[string]any{"2": "two", "10": "ten", "😀": "emoji", "\ue000": "private", "text": "<>&\u2028\u2029", "negativeZero": math.Copysign(0, -1), "small": 1e-7, "large": 1e21}, scene["directorDocument"]}
		cases := []any{}
		for _, value := range vectors {
			cases = append(cases, map[string]any{"value": value, "hash": creationHash(cloudAgentDirectorPreviewSource(value))})
		}
		raw, _ := json.Marshal(map[string]any{"scene": scene, "request": result, "cases": cases})
		if err := os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
}

func TestCloudAgentDirectorPreviewHashTracksAuthorityAndIgnoresDerivedContext(t *testing.T) {
	scene := directorAgentFixture(t)
	document := previsMapSafe(scene["directorDocument"])
	before := creationHash(cloudAgentDirectorPreviewSource(document))
	creationMaps(document["scenes"])[0]["previewNodeId"] = "new-output"
	document["updatedAt"] = "new-time"
	previsMapSafe(document["previs"])["world"] = map[string]any{"timeOfDay": 18.0}
	if creationHash(cloudAgentDirectorPreviewSource(document)) != before {
		t.Fatal("产物引用和时间不应使可见内容失效")
	}
	state := previsMapSafe(creationMaps(document["scenes"])[0]["state"])
	creationMaps(state["entities"])[0]["color"] = "#001122"
	if creationHash(cloudAgentDirectorPreviewSource(document)) == before {
		t.Fatal("实体编辑必须使旧预演请求失效")
	}
}
