package app

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"testing"
	"time"

	"gorm.io/gorm/logger"
	"yingce/backend/internal/model"
)

func TestProductionTerminalAllowsIndependentCanvasTask(t *testing.T) {
	for _, status := range []string{"running", "paused", "completed", "cancelled", "failed", "unknown", "missing"} {
		t.Run(status, func(t *testing.T) {
			s, db, args := agentMediaFixture(t)
			agent, state := agentMediaRun(t, s, args, "auto")
			req, _, err := s.prepareCloudAgentMedia(agent, &state, agentMediaCall(args))
			if err != nil {
				t.Fatal(err)
			}
			projectID := newID()
			for _, row := range []any{
				&model.Project{ID: projectID, UserID: "user", Name: "终态精修", Type: "short-drama"},
				&model.DramaProduction{ProjectID: projectID, UserID: "user", SettingsJSON: `{"automaticFinal":true}`},
			} {
				if err = db.Create(row).Error; err != nil {
					t.Fatal(err)
				}
			}
			if err = db.Model(&model.CanvasProject{}).Where("id = ?", req.ProjectID).Update("project_id", projectID).Error; err != nil {
				t.Fatal(err)
			}
			run := model.ProductionRun{ID: newID(), UserID: "user", ProjectID: projectID, PreviewID: newID(), RequestKey: newID(), Status: status, BudgetMicrocredits: 1, MaxTasks: 1, MaxVideoSeconds: 1}
			if status != "missing" {
				if err = db.Create(&run).Error; err != nil {
					t.Fatal(err)
				}
			}
			var before model.CreditAccount
			if err = db.First(&before, "user_id = ?", "user").Error; err != nil {
				t.Fatal(err)
			}
			task, err := s.CreateTask("user", req)
			terminal := status == "completed" || status == "cancelled" || status == "failed"
			if !terminal {
				var appErr *AppError
				if !errors.As(err, &appErr) || appErr.Reason != "production_managed_task" {
					t.Fatalf("未结束运行和未授权草稿不能直接生成：%v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			order, err := s.repo.BillingOrder(task.BillingOrderID)
			if err != nil || order == nil || order.UserID != "user" || order.TaskID != task.ID || order.AmountMicrocredits <= 0 {
				t.Fatalf("精修必须创建自己的计费订单：%+v %v", order, err)
			}
			var after model.CreditAccount
			if err = db.First(&after, "user_id = ?", "user").Error; err != nil {
				t.Fatal(err)
			}
			if after.AvailableMicrocredits != before.AvailableMicrocredits-order.AmountMicrocredits || after.ReservedMicrocredits != before.ReservedMicrocredits+order.AmountMicrocredits {
				t.Fatal("精修没有走普通任务预扣")
			}
			current, err := s.repo.ProductionRun("user", run.ID)
			if err != nil || current.TasksUsed != 0 || current.CommittedMicrocredits != 0 || current.Status != status {
				t.Fatalf("精修不应消耗或重开原授权：%+v %v", current, err)
			}
			var attempts int64
			if err = db.Model(&model.ProductionAttempt{}).Where("task_id = ?", task.ID).Count(&attempts).Error; err != nil || attempts != 0 {
				t.Fatal("普通精修不能绑定到原生产运行")
			}
		})
	}
}

func TestProductionLegacyPausedComposePersistsWithoutRestarting(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	projectID := newID()
	for _, row := range []any{
		&model.Project{ID: projectID, UserID: "user", Name: "暂停期间拼接", Type: "short-drama"},
		&model.DramaProduction{ProjectID: projectID, UserID: "user", Status: model.DramaStatusPaused, SettingsJSON: "{}"},
	} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	job := &model.DramaJob{ID: newID(), ProjectID: projectID, Kind: model.DramaJobCompose, Status: model.DramaJobQueued}
	if err := s.repo.CreateDramaJobs([]model.DramaJob{*job}); err != nil {
		t.Fatal(err)
	}
	task := &model.Task{ID: newID(), UserID: "user", ProjectID: projectID, Type: model.TaskTypeTimelineRender, Status: model.TaskStatusQueued, InputJSON: "{}"}
	if _, err := s.persistDramaTask(job, task, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := s.repo.Task(task.ID); err != nil {
		t.Fatal(err)
	}
	production, err := s.repo.DramaProduction(projectID)
	if err != nil || production.Status != model.DramaStatusPaused {
		t.Fatalf("手工拼接不能恢复模型生成：%+v %v", production, err)
	}
}

type productionQueryCounter struct {
	logger.Interface
	count *int
}

func TestProductionArtifactsBatchQueriesAndDownloadScope(t *testing.T) {
	s, f, run := productionAdmissionFixture(t, 100)
	p := &ProductionPrincipal{UserID: "usr-drama"}
	count := 0
	f.db.Logger = productionQueryCounter{Interface: f.db.Logger, count: &count}
	add := func(number int) {
		resource := model.Resource{ID: newID(), UserID: p.UserID, Status: model.ResourceStatusReady, MimeType: "video/mp4"}
		ep := model.DramaEpisode{ID: newID(), ProjectID: run.ProjectID, Number: number, Revision: int64(number), FinalResourceID: resource.ID, FinalStale: number%2 == 0}
		if err := f.db.Create(&resource).Error; err != nil {
			t.Fatal(err)
		}
		if err := f.db.Create(&ep).Error; err != nil {
			t.Fatal(err)
		}
	}
	measure := func(want int) (int, int) {
		count = 0
		result, err := s.ProductionArtifacts(p, run.ID)
		if err != nil {
			t.Fatal(err)
		}
		listQueries := count
		items := result["items"].([]map[string]any)
		if len(items) != want {
			t.Fatalf("交付数量错误：%d，预期%d", len(items), want)
		}
		for i, item := range items {
			if item["episodeNumber"] != i+1 || item["revision"] != int64(i+1) || item["stale"] != ((i+1)%2 == 0) {
				t.Fatalf("批量读取丢失顺序、修订或过期状态：%v", item)
			}
		}
		count = 0
		if _, err := s.ProductionDownload(p, run.ID, "not-a-final-resource", ""); err == nil {
			t.Fatal("非当前项目成片不能下载")
		}
		return listQueries, count
	}
	add(1)
	listBaseline, downloadBaseline := measure(1)
	for i := 2; i <= 100; i++ {
		add(i)
	}
	listQueries, downloadQueries := measure(100)
	if listQueries != listBaseline || downloadQueries != downloadBaseline {
		t.Fatalf("交付查询不能随分集数增长：列表%d→%d，下载%d→%d", listBaseline, listQueries, downloadBaseline, downloadQueries)
	}
	if _, err := s.ProductionArtifacts(&ProductionPrincipal{UserID: p.UserID, CredentialID: "foreign-credential"}, run.ID); err == nil {
		t.Fatal("批量交付读取不能绕过凭据范围")
	}
	if _, err := s.ProductionArtifacts(&ProductionPrincipal{UserID: "other-user"}, run.ID); err == nil {
		t.Fatal("批量交付读取不能绕过用户范围")
	}
}

func (l productionQueryCounter) Trace(ctx context.Context, begin time.Time, fc func() (string, int64), err error) {
	*l.count++
	l.Interface.Trace(ctx, begin, fc, err)
}

func TestProductionListBatchesQueriesAndMatchesDetail(t *testing.T) {
	s, f, first := productionAdmissionFixture(t, 100)
	p := &ProductionPrincipal{UserID: "usr-drama"}
	count := 0
	f.db.Logger = productionQueryCounter{Interface: f.db.Logger, count: &count}
	list, err := s.ListProductions(p)
	if err != nil || len(list) != 1 {
		t.Fatalf("初始列表：%+v %v", list, err)
	}
	baseline := count
	production, err := s.repo.DramaProduction(first.ProjectID)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 30; i++ {
		projectID := newID()
		copy := *production
		copy.ProjectID = projectID
		run := first.ProductionRun
		run.ID, run.ProjectID, run.PreviewID, run.RequestKey = newID(), projectID, newID(), newID()
		settings := parseDramaSettings(copy.SettingsJSON)
		settings.ReviewMode = DramaReviewEvery
		ep := model.DramaEpisode{ID: newID(), ProjectID: projectID, Number: 1, Stage: model.DramaEpisodeReview}
		segment := model.DramaSegment{ID: newID(), ProjectID: projectID, EpisodeID: ep.ID}
		cast := model.DramaCast{ID: newID(), ProjectID: projectID}
		switch i % 10 {
		case 0:
			copy.Status, copy.PauseReason = model.DramaStatusPaused, "等待核对"
		case 1:
			copy.Status = model.DramaStatusCompleted
		case 2:
			segment.VideoStatus = model.DramaMediaFailed
		case 3:
			ep.Approved = true
			segment.PromptStatus = model.DramaPromptConflict
		case 4:
			run.Status = "paused"
		case 5:
			run.Status = "cancelled"
		case 6:
			settings.ReviewMode = DramaReviewSample
			ep.Stage, copy.SampleApproved = model.DramaEpisodeDone, false
		case 7:
			cast.ImageStatus = model.DramaMediaFailed
		case 8:
			ep.Approved, ep.RewriteReviewRequired = true, true
		case 9:
			ep.Error = "分集准备失败"
		}
		copy.SettingsJSON = encodeDramaSettings(settings)
		order := model.BillingOrder{ID: newID(), TaskID: newID(), UserID: p.UserID, IdempotencyKey: newID(), Status: model.BillingStatusSettled, ActualAmountMicrocredits: int64(i + 1)}
		if i%3 == 0 {
			order.Status, order.AmountMicrocredits = model.BillingStatusReserved, int64(i+2)
		} else if i%3 == 1 {
			order.Status = model.BillingStatusRefunded
		}
		for _, row := range []any{
			&model.Project{ID: projectID, UserID: p.UserID, Type: "short-drama", Name: fmt.Sprintf("列表回归%d", i)},
			&copy, &run, &ep, &segment, &cast, &order,
			&model.Task{ID: order.TaskID, UserID: p.UserID, ProjectID: projectID, BillingOrderID: order.ID},
		} {
			if err = f.db.Create(row).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	count = 0
	list, err = s.ListProductions(p)
	if err != nil || len(list) != 31 {
		t.Fatalf("批量列表：%d %v", len(list), err)
	}
	if count != baseline || count > 6 {
		t.Fatalf("查询次数不应随运行数增长：1 条=%d，31 条=%d", baseline, count)
	}
	for _, item := range list {
		detail, err := s.GetProduction(p, item.ID)
		if err != nil {
			t.Fatal(err)
		}
		if item.Status != detail.Status || item.Stage != detail.Stage || item.Reason != detail.Reason || !reflect.DeepEqual(item.AllowedActions, detail.AllowedActions) || item.ChargedMicrocredits != detail.ChargedMicrocredits || item.HeldMicrocredits != detail.HeldMicrocredits {
			t.Fatalf("列表和详情状态或账单不一致：list=%+v detail=%+v", item, detail)
		}
		if len(item.Episodes) != 0 {
			t.Fatal("列表不应加载完整分集")
		}
	}
	credential, err := s.CreateProductionToken(p.UserID, ProductionTokenRequest{Name: "列表隔离", Days: 1, ProductionLimits: ProductionLimits{BudgetMicrocredits: 100, MaxTasks: 2, MaxVideoSeconds: 10}})
	if err != nil {
		t.Fatal(err)
	}
	delegated, err := s.AuthenticateProduction(credential["token"].(string))
	if err != nil {
		t.Fatal(err)
	}
	if err = f.db.Model(&model.ProductionRun{}).Where("id = ?", first.ID).Update("credential_id", delegated.CredentialID).Error; err != nil {
		t.Fatal(err)
	}
	list, err = s.ListProductions(delegated)
	if err != nil || len(list) != 1 || list[0].ID != first.ID {
		t.Fatalf("生产凭据不能列出其他授权运行：%+v %v", list, err)
	}
}
