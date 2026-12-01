package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"

	"yingce/backend/internal/model"
	"yingce/backend/internal/production"
)

// ProductionRenderReady 检查实际可执行能力，防止只找到文件却不能启动子进程。
func ProductionRenderReady() error {
	ffmpeg, err := renderFfmpegBinary()
	if err != nil {
		return err
	}
	for _, binary := range []struct{ name, path string }{{"ffmpeg", ffmpeg}, {"ffprobe", "ffprobe"}} {
		path, err := exec.LookPath(binary.path)
		if err != nil {
			return fmt.Errorf("自动成片依赖不可用：%s", binary.name)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		err = hideCommandWindow(exec.CommandContext(ctx, path, "-version")).Run()
		cancel()
		if err != nil {
			return fmt.Errorf("自动成片依赖无法执行：%s", binary.name)
		}
	}
	return nil
}

func ProductionRenderCapability() (bool, string) {
	if err := ProductionRenderReady(); err != nil {
		return false, err.Error()
	}
	return true, ""
}

type productionRenderPayload struct {
	Revision int64          `json:"revision"`
	Timeline *renderProject `json:"timeline,omitempty"`
}

func (r *dramaRun) enqueueProductionRender(e *model.DramaEpisode) error {
	if e.Stage != model.DramaEpisodeRender || e.Error != "" {
		return nil
	}
	// 失败保留原作业供显式重试；调度轮询不能把一次失败变成无上限的新尝试。
	failed, err := r.s.repo.DramaJobsByStatus(r.project.ID, model.DramaJobFailed)
	if err != nil {
		return err
	}
	for _, job := range failed {
		if job.EpisodeID != e.ID || (job.Kind != model.DramaJobRender && job.Kind != model.DramaJobCompose) {
			continue
		}
		var payload productionRenderPayload
		if json.Unmarshal([]byte(job.PayloadJSON), &payload) == nil && payload.Revision == e.Revision {
			return nil
		}
	}
	r.enqueue(model.DramaJobRender, e.ID, "", "", episodePriority(dramaRankRender, e.Number), fmt.Sprintf("第 %d 集 自动成片", e.Number), productionRenderPayload{Revision: e.Revision})
	return nil
}

func (r *dramaRun) submitProductionRender(job *model.DramaJob) (*model.Task, bool, error) {
	episode, err := r.s.repo.DramaEpisode(r.project.ID, job.EpisodeID)
	if err != nil {
		return nil, false, err
	}
	var payload productionRenderPayload
	if err := json.Unmarshal([]byte(job.PayloadJSON), &payload); err != nil {
		return nil, false, err
	}
	if episode.Stage != model.DramaEpisodeRender || episode.Revision != payload.Revision {
		return nil, true, nil
	}
	if err := ProductionRenderReady(); err != nil {
		return nil, false, err
	}
	timeline, err := r.productionRenderTimeline(episode)
	if err != nil {
		return nil, false, err
	}
	// 版本、实际媒体时长及有序资源引用随任务绑定一起入库，重启无需浏览器重建时间线。
	payload.Timeline = &timeline
	encoded, err := json.Marshal(payload)
	if err != nil {
		return nil, false, err
	}
	job.PayloadJSON = string(encoded)
	task, err := r.s.CreateTimelineRenderTask(r.project.UserID, TimelineRenderCreateRequest{prepareOnly: true, ProjectID: r.project.ID, Timeline: timeline})
	if err != nil {
		return nil, false, err
	}
	var input map[string]any
	if err := json.Unmarshal([]byte(task.InputJSON), &input); err != nil {
		return nil, false, err
	}
	input["productionRequireAudio"] = r.settings.SoundMode != production.SoundSilent
	input["metadata"] = r.metadata(job)
	encoded, err = json.Marshal(input)
	if err != nil {
		return nil, false, err
	}
	task.InputJSON = string(encoded)
	task, err = r.s.persistDramaTask(job, task, nil)
	return task, false, err
}

func (r *dramaRun) productionRenderTimeline(episode *model.DramaEpisode) (renderProject, error) {
	segments, err := r.s.repo.DramaSegments(episode.ID)
	if err != nil {
		return renderProject{}, err
	}
	if len(segments) == 0 {
		return renderProject{}, errors.New("自动成片缺少剧情段")
	}
	width, height := dramaRenderSize(r.settings.AspectRatio)
	visible := true
	timeline := renderProject{Version: 2, Width: width, Height: height, Tracks: []renderTrack{{ID: "video", Kind: "video", Visible: &visible}}}
	for _, segment := range segments {
		if segment.ProjectID != r.project.ID || segment.VideoStatus != model.DramaMediaReady || segment.VideoResourceID == "" {
			return renderProject{}, fmt.Errorf("第 %d 段视频尚未就绪", segment.SegmentIndex+1)
		}
		resource, err := r.s.repo.ResourceForUser(r.project.UserID, segment.VideoResourceID)
		if err != nil || resource == nil || resource.Status != model.ResourceStatusReady || !strings.HasPrefix(resource.MimeType, "video/") {
			return renderProject{}, fmt.Errorf("第 %d 段视频资源不可用或无权访问", segment.SegmentIndex+1)
		}
		info, err := r.s.probeStoredResourceMedia(context.Background(), resource)
		if err != nil || info.Width <= 0 || info.Height <= 0 || info.DurationMs <= 0 {
			return renderProject{}, fmt.Errorf("第 %d 段缺少有效视频轨或实际时长", segment.SegmentIndex+1)
		}
		duration := segment.VideoContentDurationMs
		if duration <= 0 {
			// 未指定裁切时使用整段素材实长；VideoSeconds 已向上取整，不能用来校验或延长原片。
			duration = info.DurationMs
		}
		if duration <= 0 || info.DurationMs+100 < duration {
			return renderProject{}, fmt.Errorf("第 %d 段实际时长 %dms 不足内容所需 %dms", segment.SegmentIndex+1, info.DurationMs, duration)
		}
		duration = min(duration, info.DurationMs)
		clip := renderClip{ID: segment.ID, Kind: "video", TrackID: "video", StartMs: timeline.DurationMs, DurationMs: duration, SourceDurationMs: info.DurationMs, Volume: 1}
		clip.DirectMedia = &struct {
			ID         string `json:"id"`
			Kind       string `json:"kind"`
			StorageKey string `json:"storageKey"`
		}{ID: segment.ID, Kind: "video", StorageKey: "resource:" + resource.ID}
		timeline.Clips = append(timeline.Clips, clip)
		timeline.DurationMs += duration
	}
	return timeline, nil
}
