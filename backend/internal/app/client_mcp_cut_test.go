package app

import (
	"encoding/json"
	"reflect"
	"testing"

	"yingce/backend/internal/model"
)

func TestClientMCPCanvasCutReadEditPersonalGrantIdempotencyAndReadOnly(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	if err := db.Model(&model.User{}).Where("id = ?", "user").Update("status", model.UserStatusActive).Error; err != nil {
		t.Fatal(err)
	}
	doc := map[string]any{
		"version": float64(1),
		"nodes": []any{map[string]any{
			"id": "cut-1", "type": "cut", "title": "MCP 验收剪辑",
			"position": map[string]any{"x": float64(10), "y": float64(20)},
			"width":    float64(520), "height": float64(360),
			"metadata": map[string]any{"cut": cloudAgentCutTestDocument()},
		}},
		"connections": []any{},
	}
	rawDoc, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.CanvasProject{ID: "mcp-cut-canvas", UserID: "user", PayloadJSON: string(rawDoc)}).Error; err != nil {
		t.Fatal(err)
	}

	definitions := map[string]ClientMCPTool{}
	for _, definition := range ClientMCPTools() {
		definitions[definition.Name] = definition
	}
	for _, name := range []string{"canvas_cut_read", "canvas_cut_edit"} {
		definition, ok := definitions[name]
		if !ok || definition.Description == "" || definition.InputSchema["type"] != "object" {
			t.Fatalf("client MCP did not publish %s: %+v", name, definition)
		}
		properties, _ := definition.InputSchema["properties"].(map[string]any)
		arguments, _ := properties["arguments"].(map[string]any)
		if arguments["type"] != "object" {
			t.Fatalf("client MCP %s lacks wrapped arguments schema: %#v", name, definition.InputSchema)
		}
	}

	readWriteToken, err := s.CreateProductionToken("user", ProductionTokenRequest{Name: "MCP 剪辑读写", Days: 1, Scopes: []string{"canvas:read", "canvas:write"}, Workspaces: []ClientMCPWorkspaceRequest{{WorkspaceID: "personal", Read: true, Write: true}}})
	if err != nil {
		t.Fatal(err)
	}
	writer, err := s.AuthenticateProduction(readWriteToken["token"].(string))
	if err != nil {
		t.Fatal(err)
	}
	readOnlyToken, err := s.CreateProductionToken("user", ProductionTokenRequest{Name: "MCP 剪辑只读", Days: 1, Scopes: []string{"canvas:read"}, Workspaces: []ClientMCPWorkspaceRequest{{WorkspaceID: "personal", Read: true}}})
	if err != nil {
		t.Fatal(err)
	}
	reader, err := s.AuthenticateProduction(readOnlyToken["token"].(string))
	if err != nil {
		t.Fatal(err)
	}
	call := func(p *ProductionPrincipal, tool, key string, arguments any) (any, error) {
		t.Helper()
		body, err := json.Marshal(arguments)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(clientMCPRequest{WorkspaceID: "personal", CanvasID: "mcp-cut-canvas", IdempotencyKey: key, Arguments: body})
		if err != nil {
			t.Fatal(err)
		}
		return s.CallProduction(p, tool, raw)
	}

	readOut, err := call(reader, "canvas_cut_read", "", map[string]any{"nodeId": "cut-1"})
	if err != nil {
		t.Fatalf("MCP canvas_cut_read: %v", err)
	}
	readResult, ok := readOut.(map[string]any)
	if !ok {
		t.Fatalf("MCP read result type: %T", readOut)
	}
	hash, _ := readResult["nodeSnapshotHash"].(string)
	if hash == "" || len(creationMaps(readResult["sources"])) != 1 || len(creationMaps(readResult["clips"])) != 2 {
		t.Fatalf("unexpected MCP read result: %#v", readResult)
	}

	editArgs := map[string]any{"nodeId": "cut-1", "nodeSnapshotHash": hash, "action": "trim", "clipId": "clip-1", "inMs": 100, "outMs": 900}
	if _, err := call(reader, "canvas_cut_edit", "mcp-cut-readonly", editArgs); err == nil {
		t.Fatal("MCP canvas:read credential edited the cut timeline")
	}
	unchanged, err := s.repo.CanvasProjectForUser("user", "mcp-cut-canvas")
	if err != nil {
		t.Fatal(err)
	}
	if unchanged.PayloadJSON != string(rawDoc) {
		t.Fatal("denied MCP cut edit changed the persisted canvas")
	}

	firstOut, err := call(writer, "canvas_cut_edit", "mcp-cut-trim-0001", editArgs)
	if err != nil {
		t.Fatalf("MCP canvas_cut_edit: %v", err)
	}
	first, ok := firstOut.(map[string]any)
	if !ok || first["committed"] != true || first["action"] != "trim" {
		t.Fatalf("unexpected MCP edit receipt: %#v", firstOut)
	}
	afterFirst, err := s.repo.CanvasProjectForUser("user", "mcp-cut-canvas")
	if err != nil {
		t.Fatal(err)
	}
	if afterFirst.PayloadJSON == unchanged.PayloadJSON || afterFirst.Revision <= unchanged.Revision {
		t.Fatalf("MCP cut edit was not persisted: revision %d -> %d", unchanged.Revision, afterFirst.Revision)
	}
	persisted, err := creationDocument(afterFirst.PayloadJSON)
	if err != nil {
		t.Fatal(err)
	}
	cut := creationMaps(persisted["nodes"])[0]["metadata"].(map[string]any)["cut"].(map[string]any)
	if clip := cloudAgentCutTestClip(t, cut, "clip-1"); clip["inMs"] != float64(100) || clip["outMs"] != float64(900) {
		t.Fatalf("MCP trim was not persisted: %#v", clip)
	}

	replayOut, err := call(writer, "canvas_cut_edit", "mcp-cut-trim-0001", editArgs)
	if err != nil {
		t.Fatalf("MCP idempotent replay: %v", err)
	}
	if !reflect.DeepEqual(replayOut, first) {
		t.Fatalf("MCP replay changed receipt: first=%#v replay=%#v", first, replayOut)
	}
	afterReplay, err := s.repo.CanvasProjectForUser("user", "mcp-cut-canvas")
	if err != nil {
		t.Fatal(err)
	}
	if afterReplay.Revision != afterFirst.Revision || afterReplay.PayloadJSON != afterFirst.PayloadJSON {
		t.Fatalf("MCP replay applied the edit twice: revision %d -> %d", afterFirst.Revision, afterReplay.Revision)
	}
	var recorded int64
	if err := db.Model(&model.ClientMCPCall{}).Where("credential_id = ? AND key = ?", writer.CredentialID, "mcp-cut-trim-0001").Count(&recorded).Error; err != nil || recorded != 1 {
		t.Fatalf("MCP cut edit receipts = %d, %v", recorded, err)
	}

	readBackOut, err := call(reader, "canvas_cut_read", "", map[string]any{"nodeId": "cut-1"})
	if err != nil {
		t.Fatalf("MCP reread after edit: %v", err)
	}
	readBack := readBackOut.(map[string]any)
	if readBack["nodeSnapshotHash"] == hash {
		t.Fatal("MCP reread snapshot hash did not advance")
	}
	if clip := cloudAgentCutTestClip(t, map[string]any{"cut": map[string]any{"clips": readBack["clips"]}}, "clip-1"); clip["outMs"] != float64(900) {
		t.Fatalf("MCP reread did not return committed trim: %#v", clip)
	}
	if _, err := call(writer, "canvas_cut_edit", "mcp-cut-trim-stale", editArgs); err == nil {
		t.Fatal("MCP accepted a stale cut snapshot after the committed edit")
	}
	afterStale, err := s.repo.CanvasProjectForUser("user", "mcp-cut-canvas")
	if err != nil {
		t.Fatal(err)
	}
	if afterStale.Revision != afterFirst.Revision || afterStale.PayloadJSON != afterFirst.PayloadJSON {
		t.Fatalf("stale MCP cut edit changed the canvas: revision %d -> %d", afterFirst.Revision, afterStale.Revision)
	}
}
