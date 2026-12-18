package app

import (
	"context"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"yingce/backend/internal/model"
	"yingce/backend/internal/production"
)

// 保留真实预览、启动、调度、任务绑定、媒体存储和下载，仅替换收费模型上游。
func TestProductionEndToEndResumesAndDownloadsTwoRealFinals(t *testing.T) {
	requireFFmpegTools(t)
	t.Setenv("CANVAS_PRODUCTION_ENABLED", "true")
	svc, fake := newDramaTestService(t)
	svc.dataDir = t.TempDir()
	if err := fake.db.Model(&model.User{}).Where("id = ?", "usr-drama").Update("status", model.UserStatusActive).Error; err != nil {
		t.Fatal(err)
	}
	video := seedLocalVideoResource(t, svc, "usr-drama", 64, 96, nil)
	videoPath := filepath.Join(svc.dataDir, "resources", filepath.FromSlash(video.ObjectKey))
	// 真实来源覆盖夹具视频模型的最长十秒请求，成片仍按剧本内容时长裁切。
	cmd := exec.Command("ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=64x96:r=30", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", "12", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-movflags", "+faststart", videoPath)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("生成真实上游视频：%v %s", err, output)
	}
	stat, err := os.Stat(videoPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := fake.db.Model(video).Updates(map[string]any{"size": stat.Size(), "duration_ms": 12000, "width": 64, "height": 96}).Error; err != nil {
		t.Fatal(err)
	}
	upstream := func(userID string, req CreateTaskRequest, timeline *renderProject) (*model.Task, error) {
		task, err := fake.submit(userID, req, timeline)
		if err != nil || req.Type != "canvas_video" {
			return task, err
		}
		raw, err := json.Marshal(map[string]any{"mode": "video", "video": map[string]any{"resourceId": video.ID}})
		if err != nil {
			return nil, err
		}
		task.ResultJSON = string(raw)
		return task, fake.db.Model(task).Update("result_json", task.ResultJSON).Error
	}
	svc.dramaTaskHook = upstream
	p := &ProductionPrincipal{UserID: "usr-drama"}
	if _, err := svc.UpsertUserCanvasProject(p.UserID, json.RawMessage(`{"id":"production-canvas","revision":0,"title":"原画布","nodes":[{"id":"original","type":"text","position":{"x":0,"y":0},"width":360,"height":200,"metadata":{"content":"保留原稿"}}],"connections":[],"viewport":{"x":0,"y":0,"k":1}}`)); err != nil {
		t.Fatal(err)
	}
	settings := DramaSettings{Models: fakeDramaModels, ReviewMode: DramaReviewAuto, Concurrency: 16, VideoContinuity: DramaContinuityTailFrame}
	settings.EpisodeSeconds, settings.AspectRatio = 60, "16:9"
	settings.Storyboard.SegmentMode, settings.Storyboard.SegmentSeconds = production.SegmentFixed, 5
	preview, err := svc.PreviewProduction(p, ProductionPreviewRequest{
		DestinationCanvasID: "production-canvas",
		Request: CreateDramaRequest{Name: "持久化自动成片", Settings: settings, Chapters: []DramaChapterInput{
			{Title: "第一章 陨落的天才", Text: "萧炎在大厅等待。"},
			{Title: "第二章 退婚", Text: "纳兰嫣然登门退婚。"},
			{Title: "第三章 药老", Text: "戒指中的老者出现。"},
		}},
		Limits: ProductionLimits{BudgetMicrocredits: 1000000, MaxTasks: 100, MaxVideoSeconds: 300},
	})
	if err != nil || !preview.ReadyToStart {
		t.Fatalf("预览未就绪：%+v %v", preview, err)
	}
	start := ProductionStartRequest{PreviewID: preview.ID, Digest: preview.Digest, IdempotencyKey: "production-e2e-restart"}
	run, err := svc.StartProduction(p, start)
	if err != nil {
		t.Fatal(err)
	}
	restarted := false
	for tick := 0; tick < 60; tick++ {
		row, err := svc.repo.DramaProduction(run.ProjectID)
		if err != nil {
			t.Fatal(err)
		}
		if err := svc.tickDrama(row); err != nil {
			t.Fatalf("调度轮次 %d：%v", tick, err)
		}
		var pending []model.Task
		if err := fake.db.Where("project_id = ? AND type = ? AND status = ?", run.ProjectID, model.TaskTypeTimelineRender, model.TaskStatusQueued).Find(&pending).Error; err != nil {
			t.Fatal(err)
		}
		if !restarted && len(pending) > 0 {
			// 使用同一持久仓库与数据目录创建全新服务，丢弃调度工作集及其他进程内缓存。
			svc = &Service{repo: svc.repo, dataDir: svc.dataDir, dramaTaskHook: upstream, dramaTailFrameHook: svc.dramaTailFrameHook, dramaBackgroundRunner: svc.dramaBackgroundRunner}
			restarted = true
			recovered, err := svc.StartProduction(p, start)
			if err != nil || recovered.ID != run.ID || recovered.ProjectID != run.ProjectID {
				t.Fatalf("重启后未恢复原幂等运行：%+v %v", recovered, err)
			}
			continue
		}
		for i := range pending {
			task := &pending[i]
			updated := fake.db.Model(&model.Task{}).Where("id = ? AND status = ?", task.ID, model.TaskStatusQueued).Update("status", model.TaskStatusRunning)
			if updated.Error != nil || updated.RowsAffected != 1 {
				t.Fatalf("领取自动合成任务：%v rows=%d", updated.Error, updated.RowsAffected)
			}
			task.Status = model.TaskStatusRunning
			if err := newTaskWorkerCoordinator(svc).processTimelineRender(task, context.Background()); err != nil {
				t.Fatal(err)
			}
			stored, err := svc.repo.Task(task.ID)
			if err != nil || stored.Status != model.TaskStatusSucceeded {
				t.Fatalf("真实合成失败：%+v %v", stored, err)
			}
		}
		view, err := svc.GetProduction(p, run.ID)
		if err != nil {
			t.Fatal(err)
		}
		if view.Status == "completed" {
			break
		}
	}
	view, err := svc.GetProduction(p, run.ID)
	if err != nil || !restarted || view.Status != "completed" || len(view.Episodes) != 2 {
		t.Fatalf("未自动交付两集：restart=%v view=%+v err=%v", restarted, view, err)
	}
	persisted, err := svc.repo.ProductionRun(p.UserID, run.ID)
	if err != nil || persisted.Status != "completed" {
		t.Fatalf("完成状态未持久化：%+v %v", persisted, err)
	}
	var renderCount int64
	if err := fake.db.Model(&model.Task{}).Where("project_id = ? AND type = ?", run.ProjectID, model.TaskTypeTimelineRender).Count(&renderCount).Error; err != nil || renderCount != 2 {
		t.Fatalf("每集必须仅合成一次：%d %v", renderCount, err)
	}
	artifacts, err := svc.ProductionArtifacts(p, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	canvasRaw, err := svc.UserCanvasProject(p.UserID, "production-canvas")
	if err != nil {
		t.Fatal(err)
	}
	var canvas struct {
		Nodes []struct {
			ID       string         `json:"id"`
			Metadata map[string]any `json:"metadata"`
		} `json:"nodes"`
	}
	if err = json.Unmarshal(canvasRaw, &canvas); err != nil {
		t.Fatal(err)
	}
	if len(canvas.Nodes) != 3 || canvas.Nodes[0].ID != "original" || canvas.Nodes[0].Metadata["content"] != "保留原稿" {
		t.Fatalf("画布回写未保留原节点或缺少两集产物：%s", canvasRaw)
	}
	storedRun, err := svc.repo.ProductionRun(p.UserID, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err = svc.deliverProductionCanvas(storedRun); err != nil {
		t.Fatalf("回写重放失败：%v", err)
	}
	again, err := svc.UserCanvasProject(p.UserID, "production-canvas")
	if err != nil || string(again) != string(canvasRaw) {
		t.Fatal("回写重放不应新增或覆盖节点")
	}
	items, ok := artifacts["items"].([]map[string]any)
	if !ok || len(items) != 2 || artifacts["status"] != "completed" {
		t.Fatalf("交付清单不完整：%+v", artifacts)
	}
	for _, item := range items {
		resourceID, _ := item["resourceId"].(string)
		if resourceID == "" || item["stale"] != false || item["downloadUrl"] == "" {
			t.Fatalf("交付元数据无效：%+v", item)
		}
		delivery, err := svc.ProductionDownload(p, run.ID, resourceID, "")
		if err != nil || delivery.Stream == nil || delivery.Stream.Body == nil {
			t.Fatalf("无法下载成片：%+v %v", delivery, err)
		}
		path := filepath.Join(t.TempDir(), "download.mp4")
		file, err := os.Create(path)
		if err != nil {
			t.Fatal(err)
		}
		_, copyErr := io.Copy(file, delivery.Stream.Body)
		closeErr := file.Close()
		delivery.Stream.Body.Close()
		if copyErr != nil || closeErr != nil {
			t.Fatalf("下载中断：%v %v", copyErr, closeErr)
		}
		info, err := probeMediaFile(context.Background(), path)
		if err != nil || info.Width != 1920 || info.Height != 1080 || info.DurationMs <= 0 || info.DurationMs != delivery.Resource.DurationMs {
			t.Fatalf("下载结果不是有效声明规格视频：%+v %v", info, err)
		}
		hasAudio, err := probeHasAudioStream(context.Background(), path)
		if err != nil || !hasAudio {
			t.Fatalf("下载成片缺少声音：%v", err)
		}
	}
	if _, err := svc.ProductionDownload(p, run.ID, video.ID, ""); err == nil {
		t.Fatal("源视频不能冒充成片交付物下载")
	}
}
