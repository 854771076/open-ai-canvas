package app

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

// 本站旧流程也会自动合成；隔离新合成器测试时，在段视频就绪后停止推进旧流程。
func runProductionFixtureUntilRender(t *testing.T, svc *Service, projectID string) {
	t.Helper()
	for i := 0; i < 24; i++ {
		episodes, err := svc.repo.DramaEpisodes(projectID)
		if err != nil {
			t.Fatal(err)
		}
		ready := len(episodes) > 0
		for _, episode := range episodes {
			ready = ready && episode.Stage == model.DramaEpisodeRender
		}
		if ready {
			return
		}
		runDramaTicks(t, svc, projectID, 1)
	}
	t.Fatal("夹具未能到达视频就绪、尚未合成的阶段")
}

func TestProductionRenderDeliversReadyEpisodeAndKeepsRevision(t *testing.T) {
	requireFFmpegTools(t)
	svc, fake := newDramaTestService(t)
	svc.dataDir = t.TempDir()
	projectID := createTestDrama(t, svc, DramaReviewAuto).Project.ID
	runProductionFixtureUntilRender(t, svc, projectID)
	summary, err := svc.DramaSummary("usr-drama", projectID)
	if err != nil {
		t.Fatal(err)
	}
	resource := seedLocalVideoResource(t, svc, "usr-drama", 64, 96, nil)
	production, err := svc.repo.DramaProduction(projectID)
	if err != nil {
		t.Fatal(err)
	}
	project, err := svc.repo.ProjectForUser("usr-drama", projectID)
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range summary.Episodes {
		episode, err := svc.repo.DramaEpisode(projectID, row.ID)
		if err != nil {
			t.Fatal(err)
		}
		if episode.Stage != model.DramaEpisodeRender {
			t.Fatalf("episode not ready: %+v", episode)
		}
		if err := fake.db.Model(&model.DramaSegment{}).Where("episode_id = ?", episode.ID).Updates(map[string]any{"video_resource_id": resource.ID, "video_content_duration_ms": 300, "video_seconds": 1}).Error; err != nil {
			t.Fatal(err)
		}
		run := &dramaRun{s: svc, production: production, project: project, settings: parseDramaSettings(production.SettingsJSON)}
		if err := run.enqueueProductionRender(episode); err != nil {
			t.Fatal(err)
		}
		if err := run.enqueueProductionRender(episode); err != nil || len(run.newJobs) != 1 {
			t.Fatalf("duplicate render queued: %d %v", len(run.newJobs), err)
		}
		if err := svc.repo.CreateDramaJobs(run.newJobs); err != nil {
			t.Fatal(err)
		}
		job := &run.newJobs[0]
		if row.Number == 1 {
			if err := fake.db.Model(&model.DramaJob{}).Where("id = ?", job.ID).Update("status", model.DramaJobCanceled).Error; err != nil {
				t.Fatal(err)
			}
			if _, _, err := run.submitProductionRender(job); !errors.Is(err, repository.ErrDramaJobChanged) {
				t.Fatalf("cancellation not honored: %v", err)
			}
			var orphanCount int64
			if err := fake.db.Model(&model.Task{}).Where("type = ?", model.TaskTypeTimelineRender).Count(&orphanCount).Error; err != nil || orphanCount != 0 {
				t.Fatalf("orphan task after rollback: %d %v", orphanCount, err)
			}
			if err := fake.db.Model(&model.DramaJob{}).Where("id = ?", job.ID).Update("status", model.DramaJobQueued).Error; err != nil {
				t.Fatal(err)
			}
		}
		task, skip, err := run.submitProductionRender(job)
		if err != nil || skip {
			t.Fatalf("submit render: %v, skip=%v", err, skip)
		}
		if job.TaskID != task.ID || job.Status != model.DramaJobRunning {
			t.Fatalf("task not atomically bound: %+v", job)
		}
		if err := fake.db.First(task, "id = ?", task.ID).Error; err != nil {
			t.Fatal(err)
		}
		var input timelineRenderInput
		if err := json.Unmarshal([]byte(task.InputJSON), &input); err != nil || len(input.Timeline.Clips) == 0 {
			t.Fatalf("missing ordered snapshot: %+v %v", input, err)
		}
		for i, clip := range input.Timeline.Clips {
			if clip.StartMs != int64(i)*300 || clip.DurationMs != 300 {
				t.Fatalf("timeline order invalid: %+v", input.Timeline.Clips)
			}
		}
		if err := fake.db.Model(task).Update("status", model.TaskStatusRunning).Error; err != nil {
			t.Fatal(err)
		}
		task.Status = model.TaskStatusRunning
		if err := newTaskWorkerCoordinator(svc).processTimelineRender(task, context.Background()); err != nil {
			t.Fatal(err)
		}
		if err := fake.db.First(task, "id = ?", task.ID).Error; err != nil || task.Status != model.TaskStatusSucceeded {
			t.Fatalf("render failed: %+v %v", task, err)
		}
		if err := run.applyRender(job, task); err != nil {
			t.Fatal(err)
		}
		completed, err := svc.repo.DramaEpisode(projectID, episode.ID)
		if err != nil || completed.Stage != model.DramaEpisodeDone || completed.FinalResourceID == "" {
			t.Fatalf("final not delivered: %+v %v", completed, err)
		}
		out, reader, err := svc.OpenResource("usr-drama", completed.FinalResourceID)
		if err != nil {
			t.Fatal(err)
		}
		reader.Close()
		info, err := svc.probeStoredResourceMedia(context.Background(), out)
		if err != nil || info.DurationMs != completed.DurationMs || info.Width != 1080 || info.Height != 1920 {
			t.Fatalf("invalid real output: %+v %v", info, err)
		}
		// 旧任务晚到仅保留产物历史，不能覆盖用户已修订的集。
		if err := fake.db.Model(&model.DramaEpisode{}).Where("id = ?", episode.ID).Updates(map[string]any{"revision": episode.Revision + 1, "final_resource_id": "new-final"}).Error; err != nil {
			t.Fatal(err)
		}
		if err := run.applyRender(job, task); err != nil {
			t.Fatal(err)
		}
		newer, _ := svc.repo.DramaEpisode(projectID, episode.ID)
		if newer.FinalResourceID != "new-final" {
			t.Fatal("late output overwrote revision")
		}
	}
}

