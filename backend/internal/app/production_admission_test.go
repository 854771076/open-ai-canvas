package app

import (
	"encoding/json"
	"errors"
	"gorm.io/gorm"
	"testing"
	"yingce/backend/internal/model"
)

func TestProductionRealSubmissionKeepsDistinctTaskAndBillingIdentity(t *testing.T) {
	t.Setenv("CANVAS_PRODUCTION_ENABLED", "true")
	s, db, args := agentMediaFixture(t)
	agent, state := agentMediaRun(t, s, args, "auto")
	req, _, err := s.prepareCloudAgentMedia(agent, &state, agentMediaCall(args))
	if err != nil {
		t.Fatal(err)
	}
	projectID := req.ProjectID
	for _, row := range []any{
		&model.DramaProduction{ProjectID: projectID, UserID: agent.UserID, Status: model.DramaStatusRunning, SettingsJSON: "{}"},
		&model.ProductionRun{ID: newID(), UserID: agent.UserID, ProjectID: projectID, PreviewID: newID(), Status: "running", ConfigJSON: "{}", BudgetMicrocredits: 1000, MaxTasks: 10, MaxVideoSeconds: 100},
	} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	seen := map[string]bool{}
	for i := 0; i < 2; i++ {
		episodeID, segmentID := newID(), newID()
		if err := db.Create(&model.DramaEpisode{ID: episodeID, ProjectID: projectID, Number: i + 1}).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&model.DramaSegment{ID: segmentID, ProjectID: projectID, EpisodeID: episodeID, Revision: 1}).Error; err != nil {
			t.Fatal(err)
		}
		job := &model.DramaJob{ID: newID(), ProjectID: projectID, EpisodeID: episodeID, ShotID: segmentID, Kind: model.DramaJobSegmentVideo, Status: model.DramaJobQueued, PayloadJSON: `{"revision":1}`}
		if err := s.repo.CreateDramaJobs([]model.DramaJob{*job}); err != nil {
			t.Fatal(err)
		}
		// 保留真实创建、计费预留、额度准入和作业绑定，只不启动执行器。
		task, err := s.submitDramaTask(agent.UserID, req, job)
		if err != nil {
			t.Fatal(err)
		}
		if task.ID == "" || seen[task.ID] || job.TaskID != task.ID {
			t.Fatalf("任务身份或绑定错误：task=%q job=%q", task.ID, job.TaskID)
		}
		seen[task.ID] = true
		var order model.BillingOrder
		if err := db.First(&order, "id = ?", task.BillingOrderID).Error; err != nil || order.TaskID != task.ID {
			t.Fatalf("计费关联错误：%+v %v", order, err)
		}
		var attempt model.ProductionAttempt
		if err := db.First(&attempt, "task_id = ?", task.ID).Error; err != nil {
			t.Fatal(err)
		}
	}
}

