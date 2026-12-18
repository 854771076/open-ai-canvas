package canvas

import (
	"encoding/json"
	"errors"
	"testing"

	"yingce/backend/internal/kernel"
	"yingce/backend/internal/model"
)

func TestDirectorMissingResourceCannotBeSilentlyDetached(t *testing.T) {
	svc := newCanvasOperationTestService(t)
	raw := `{"title":"原工程","nodes":[],"connections":[],"previsScenes":[{"directorDocument":{"resources":[{"id":"canvas-model:missing-model","canvasResourceId":"missing-model"}]}}]}`
	if err := svc.repo.Create(&model.CanvasProject{ID: "director", UserID: "user", Title: "原工程", PayloadJSON: raw}); err != nil {
		t.Fatal(err)
	}
	_, err := svc.ApplyUserCanvasOperations("user", "director", CanvasOperationsRequest{MutationID: "rename", Operations: []CanvasOperation{{Type: "set_field", Field: "title", BeforeValue: json.RawMessage(`"原工程"`), Value: json.RawMessage(`"新标题"`)}}})
	var apiError *kernel.AppError
	if !errors.As(err, &apiError) || apiError.Reason != kernel.ReasonCanvasResourcesMissing {
		t.Fatalf("原生模型失效应保留工程并报告明确资源冲突，得到 %v", err)
	}
	stored, err := svc.repo.CanvasProjectForUser("user", "director")
	if err != nil {
		t.Fatal(err)
	}
	if stored.PayloadJSON != raw {
		t.Fatal("不能清除原生资源身份后把残缺工程报告为已保存")
	}
}