func TestProductionRenderRejectsUnusableSegmentsAndDoesNotLoop(t *testing.T) {
	requireFFmpegTools(t)
	svc, fake := newDramaTestService(t)
	svc.dataDir = t.TempDir()
	projectID := createTestDrama(t, svc, DramaReviewAuto).Project.ID
	runProductionFixtureUntilRender(t, svc, projectID)
	summary, _ := svc.DramaSummary("usr-drama", projectID)
	episode, err := svc.repo.DramaEpisode(projectID, summary.Episodes[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	production, _ := svc.repo.DramaProduction(projectID)
	project, _ := svc.repo.ProjectForUser("usr-drama", projectID)
	resource := seedLocalVideoResource(t, svc, "usr-drama", 64, 96, nil)
	run := &dramaRun{s: svc, production: production, project: project, settings: parseDramaSettings(production.SettingsJSON)}
	for _, tc := range []struct {
		name, owner, status, mime string
		duration                  int64
	}{
		{"short", "usr-drama", string(model.ResourceStatusReady), "video/mp4", 5000},
		{"foreign", "other", string(model.ResourceStatusReady), "video/mp4", 300},
		{"not-ready", "usr-drama", "pending", "video/mp4", 300},
		{"not-video", "usr-drama", string(model.ResourceStatusReady), "audio/mp4", 300},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := fake.db.Model(resource).Updates(map[string]any{"user_id": tc.owner, "status": tc.status, "mime_type": tc.mime}).Error; err != nil {
				t.Fatal(err)
			}
			if err := fake.db.Model(&model.DramaSegment{}).Where("episode_id = ?", episode.ID).Updates(map[string]any{"video_resource_id": resource.ID, "video_content_duration_ms": tc.duration}).Error; err != nil {
				t.Fatal(err)
			}
			if _, err := run.productionRenderTimeline(episode); err == nil {
				t.Fatal("accepted invalid segment")
			}
		})
	}
	if err := run.enqueueProductionRender(episode); err != nil {
		t.Fatal(err)
	}
	if err := svc.repo.CreateDramaJobs(run.newJobs); err != nil {
		t.Fatal(err)
	}
	if err := run.failJob(&run.newJobs[0], "资源不可用"); err != nil {
		t.Fatal(err)
	}
	episode.Error = ""
	run.active, run.newJobs = nil, nil
	if err := run.enqueueProductionRender(episode); err != nil || len(run.newJobs) != 0 {
		t.Fatalf("failed render requeued: %v %+v", err, run.newJobs)
	}
}

