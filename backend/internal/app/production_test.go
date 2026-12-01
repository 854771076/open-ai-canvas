package app

import (
	"encoding/json"
	"testing"
	"yingce/backend/internal/model"
)

func TestProductionAutomaticDraftSavesAndStartsOriginalProject(t *testing.T) {
	t.Setenv("CANVAS_PRODUCTION_ENABLED", "true")
	s, f := newDramaTestService(t)
	if err := f.db.Model(&model.User{}).Where("id = ?", "usr-drama").Update("status", "active").Error; err != nil {
		t.Fatal(err)
	}
	p := &ProductionPrincipal{UserID: "usr-drama"}
	req := CreateDramaRequest{Name: "自动成片草稿", Chapters: []DramaChapterInput{{Title: "第一章", Text: "雨夜重逢。"}}, Settings: DramaSettings{AutomaticFinal: true, Models: fakeDramaModels, EpisodeMode: DramaEpisodeModeChapter, ChaptersPerEpisode: 1}, Draft: &DramaDraftForm{SourceText: "第一章\n雨夜重逢。"}}
	draft, err := s.CreateDrama(p.UserID, req)
	if err != nil {
		t.Fatal(err)
	}
	if draft.Production.Status != model.DramaStatusDraft {
		t.Fatal("保存不能开工")
	}
	if err = f.db.Create(&model.CanvasProject{ID: "draft-canvas", UserID: p.UserID, ProjectID: draft.Project.ID, PayloadJSON: `{"nodes":[],"connections":[]}`}).Error; err != nil {
		t.Fatal(err)
	}
	req.Draft.DestinationCanvasID = "draft-canvas"
	loaded, err := s.DramaDraft(p.UserID, draft.Project.ID)
	if err != nil || !loaded.Settings.AutomaticFinal {
		t.Fatalf("自动成片选项丢失：%+v %v", loaded, err)
	}
	if _, err = s.SetDramaRunning(p.UserID, draft.Project.ID, true); err == nil {
		t.Fatal("旧开工入口不能绕过有限授权")
	}
	previewReq := ProductionPreviewRequest{DraftProjectID: draft.Project.ID, DestinationCanvasID: "draft-canvas", Request: req, Limits: ProductionLimits{BudgetMicrocredits: 1000000, MaxTasks: 100, MaxVideoSeconds: 300}}
	preview, err := s.PreviewProduction(p, previewReq)
	if err != nil {
		t.Fatal(err)
	}
	req.Chapters[0].Text = "重新保存的原稿。"
	if _, err = s.SaveDramaDraft(p.UserID, draft.Project.ID, req); err != nil {
		t.Fatal(err)
	}
	loaded, err = s.DramaDraft(p.UserID, draft.Project.ID)
	if err != nil || loaded.Form.DestinationCanvasID != "draft-canvas" {
		t.Fatalf("重存草稿丢失画布目标：%+v %v", loaded, err)
	}
	if _, err = s.StartProduction(p, ProductionStartRequest{PreviewID: preview.ID, Digest: preview.Digest, IdempotencyKey: "stale-draft-start"}); err == nil {
		t.Fatal("旧预检不能覆盖后来保存的草稿")
	}
	preview, err = s.PreviewProduction(p, previewReq)
	if err != nil {
		t.Fatal(err)
	}
	start := ProductionStartRequest{PreviewID: preview.ID, Digest: preview.Digest, IdempotencyKey: "fresh-draft-start"}
	run, err := s.StartProduction(p, start)
	if err != nil {
		t.Fatal(err)
	}
	if run.ProjectID != draft.Project.ID {
		t.Fatal("启动草稿不应另建项目")
	}
	again, err := s.StartProduction(p, start)
	if err != nil || again.ID != run.ID {
		t.Fatalf("启动重放错误：%+v %v", again, err)
	}
	var jobs int64
	if err = f.db.Model(&model.DramaJob{}).Where("project_id = ?", run.ProjectID).Count(&jobs).Error; err != nil || jobs != 0 {
		t.Fatal("测试只授权建档，不执行上游")
	}
}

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