func TestProductionReviewIsRevisionBoundAndReplays(t *testing.T) {
	s, f, run := productionAdmissionFixture(t, 100)
	p := &ProductionPrincipal{UserID: "usr-drama"}
	row, err := s.repo.DramaProduction(run.ProjectID)
	if err != nil {
		t.Fatal(err)
	}
	settings := parseDramaSettings(row.SettingsJSON)
	settings.ReviewMode = DramaReviewEvery
	config := encodeDramaSettings(settings)
	if err = f.db.Model(row).Update("settings_json", config).Error; err != nil {
		t.Fatal(err)
	}
	if err = f.db.Model(&model.ProductionRun{}).Where("id = ?", run.ID).Update("config_json", config).Error; err != nil {
		t.Fatal(err)
	}
	ep := model.DramaEpisode{ID: newID(), ProjectID: run.ProjectID, Number: 1, Stage: model.DramaEpisodeReview, Revision: 3}
	if err = f.db.Create(&ep).Error; err != nil {
		t.Fatal(err)
	}
	if err = f.db.Create(&model.DramaSegment{ID: newID(), ProjectID: run.ProjectID, EpisodeID: ep.ID, PromptStatus: model.DramaMediaReady, VideoPrompt: "雨夜重逢"}).Error; err != nil {
		t.Fatal(err)
	}
	call := func(revision int64, approved bool, key string) error {
		raw, _ := json.Marshal(map[string]any{"runId": run.ID, "episodeId": ep.ID, "revision": revision, "approved": approved, "idempotencyKey": key})
		_, err := s.CallProduction(p, "production_review", raw)
		return err
	}
	credential, err := s.CreateProductionToken(p.UserID, ProductionTokenRequest{Name: "隔离委托", Days: 1, ProductionLimits: ProductionLimits{BudgetMicrocredits: 100, MaxTasks: 2, MaxVideoSeconds: 10}})
	if err != nil {
		t.Fatal(err)
	}
	other, err := s.AuthenticateProduction(credential["token"].(string))
	if err != nil {
		t.Fatal(err)
	}
	foreign, _ := json.Marshal(map[string]any{"runId": run.ID, "episodeId": ep.ID, "revision": 3, "approved": false, "idempotencyKey": "foreign-review"})
	if _, err = s.CallProduction(other, "production_review", foreign); err == nil {
		t.Fatal("生产 Token 不能审阅其他授权启动的运行")
	}
	if err = call(2, true, "stale-review"); err == nil {
		t.Fatal("旧集版本不能批准")
	}
	if err = call(3, true, "approve-review"); err != nil {
		t.Fatal(err)
	}
	if err = call(3, true, "approve-review"); err != nil {
		t.Fatalf("批准重放必须成功：%v", err)
	}
	if err = call(3, false, "approve-review"); err == nil {
		t.Fatal("审阅同键不能更改决定")
	}
	current, err := s.repo.DramaEpisode(run.ProjectID, ep.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err = call(current.Revision, false, "reject-review"); err != nil {
		t.Fatal(err)
	}
	if err = call(current.Revision, false, "reject-review"); err != nil {
		t.Fatalf("拒绝重放必须成功：%v", err)
	}
	if _, err = s.ApproveDramaEpisode(p.UserID, run.ProjectID, ep.ID, ApproveDramaEpisodeRequest{Revision: &current.Revision}); err == nil {
		t.Fatal("旧审阅入口不能绕过暂停")
	}
}

func productionAdmissionFixture(t *testing.T, budget int64) (*Service, *fakeDramaBackend, ProductionRunView) {
	t.Helper()
	t.Setenv("CANVAS_PRODUCTION_ENABLED", "true")
	s, f := newDramaTestService(t)
	if err := f.db.Model(&model.User{}).Where("id = ?", "usr-drama").Update("status", "active").Error; err != nil {
		t.Fatal(err)
	}
	preview, err := s.PreviewProduction(&ProductionPrincipal{UserID: "usr-drama"}, ProductionPreviewRequest{Request: CreateDramaRequest{Name: "有限生产", Chapters: []DramaChapterInput{{Text: "两人在雨夜重逢。"}}, Settings: DramaSettings{Models: fakeDramaModels}}, Limits: ProductionLimits{BudgetMicrocredits: budget, MaxTasks: 2, MaxVideoSeconds: 10}})
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.StartProduction(&ProductionPrincipal{UserID: "usr-drama"}, ProductionStartRequest{PreviewID: preview.ID, Digest: preview.Digest, IdempotencyKey: "admission-test"})
	if err != nil {
		t.Fatal(err)
	}
	if err = f.db.Create(&model.CreditAccount{UserID: "usr-drama", AvailableMicrocredits: 100}).Error; err != nil {
		t.Fatal(err)
	}
	return s, f, run
}

func TestProductionAdmissionRejectsNextQuoteBeforeTaskOrDebit(t *testing.T) {
	s, f, run := productionAdmissionFixture(t, 10)
	attempt := func(cost int64) (*model.Task, error) {
		job := &model.DramaJob{ID: newID(), ProjectID: run.ProjectID, Kind: model.DramaJobBible, Status: model.DramaJobQueued}
		if err := s.repo.CreateDramaJobs([]model.DramaJob{*job}); err != nil {
			t.Fatal(err)
		}
		task := &model.Task{ID: newID(), UserID: "usr-drama", ProjectID: run.ProjectID, Type: "canvas_text", Status: model.TaskStatusQueued, InputJSON: "{}"}
		order := &model.BillingOrder{ID: newID(), TaskID: task.ID, UserID: task.UserID, IdempotencyKey: newID(), BillingMode: "fixed_request", Status: model.BillingStatusReserved, AmountMicrocredits: cost}
		_, err := s.persistDramaTask(job, task, order)
		return task, err
	}
	rejected, err := attempt(11)
	if err == nil {
		t.Fatal("单次报价大于剩余额度也必须拒绝")
	}
	if _, err = s.repo.Task(rejected.ID); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("拒绝不能留下任务：%v", err)
	}
	accepted, err := attempt(10)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.repo.Task(accepted.ID); err != nil {
		t.Fatal(err)
	}
	rejected, err = attempt(1)
	if err == nil {
		t.Fatal("累计额度已满不能继续准入")
	}
	if _, err = s.repo.Task(rejected.ID); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatal("累计拒绝留下任务")
	}
	var account model.CreditAccount
	if err = f.db.First(&account, "user_id = ?", "usr-drama").Error; err != nil {
		t.Fatal(err)
	}
	if account.AvailableMicrocredits != 90 || account.ReservedMicrocredits != 10 {
		t.Fatalf("只允许一次真实预扣：%+v", account)
	}
	current, err := s.GetProduction(&ProductionPrincipal{UserID: "usr-drama"}, run.ID)
	if err != nil || current.CommittedMicrocredits != 10 || current.TasksUsed != 1 {
		t.Fatalf("运行额度与任务准入不一致：%+v %v", current, err)
	}
}

func TestProductionPauseCannotBeBypassedAndControlReplays(t *testing.T) {
	s, _, run := productionAdmissionFixture(t, 10)
	p := &ProductionPrincipal{UserID: "usr-drama"}
	paused, err := s.ControlProduction(p, run.ID, "pause", run.Revision, "pause-one")
	if err != nil {
		t.Fatal(err)
	}
	again, err := s.ControlProduction(p, run.ID, "pause", run.Revision, "pause-one")
	if err != nil || again.Revision != paused.Revision {
		t.Fatalf("控制重放不应重复修改：%+v %v", again, err)
	}
	if _, err = s.ControlProduction(p, run.ID, "cancel", run.Revision, "pause-one"); err == nil {
		t.Fatal("同键不能更换动作")
	}
	job := &model.DramaJob{ID: newID(), ProjectID: run.ProjectID, Kind: model.DramaJobBible, Status: model.DramaJobQueued, RunWhilePaused: true}
	if err = s.repo.CreateDramaJobs([]model.DramaJob{*job}); err != nil {
		t.Fatal(err)
	}
	task := &model.Task{ID: newID(), UserID: p.UserID, ProjectID: run.ProjectID, Type: "canvas_text", Status: model.TaskStatusQueued, InputJSON: "{}"}
	if _, err = s.persistDramaTask(job, task, nil); err == nil {
		t.Fatal("RunWhilePaused 不能绕过自动运行暂停")
	}
	if _, err = s.repo.Task(task.ID); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatal("暂停准入必须回滚任务")
	}
	if _, err = s.SetDramaRunning(p.UserID, run.ProjectID, true); err == nil {
		t.Fatal("旧恢复入口不能绕过生产控制")
	}
}
