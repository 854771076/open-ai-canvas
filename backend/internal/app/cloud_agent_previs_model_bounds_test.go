package app

import (
	"encoding/json"
	"math"
	"os"
	"strings"
	"testing"
)

func TestCloudAgentPrevisModelSpatialSummary(t *testing.T) {
	object := map[string]any{
		"id": "model", "kind": "model", "storageKey": "resource:private-model", "url": "https://private.invalid/model?secret=value",
		"modelBounds": map[string]any{"min": []any{-2, 0, -0.5}, "max": []any{2, 2, 0.5}},
		"transform":   map[string]any{"position": []any{10, 5, 0}, "rotation": []any{0, 0, math.Pi / 2}, "scale": []any{-2, 3, 4}},
	}
	view := cloudAgentPrevisSpatialLayout(map[string]any{"objects": []any{object}})
	entry := view["objects"].([]map[string]any)[0]
	summary, ok := entry["modelSummary"].(map[string]any)
	if !ok || summary["basis"] != "static-rest-pose" {
		t.Fatalf("model dimensions missing: %#v", entry)
	}
	for key, want := range map[string][3]float64{"localSize": {4, 2, 1}, "worldSize": {6, 8, 4}} {
		got, valid := cloudAgentPrevisNumberVec3(summary[key])
		if !valid {
			t.Fatalf("invalid %s: %#v", key, summary[key])
		}
		for axis := range got {
			if math.Abs(got[axis]-want[axis]) > 1e-8 {
				t.Fatalf("incorrect %s: %v", key, got)
			}
		}
	}
	world := summary["worldBounds"].(map[string]any)
	low, _ := cloudAgentPrevisNumberVec3(world["min"])
	if math.Abs(low[0]-4) > 1e-8 || math.Abs(low[1]-1) > 1e-8 || math.Abs(low[2]+2) > 1e-8 {
		t.Fatalf("wrong rotated bounds: %v", low)
	}
	raw, _ := json.Marshal(summary)
	if strings.Contains(string(raw), "private") || strings.Contains(string(raw), "secret") {
		t.Fatalf("model source exposed: %s", raw)
	}
	delete(object, "modelBounds")
	if cloudAgentPrevisModelSummary(object) != nil {
		t.Fatal("missing geometry must not become default dimensions")
	}
	object["modelBounds"] = map[string]any{"min": []any{2, 0, 0}, "max": []any{-2, 2, 1}}
	if cloudAgentPrevisModelSummary(object) != nil {
		t.Fatal("invalid geometry summary accepted")
	}
	object["modelBounds"] = map[string]any{"min": []any{-2, 0, -1}, "max": []any{2, 2, 1}}
	previsMapSafe(object["transform"])["scale"] = []any{math.MaxFloat64, 1, 1}
	if cloudAgentPrevisModelSummary(object) != nil {
		t.Fatal("overflowing metadata must not break the JSON response")
	}
}

