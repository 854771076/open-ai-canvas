package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"gorm.io/gorm"
	"slices"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

var ProductionToolNames = []string{"production_capabilities", "production_input_create", "production_preview", "production_start", "production_get", "production_list", "production_events", "production_control", "production_review", "production_artifacts"}

// CallProduction 是 MCP 与 REST 共用的业务入口；调用主体由认证适配器构造，不取自工具参数。
func (s *Service) CallProduction(p *ProductionPrincipal, tool string, raw json.RawMessage) (any, error) {
	if !slices.Contains(ProductionToolNames, tool) {
		return s.CallClientMCP(p, tool, raw)
	}
	if err := s.requireProductionCredentialScope(p); err != nil {
		return nil, err
	}
	if len(raw) == 0 {
		raw = []byte("{}")
	}
	switch tool {
	case "production_capabilities":
		return s.ProductionCapabilities(p)
	case "production_input_create":
		var in struct {
			Name string `json:"name"`
			Text string `json:"text"`
		}
		if err := json.Unmarshal(raw, &in); err != nil {
			return nil, BadAuthRequest("输入参数无效")
		}
		return s.CreateProductionInput(p, in.Name, in.Text)
	case "production_preview":
		var in ProductionPreviewRequest
		if err := json.Unmarshal(raw, &in); err != nil {
			return nil, BadAuthRequest("预览参数无效")
		}
		return s.PreviewProduction(p, in)
	case "production_start":
		var in ProductionStartRequest
		if err := json.Unmarshal(raw, &in); err != nil {
			return nil, BadAuthRequest("启动参数无效")
		}
		return s.StartProduction(p, in)
	case "production_get":
		var in struct {
			RunID string `json:"runId"`
		}
		if err := json.Unmarshal(raw, &in); err != nil {
			return nil, BadAuthRequest("运行参数无效")
		}
		return s.GetProduction(p, in.RunID)
	case "production_list":
		items, err := s.ListProductions(p)
		return map[string]any{"items": items}, err
	case "production_control":
		var in struct {
			RunID            string `json:"runId"`
			Action           string `json:"action"`
			ExpectedRevision int64  `json:"expectedRevision"`
			IdempotencyKey   string `json:"idempotencyKey"`
		}
		if err := json.Unmarshal(raw, &in); err != nil {
			return nil, BadAuthRequest("控制参数无效")
		}
		if in.IdempotencyKey == "" {
			return nil, BadAuthRequest("控制操作需要稳定幂等键")
		}
		return s.ControlProduction(p, in.RunID, in.Action, in.ExpectedRevision, in.IdempotencyKey)
	case "production_events":
		var in struct {
			RunID string `json:"runId"`
			After int64  `json:"after"`
		}
		if err := json.Unmarshal(raw, &in); err != nil || in.After < 0 {
			return nil, BadAuthRequest("游标无效")
		}
		if _, err := s.GetProduction(p, in.RunID); err != nil {
			return nil, err
		}
		items, err := s.repo.ProductionEvents(in.RunID, in.After)
		next := in.After
		if len(items) > 0 {
			next = items[len(items)-1].ID
		}
		return map[string]any{"items": items, "nextCursor": next}, err
	case "production_review":
		var in struct {
			RunID          string `json:"runId"`
			EpisodeID      string `json:"episodeId"`
			Revision       *int64 `json:"revision"`
			Approved       *bool  `json:"approved"`
			IdempotencyKey string `json:"idempotencyKey"`
		}
		if err := json.Unmarshal(raw, &in); err != nil {
			return nil, BadAuthRequest("审阅参数无效")
		}
		if in.Approved == nil || in.Revision == nil || *in.Revision < 0 || len(in.IdempotencyKey) < 8 || len(in.IdempotencyKey) > 120 {
			return nil, BadAuthRequest("审阅需要当前集版本和 8–120 字节稳定幂等键")
		}
		if _, err := s.productionUser(p, true); err != nil {
			return nil, err
		}
		fingerprint := productionDigest([]any{"review", in.EpisodeID, *in.Revision, *in.Approved})
		err := s.repo.Transaction(func(repo *repository.Repository) error {
			if err := repo.LockProductionOwner(p.UserID); err != nil {
				return err
			}
			run, err := repo.ProductionRun(p.UserID, in.RunID)
			if err != nil {
				return err
			}
			if p.CredentialID != "" && run.CredentialID != p.CredentialID {
				return NotFound("生产运行不存在")
			}
			if prior, err := repo.ProductionCommand(run.ID, in.IdempotencyKey); err == nil {
				if prior.Fingerprint != fingerprint {
					return productionError(409, "production_idempotency_conflict", "审阅请求键不能更改参数")
				}
				return nil
			} else if !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			if run.Status != "running" {
				return productionError(409, "production_action_unavailable", "请先恢复生产再审阅")
			}
			txService := &Service{repo: repo, dataDir: s.dataDir}
			if _, err := txService.productionUser(&ProductionPrincipal{UserID: run.UserID, CredentialID: run.CredentialID}, true); err != nil {
				return err
			}
			episode, err := repo.DramaEpisode(run.ProjectID, in.EpisodeID)
			if err != nil {
				return err
			}
			if episode.Revision != *in.Revision {
				return productionError(409, "production_revision_conflict", "本集版本已变化，请重新审阅")
			}
			// 审阅结果与幂等回执同事务提交，丢失响应后可安全核对原请求。
			if *in.Approved {
				if _, err = txService.ApproveDramaEpisode(p.UserID, run.ProjectID, in.EpisodeID, ApproveDramaEpisodeRequest{Revision: in.Revision}); err != nil {
					return err
				}
			} else if err = repo.SetProductionState(run, "paused", "production_review_rejected"); err != nil {
				return err
			}
			return repo.CreateProductionCommand(run.ID, in.IdempotencyKey, fingerprint)
		})
		if err != nil {
			return nil, err
		}
		return s.GetProduction(p, in.RunID)
	case "production_artifacts":
		var in struct {
			RunID string `json:"runId"`
		}
		if err := json.Unmarshal(raw, &in); err != nil {
			return nil, BadAuthRequest("产物参数无效")
		}
		return s.ProductionArtifacts(p, in.RunID)
	default:
		return nil, NotFound("未知生产工具")
	}
}

