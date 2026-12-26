package canvas

import (
	"encoding/json"
	"testing"

	"yingce/backend/internal/model"
)

func TestCanvasProductionDefaultsRejectInvalidWrites(t *testing.T) {
	s := newCanvasOperationTestService(t)
	if err := s.repo.Create(&model.CanvasProject{ID: "canvas", UserID: "user", PayloadJSON: `{"nodes":[],"connections":[]}`}); err != nil {
		t.Fatal(err)
	}
	for _, raw := range []string{
		`{"apiKey":"secret"}`,
		`{"maxCredits":100000}`,
		`{"image":{"options":{"durationSeconds":6}}}`,
		`{"image":{"modelSelection":{"kind":"channel","channelId":"channel"},"options":{}}}`,
		`{"image":{"options":{"count":0}}}`,
	} {
		_, err := s.ApplyUserCanvasOperations("user", "canvas", CanvasOperationsRequest{MutationID: "invalid-" + raw, Operations: []CanvasOperation{{Type: "set_field", Field: "productionDefaults", BeforeValue: json.RawMessage("null"), Value: json.RawMessage(raw)}}})
		if err == nil {
			t.Fatalf("应拒绝不合法或涉及权限的配置：%s", raw)
		}
	}
	stored, err := s.repo.CanvasProjectForUser("user", "canvas")
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	_ = json.Unmarshal([]byte(stored.PayloadJSON), &doc)
	if doc["productionDefaults"] != nil {
		t.Fatal("失败写入不应留下部分配置")
	}
}