func TestCloudAgentDirectorReadModelBounds(t *testing.T) {
	s, canvas := previsMutationFixture(t)
	scene := directorAgentFixture(t)
	object := creationMaps(scene["objects"])[0]
	object["kind"], object["storageKey"] = "model", "resource:model-bounds-private"
	delete(object, "primitive")
	object["modelBounds"] = map[string]any{"min": []any{-1, 0, -0.5}, "max": []any{1, 3, 0.5}}
	document := previsMapSafe(scene["directorDocument"])
	state := previsMapSafe(creationMaps(document["scenes"])[0]["state"])
	native := cloudAgentPrevisFindByID(creationMaps(state["entities"]), stringValue(object["id"]))
	native["asset"] = "external-model"
	delete(native, "worldAsset")
	native["external"] = map[string]any{"resourceId": "canvas-model:model-bounds-private", "appearance": "original", "unitScale": 1, "orientation": []any{0, 0, 0}}
	extra := previsMapSafe(previsMapSafe(native["previs"])["extra"])
	extra["kind"], extra["modelBounds"], extra["storageKey"] = "model", object["modelBounds"], object["storageKey"]
	delete(extra, "primitive")
	document["resources"] = []any{map[string]any{"id": "canvas-model:model-bounds-private", "canvasResourceId": "model-bounds-private", "name": "测试模型", "copyright": "", "license": "", "source": ""}}
	raw, _ := json.Marshal(map[string]any{"nodes": []any{}, "connections": []any{}, "previsScenes": []any{scene}})
	canvas.PayloadJSON = string(raw)
	if err := s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}
	call := previsMutationCall(t, "read-model-size", "previs_scene_read", map[string]any{"sceneId": scene["id"], "includeTransforms": true, "objectIds": []any{object["id"]}})
	read, err := cloudAgentPrevisSceneRead(s.repo, "user", canvas.ID, call)
	if err != nil {
		t.Fatal(err)
	}
	result := previsMapSafe(read)
	view := previsMapSafe(result["scene"])
	items := creationMaps(previsMapSafe(view["spatialLayout"])["objects"])
	if result["editor"] != "director-desk-v3" || len(items) != 1 {
		t.Fatalf("native filtered model read failed: %#v", result)
	}
	summary := previsMapSafe(items[0]["modelSummary"])
	size, ok := cloudAgentPrevisNumberVec3(summary["localSize"])
	if !ok || size[1] != 3 {
		t.Fatalf("actual imported height missing: %#v", summary)
	}
	spatial, _ := json.Marshal(items)
	if strings.Contains(string(spatial), "model-bounds-private") {
		t.Fatalf("resource identity leaked in spatial summary: %s", spatial)
	}
	if _, err := cloudAgentPrevisSceneRead(s.repo, "another-user", canvas.ID, call); err == nil {
		t.Fatal("foreign canvas model metadata must remain private")
	}
}

func TestCloudAgentPrevisSculptBoundsShared(t *testing.T) {
	raw, err := os.ReadFile("testdata/previs-sculpt-bounds.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name   string
		Input  any
		Bounds map[string]any
	}
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			got, ok := cloudAgentPrevisSculptBounds(c.Input)
			if !ok {
				t.Fatal("valid recipe rejected")
			}
			a, _ := json.Marshal(got)
			b, _ := json.Marshal(c.Bounds)
			if string(a) != string(b) {
				t.Fatalf("bounds mismatch: %s %s", a, b)
			}
		})
	}
}

func TestCloudAgentPrevisModelMetadata(t *testing.T) {
	object := map[string]any{"kind": "model", "meshEditable": true, "storageKey": "model:test:mesh", "modelBounds": map[string]any{"min": []any{-1, -2, -3}, "max": []any{1, 2, 3}}}
	if err := cloudAgentPrevisValidateModelMetadata(object); err != nil {
		t.Fatal(err)
	}
	object["meshEditable"] = "yes"
	if err := cloudAgentPrevisValidateModelMetadata(object); err == nil {
		t.Fatal("invalid editable flag accepted")
	}
	object["meshEditable"] = true
	object["modelBounds"] = map[string]any{"min": []any{1, 0, 0}, "max": []any{0, 2, 3}}
	if err := cloudAgentPrevisValidateModelMetadata(object); err == nil {
		t.Fatal("reversed model bounds accepted")
	}
}

func TestCloudAgentPrevisModelGrounding(t *testing.T) {
	object := map[string]any{"modelBounds": map[string]any{"min": []any{-1, 0, -3}, "max": []any{1, 2, 3}}}
	transform := map[string]any{"position": []any{0, 0, 0}, "rotation": []any{0, 0, math.Pi / 2}, "scale": []any{-2, 1, 1}}
	cloudAgentPrevisGroundObjectTransform(object, transform)
	position, _ := cloudAgentPrevisNumberVec3(transform["position"])
	if math.Abs(position[1]-2) > 1e-8 {
		t.Fatalf("rotated negative-scale floor incorrect: %v", position)
	}
	transform["position"] = []any{0, 4, 0}
	cloudAgentPrevisGroundObjectTransform(object, transform)
	position, _ = cloudAgentPrevisNumberVec3(transform["position"])
	if position[1] != 4 {
		t.Fatal("elevated model unexpectedly dropped")
	}
}
