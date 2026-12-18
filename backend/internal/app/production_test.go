package app

import (
	"encoding/json"
	"errors"
	"testing"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"

	"gorm.io/gorm"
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
	directStart := req
	directStart.Start = true
	if _, err = s.SaveDramaDraft(p.UserID, draft.Project.ID, directStart); err == nil {
		t.Fatal("草稿保存接口也不能直接开工")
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
	if err = s.repo.DeleteProject(p.UserID, run.ProjectID, nil); !errors.Is(err, repository.ErrProductionHistoryReferenced) {
		t.Fatalf("已授权项目不能沿用旧草稿删除检查：%v", err)
	}
	again, err := s.StartProduction(p, start)
	if err != nil || again.ID != run.ID {
		t.Fatalf("启动重放错误：%+v %v", again, err)
	}
	var jobs int64
	if err = f.db.Model(&model.DramaJob{}).Where("project_id = ?", run.ProjectID).Count(&jobs).Error; err != nil || jobs != 0 {
		t.Fatal("测试只授权建档，不执行上游")
	}
	deletableRequest := req
	deletableRequest.Name = "可删除的自动模式草稿"
	deletable, err := s.CreateDrama(p.UserID, deletableRequest)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.DeleteProject(p.UserID, deletable.Project.ID); err != nil {
		t.Fatalf("没有生产运行的草稿应可删除：%v", err)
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

func TestProductionRetryRequeuesFailedTextWithoutRepeatingSuccessfulOutputOrVideo(t *testing.T) {
	t.Setenv("CANVAS_PRODUCTION_ENABLED", "true")
	s, fake := newDramaTestService(t)
	if err := fake.db.Model(&model.User{}).Where("id = ?", "usr-drama").Update("status", model.UserStatusActive).Error; err != nil {
		t.Fatal(err)
	}
	p := &ProductionPrincipal{UserID: "usr-drama"}
	preview, err := s.PreviewProduction(p, ProductionPreviewRequest{Request: CreateDramaRequest{Name: "恢复失败文本", Chapters: []DramaChapterInput{{Text: "清晨车站。"}}, Settings: DramaSettings{Models: fakeDramaModels}}, Limits: ProductionLimits{BudgetMicrocredits: 1000000, MaxTasks: 100, MaxVideoSeconds: 300}})
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.StartProduction(p, ProductionStartRequest{PreviewID: preview.ID, Digest: preview.Digest, IdempotencyKey: "retry-failed-text-start"})
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct {
		id, kind, taskType string
		status             model.TaskStatus
	}{
		{"failed-text", model.DramaJobBible, "canvas_text", model.TaskStatusFailed},
		{"cancelled-text", model.DramaJobPlan, "canvas_text", model.TaskStatusCancelled},
		{"paid-text", model.DramaJobCastExtract, "canvas_text", model.TaskStatusSucceeded},
		{"failed-video", model.DramaJobSegmentVideo, "canvas_video", model.TaskStatusFailed},
	} {
		if err := fake.db.Create(&model.Task{ID: row.id, UserID: p.UserID, ProjectID: run.ProjectID, Type: row.taskType, Status: row.status}).Error; err != nil {
			t.Fatal(err)
		}
		if err := fake.db.Create(&model.DramaJob{ID: row.id, ProjectID: run.ProjectID, Kind: row.kind, TaskID: row.id, Status: model.DramaJobFailed, PayloadJSON: "{}", AttemptsJSON: "[]", Error: "上游失败"}).Error; err != nil {
			t.Fatal(err)
		}
	}
	view, err := s.GetProduction(p, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	view, err = s.ControlProduction(p, run.ID, "pause", view.Revision, "retry-failed-text-pause")
	if err != nil {
		t.Fatal(err)
	}
	for repeat := 0; repeat < 2; repeat++ {
		if _, err = s.ControlProduction(p, run.ID, "retry", view.Revision, "retry-failed-text-once"); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{"failed-text", "cancelled-text", "paid-text", "failed-video"} {
		var job model.DramaJob
		if err := fake.db.First(&job, "id = ?", id).Error; err != nil {
			t.Fatal(err)
		}
		if id == "failed-text" || id == "cancelled-text" {
			if job.Status != model.DramaJobQueued || job.TaskID != "" || job.AttemptsJSON != "[]" {
				t.Fatalf("失败文本未安全重排：%+v", job)
			}
		} else if job.TaskID != id {
			t.Fatalf("成功文本或视频被重新提交：%+v", job)
		}
	}
}

func TestProductionRetryBatchesTaskReadsAndPreservesOwnership(t *testing.T) {
	service, fixture := newDramaTestService(t)
	const userID, projectID = "usr-drama", "batch-retry-project"
	for _, task := range []model.Task{
		{ID: "retry", UserID: userID, ProjectID: projectID, Type: "canvas_text", Status: model.TaskStatusFailed},
		{ID: "other-project", UserID: userID, ProjectID: "another-project", Type: "canvas_text", Status: model.TaskStatusFailed},
		{ID: "other-user", UserID: "another-user", ProjectID: projectID, Type: "canvas_text", Status: model.TaskStatusFailed},
	} {
		if err := fixture.db.Create(&task).Error; err != nil {
			t.Fatal(err)
		}
	}
	createJob := func(id, taskID string) {
		t.Helper()
		job := model.DramaJob{ID: id, ProjectID: projectID, TaskID: taskID, Status: model.DramaJobFailed, AttemptsJSON: "[]"}
		if err := fixture.db.Create(&job).Error; err != nil {
			t.Fatal(err)
		}
	}
	createJob("retry-a", "retry")
	createJob("retry-b", "retry")
	createJob("project-mismatch", "other-project")
	createJob("unbound", "")
	taskReads := 0
	const callbackName = "test:production-retry-task-reads"
	query := fixture.db.Callback().Query()
	if err := query.After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		if tx.Statement.Table == "tasks" {
			taskReads++
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = query.Remove(callbackName) })
	retry := func() error {
		return service.repo.Transaction(func(repo *repository.Repository) error {
			return retryProductionFailedTextTasks(repo, userID, projectID)
		})
	}
	createJob("ownership-mismatch", "other-user")
	if err := retry(); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("cross-user task: got %v, want record not found", err)
	}
	job, err := service.repo.DramaJob(projectID, "retry-a")
	if err != nil || job.Status != model.DramaJobFailed {
		t.Fatalf("retry should roll back: job=%+v err=%v", job, err)
	}
	if err := fixture.db.Delete(&model.DramaJob{}, "id = ?", "ownership-mismatch").Error; err != nil {
		t.Fatal(err)
	}
	taskReads = 0
	if err := retry(); err != nil {
		t.Fatal(err)
	}
	if taskReads != 1 {
		t.Fatalf("read tasks %d times, want 1", taskReads)
	}
	for _, id := range []string{"retry-a", "retry-b", "project-mismatch", "unbound"} {
		job, err := service.repo.DramaJob(projectID, id)
		if err != nil {
			t.Fatal(err)
		}
		if id == "retry-a" || id == "retry-b" {
			if job.Status != model.DramaJobQueued || job.TaskID != "" {
				t.Fatalf("job was not requeued: %+v", job)
			}
		} else if job.Status != model.DramaJobFailed {
			t.Fatalf("unrelated job was requeued: %+v", job)
		}
	}
}