func TestProductionRenderUsesActualDurationForUntrimmedSegments(t *testing.T) {
	requireFFmpegTools(t)
	svc, fake := newDramaTestService(t)
	svc.dataDir = t.TempDir()
	projectID := createTestDrama(t, svc, DramaReviewAuto).Project.ID
	runProductionFixtureUntilRender(t, svc, projectID)
	summary, err := svc.DramaSummary("usr-drama", projectID)
	if err != nil {
		t.Fatal(err)
	}
	episode, err := svc.repo.DramaEpisode(projectID, summary.Episodes[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	resource := seedLocalVideoResource(t, svc, "usr-drama", 64, 96, nil)
	videoPath := filepath.Join(svc.dataDir, "resources", filepath.FromSlash(resource.ObjectKey))
	if output, err := exec.Command("ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=64x96:r=25", "-t", "0.4", "-c:v", "libx264", "-pix_fmt", "yuv420p", videoPath).CombinedOutput(); err != nil {
		t.Fatalf("生成非整秒视频失败：%v %s", err, output)
	}
	info, err := svc.probeStoredResourceMedia(context.Background(), resource)
	if err != nil || info.DurationMs <= 300 || info.DurationMs%1000 == 0 {
		t.Fatalf("夹具需要非整秒视频：%+v %v", info, err)
	}
	production, _ := svc.repo.DramaProduction(projectID)
	project, _ := svc.repo.ProjectForUser("usr-drama", projectID)
	run := &dramaRun{s: svc, production: production, project: project, settings: parseDramaSettings(production.SettingsJSON)}
	for _, contentMs := range []int64{0, 300} {
		if err := fake.db.Model(&model.DramaSegment{}).Where("episode_id = ?", episode.ID).Updates(map[string]any{
			"video_resource_id": resource.ID, "video_content_duration_ms": contentMs,
			"video_seconds": (info.DurationMs + 999) / 1000,
		}).Error; err != nil {
			t.Fatal(err)
		}
		timeline, err := run.productionRenderTimeline(episode)
		if err != nil {
			t.Fatalf("内容时长 %dms 不应被向上取整的展示秒数拒绝：%v", contentMs, err)
		}
		want := contentMs
		if want == 0 {
			want = info.DurationMs
		}
		if len(timeline.Clips) == 0 || timeline.DurationMs != int64(len(timeline.Clips))*want {
			t.Fatalf("合成总时长不符合实际素材：%+v，期望每段 %dms", timeline, want)
		}
		for i, clip := range timeline.Clips {
			if clip.StartMs != int64(i)*want || clip.DurationMs != want || clip.SourceDurationMs != info.DurationMs {
				t.Fatalf("内容时长 %dms 的片段时序错误：%+v", contentMs, clip)
			}
		}
	}
}

func TestProductionRenderCapabilityRejectsNonExecutable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ffmpeg")
	if err := os.WriteFile(path, []byte("invalid"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(renderFfmpegEnv, path)
	if err := ProductionRenderReady(); err == nil || !strings.Contains(err.Error(), "依赖") {
		t.Fatalf("invalid executable accepted: %v", err)
	}
}

func TestProductionRenderCapabilityRequiresFFprobe(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "ffmpeg")
	if err := os.WriteFile(path, []byte("#!/bin/sh\nexit 0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv(renderFfmpegEnv, path)
	t.Setenv("PATH", dir)
	ready, reason := ProductionRenderCapability()
	if ready || !strings.Contains(reason, "ffprobe") {
		t.Fatalf("missing ffprobe accepted: %v %q", ready, reason)
	}
}

func TestProductionRenderRejectsInvalidActualOutput(t *testing.T) {
	requireFFmpegTools(t)
	for _, kind := range []string{"wrong-size", "short-output", "not-media"} {
		t.Run(kind, func(t *testing.T) {
			svc, db := newTimelineTaskTestService(t)
			svc.dataDir = t.TempDir()
			source := seedLocalVideoResource(t, svc, "usr-render-test", 64, 96, nil)
			output := filepath.Join(svc.dataDir, "resources", filepath.FromSlash(source.ObjectKey))
			if kind == "not-media" {
				output = filepath.Join(t.TempDir(), "broken.mp4")
				if err := os.WriteFile(output, []byte("broken media"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			fakeFFmpeg := filepath.Join(t.TempDir(), "ffmpeg")
			// 替身只替换编码进程，产物仍经过真实 ffprobe 与数据库终态路径。
			if err := os.WriteFile(fakeFFmpeg, []byte("#!/bin/sh\nfor last do :; done\ncp \"$CANVAS_TEST_RENDER_OUTPUT\" \"$last\"\n"), 0700); err != nil {
				t.Fatal(err)
			}
			t.Setenv(renderFfmpegEnv, fakeFFmpeg)
			t.Setenv("CANVAS_TEST_RENDER_OUTPUT", output)
			project := renderTestProject("resource:" + source.ID)
			if kind == "short-output" {
				project.Width, project.Height = 64, 96
			}
			task := seedRunningRenderTask(t, db, renderInputJSON(t, project))
			if err := newTaskWorkerCoordinator(svc).processTimelineRender(task, context.Background()); err != nil {
				t.Fatal(err)
			}
			if err := db.First(task, "id = ?", task.ID).Error; err != nil {
				t.Fatal(err)
			}
			if task.Status != model.TaskStatusFailed || task.Stage != "成片校验失败" || task.ResultJSON != "" {
				t.Fatalf("invalid output delivered: %+v", task)
			}
		})
	}
}
