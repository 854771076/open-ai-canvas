package app

import (
	"encoding/json"
	"testing"
	"yingce/backend/internal/model"
)

func TestProductionPreviewStartIsIdempotentAndOwnerScoped(t *testing.T) {
	t.Setenv("CANVAS_PRODUCTION_ENABLED", "true")
	s, fake := newDramaTestService(t)
	if err := fake.db.Model(&model.User{}).Where("id = ?", "usr-drama").Update("status", "active").Error; err != nil {
		t.Fatal(err)
	}
	if err := fake.db.Create(&model.User{ID: "someone", Username: "another-production-user", Status: model.UserStatusActive}).Error; err != nil {
		t.Fatal(err)
	}
	p := &ProductionPrincipal{UserID: "usr-drama"}
	req := ProductionPreviewRequest{Request: CreateDramaRequest{Name: "自动生产", Chapters: []DramaChapterInput{{Title: "第一集", Text: "两人在站台重逢。"}}, Settings: DramaSettings{Models: fakeDramaModels}, BudgetMicrocredits: 1000000}, Limits: ProductionLimits{BudgetMicrocredits: 1000000, MaxTasks: 100, MaxVideoSeconds: 300}}
	preview, err := s.PreviewProduction(p, req)
	if err != nil {
		t.Fatal(err)
	}
	start := ProductionStartRequest{PreviewID: preview.ID, IdempotencyKey: "start-one", Digest: preview.Digest}
	first, err := s.StartProduction(p, start)
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.StartProduction(p, start)
	if err != nil || second.ID != first.ID || second.ProjectID != first.ProjectID {
		t.Fatalf("重复启动必须返回原运行：%+v %v", second, err)
	}
	if _, err = s.GetProduction(&ProductionPrincipal{UserID: "someone"}, first.ID); err == nil {
		t.Fatal("不得读取他人生产")
	}
	changed := start
	changed.Digest = "changed"
	if _, err = s.StartProduction(p, changed); err == nil {
		t.Fatal("同键不同参数必须冲突")
	}
	raw, _ := json.Marshal(first)
	if len(raw) == 0 {
		t.Fatal("运行应可序列化")
	}
}