func (s *Service) ProductionArtifacts(p *ProductionPrincipal, id string) (map[string]any, error) {
	view, err := s.GetProduction(p, id)
	if err != nil {
		return nil, err
	}
	items := []map[string]any{}
	episodes, err := s.repo.DramaEpisodeDeliveries(view.ProjectID)
	if err != nil {
		return nil, err
	}
	resourceIDs := make([]string, 0, len(episodes))
	for _, episode := range episodes {
		resourceIDs = append(resourceIDs, episode.FinalResourceID)
	}
	resources, err := s.repo.ResourcesForUserIDs(p.UserID, resourceIDs)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]model.Resource, len(resources))
	for _, resource := range resources {
		byID[resource.ID] = resource
	}
	for _, episode := range episodes {
		resource, ok := byID[episode.FinalResourceID]
		if !ok {
			return nil, gorm.ErrRecordNotFound
		}
		if resource.Status != model.ResourceStatusReady {
			continue
		}
		items = append(items, map[string]any{"episodeId": episode.ID, "episodeNumber": episode.Number, "revision": episode.Revision, "resourceId": resource.ID, "mimeType": resource.MimeType, "durationMs": resource.DurationMs, "width": resource.Width, "height": resource.Height, "stale": episode.FinalStale, "downloadUrl": fmt.Sprintf("/api/production/runs/%s/resources/%s", id, resource.ID)})
	}
	return map[string]any{"runId": id, "status": view.Status, "items": items}, nil
}

func (s *Service) ProductionDownload(p *ProductionPrincipal, runID, resourceID, rangeHeader string) (*ResourceDelivery, error) {
	if err := s.requireProductionCredentialScope(p); err != nil {
		return nil, err
	}
	v, err := s.GetProduction(p, runID)
	if err != nil {
		return nil, err
	}
	allowed, err := s.repo.HasDramaEpisodeFinalResource(v.ProjectID, resourceID)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, NotFound("资源不属于当前运行交付物")
	}
	return s.PrepareResourceDelivery(p.UserID, resourceID, ResourceAccessOptions{}, rangeHeader)
}
