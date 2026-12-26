package app

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"yingce/backend/internal/kernel"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

type ProductionPrincipal struct {
	UserID       string
	CredentialID string
}
type ProductionLimits struct {
	BudgetMicrocredits int64 `json:"budgetMicrocredits"`
	MaxTasks           int64 `json:"maxTasks"`
	MaxVideoSeconds    int64 `json:"maxVideoSeconds"`
}
type ProductionPreviewRequest struct {
	Request             CreateDramaRequest `json:"request"`
	InputID             string             `json:"inputId,omitempty"`
	Limits              ProductionLimits   `json:"limits"`
	DestinationCanvasID string             `json:"destinationCanvasId,omitempty"`
	CanvasDeliveryY     float64            `json:"canvasDeliveryY,omitempty"`
	DraftProjectID      string             `json:"draftProjectId,omitempty"`
	DraftRevision       int64              `json:"draftRevision,omitempty"`
}
type ProductionPreviewView struct {
	ID           string             `json:"previewId"`
	Digest       string             `json:"digest"`
	ReadyToStart bool               `json:"readyToStart"`
	Request      CreateDramaRequest `json:"request"`
	Limits       ProductionLimits   `json:"limits"`
	ExpiresAt    time.Time          `json:"expiresAt"`
	Estimate     DramaEstimate      `json:"estimate"`
}
type ProductionStartRequest struct {
	PreviewID      string `json:"previewId"`
	Digest         string `json:"digest"`
	IdempotencyKey string `json:"idempotencyKey"`
}
type ProductionRunView struct {
	model.ProductionRun
	RunID               string            `json:"runId"`
	Stage               string            `json:"stage"`
	Episodes            []DramaEpisodeRow `json:"episodes"`
	AllowedActions      []string          `json:"allowedActions"`
	ChargedMicrocredits int64             `json:"chargedMicrocredits"`
	HeldMicrocredits    int64             `json:"heldMicrocredits"`
}
type ProductionTokenRequest struct {
	ProductionLimits
	Name       string                      `json:"name"`
	Days       int                         `json:"days"`
	Scopes     []string                    `json:"scopes,omitempty"`
	Workspaces []ClientMCPWorkspaceRequest `json:"workspaces,omitempty"`
}

func productionError(status int, reason, message string) error {
	return &AppError{Status: status, Code: status, Reason: kernel.ErrorReason(reason), Message: message}
}
func productionDigest(v any) string {
	data, _ := json.Marshal(v)
	h := sha256.Sum256(data)
	return hex.EncodeToString(h[:])
}
func productionEnabled() bool {
	return strings.EqualFold(strings.TrimSpace(os.Getenv("CANVAS_PRODUCTION_ENABLED")), "true")
}
func (s *Service) productionUser(p *ProductionPrincipal, write bool) (*model.User, error) {
	if p == nil || p.UserID == "" {
		return nil, Unauthorized("需要生产身份")
	}
	u, err := s.repo.User(p.UserID)
	if err != nil || u.Status != model.UserStatusActive {
		return nil, Unauthorized("账号不可用")
	}
	if p.CredentialID != "" {
		c, e := s.repo.ProductionCredentialByID(p.CredentialID)
		if e != nil || c.UserID != u.ID || c.RevokedAt != nil || !c.ExpiresAt.After(time.Now()) {
			return nil, Unauthorized("生产授权已失效")
		}
		if write && !slices.Contains(productionCredentialScopes(c), "production") {
			return nil, Forbidden("凭据未授权短剧生产")
		}
	}
	if write {
		if !productionEnabled() {
			return nil, productionError(503, "production_disabled", "自动生产未启用")
		}
		if err := s.RequireFeature(FeatureShortDrama); err != nil {
			return nil, err
		}
	}
	return u, nil
}
func validateProductionLimits(l ProductionLimits) error {
	if l.BudgetMicrocredits <= 0 || l.BudgetMicrocredits > 1_000_000_000_000 || l.MaxTasks <= 0 || l.MaxTasks > 5000 || l.MaxVideoSeconds < 0 || l.MaxVideoSeconds > 36000 {
		return BadAuthRequest("需要明确的正数预算、1–5000 个任务及 0–36000 秒视频额度")
	}
	return nil
}
func (s *Service) CreateProductionToken(userID string, req ProductionTokenRequest) (map[string]any, error) {
	if err := s.validateClientMCPAuthorization(userID, &req); err != nil {
		return nil, err
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || utf8.RuneCountInString(req.Name) > 80 || req.Days < 1 || req.Days > 365 {
		return nil, BadAuthRequest("填写授权名称及 1–365 天有效期")
	}
	existing, err := s.repo.ProductionCredentials(userID)
	if err != nil {
		return nil, err
	}
	if len(existing) >= 50 {
		return nil, BadAuthRequest("生产凭据已达到 50 条上限")
	}
	secret := make([]byte, 32)
	if _, err = rand.Read(secret); err != nil {
		return nil, err
	}
	token := "psp_" + hex.EncodeToString(secret)
	hash := sha256.Sum256([]byte(token))
	now := time.Now()
	c := model.ProductionCredential{ID: newID(), UserID: userID, Name: req.Name, TokenHash: hex.EncodeToString(hash[:]), BudgetMicrocredits: req.BudgetMicrocredits, MaxTasks: req.MaxTasks, MaxVideoSeconds: req.MaxVideoSeconds, ExpiresAt: now.Add(time.Duration(req.Days) * 24 * time.Hour), CreatedAt: now, UpdatedAt: now}
	c.ScopesJSON = assistantJSON(req.Scopes)
	if err = s.repo.Transaction(func(repo *repository.Repository) error {
		if err := repo.LockProductionOwner(userID); err != nil {
			return err
		}
		items, err := repo.ProductionCredentials(userID)
		if err != nil {
			return err
		}
		if len(items) >= 50 {
			return BadAuthRequest("生产凭据已达到 50 条上限")
		}
		if err := repo.CreateProductionCredential(&c); err != nil {
			return err
		}
		return createClientMCPGrants(repo, c.ID, req.Workspaces)
	}); err != nil {
		return nil, err
	}
	return map[string]any{"credential": c, "token": token}, nil
}
func (s *Service) AuthenticateProduction(token string) (*ProductionPrincipal, error) {
	if strings.HasPrefix(token, "pspa_") {
		return s.authenticateProductionOAuth(token)
	}
	if !strings.HasPrefix(token, "psp_") || len(token) != 68 {
		return nil, Unauthorized("无效生产 Token")
	}
	hash := sha256.Sum256([]byte(token))
	c, err := s.repo.ProductionCredential(hex.EncodeToString(hash[:]))
	if err != nil {
		return nil, Unauthorized("无效生产 Token")
	}
	p := &ProductionPrincipal{UserID: c.UserID, CredentialID: c.ID}
	_, err = s.productionUser(p, false)
	return p, err
}
func (s *Service) ProductionTokens(userID string) ([]model.ProductionCredential, error) {
	if _, err := s.productionUser(&ProductionPrincipal{UserID: userID}, false); err != nil {
		return nil, err
	}
	items, err := s.repo.ProductionCredentials(userID)
	if err != nil {
		return nil, err
	}
	for i := range items {
		items[i].Scopes = productionCredentialScopes(&items[i])
		items[i].Workspaces, err = s.repo.ClientMCPGrants(items[i].ID)
		if err != nil {
			return nil, err
		}
	}
	return items, nil
}
func (s *Service) RevokeProductionToken(userID, id string) error {
	if _, err := s.productionUser(&ProductionPrincipal{UserID: userID}, false); err != nil {
		return err
	}
	return s.repo.RevokeProductionCredential(userID, id)
}

func (s *Service) PreviewProduction(p *ProductionPrincipal, req ProductionPreviewRequest) (ProductionPreviewView, error) {
	if _, err := s.productionUser(p, true); err != nil {
		return ProductionPreviewView{}, err
	}
	if err := validateProductionLimits(req.Limits); err != nil {
		return ProductionPreviewView{}, err
	}
	if req.DestinationCanvasID != "" {
		y, err := s.productionCanvasOrigin(p.UserID, req.DestinationCanvasID, req.DraftProjectID)
		if err != nil {
			return ProductionPreviewView{}, err
		}
		req.CanvasDeliveryY = y
	}
	if req.InputID != "" {
		input, err := s.repo.ProductionInput(p.UserID, req.InputID)
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ProductionPreviewView{}, NotFound("生产输入不存在")
			}
			return ProductionPreviewView{}, err
		}
		if err = json.Unmarshal([]byte(input.ChaptersJSON), &req.Request.Chapters); err != nil {
			return ProductionPreviewView{}, err
		}
		if req.Request.Name == "" {
			req.Request.Name = input.Name
		}
	}
	selected, e := dramaSelectedChapters(req.Request.SelectedChapters, len(req.Request.Chapters))
	if e != nil {
		return ProductionPreviewView{}, e
	}
	selectedCount := 0
	for _, chosen := range selected {
		if chosen {
			selectedCount++
		}
	}
	if selectedCount > 100 {
		return ProductionPreviewView{}, BadAuthRequest("自动生产首期每次最多选择 100 章，请分批制作")
	}
	req.Request.Start = true
	req.Request.BudgetMicrocredits = req.Limits.BudgetMicrocredits
	req.Request.Settings.AutomaticFinal = true
	req.Request.Settings.MediaMode = DramaMediaAuto
	if req.Request.Settings.ReviewMode == "" {
		req.Request.Settings.ReviewMode = DramaReviewAuto
	}
	if req.Request.Settings.Concurrency <= 0 {
		req.Request.Settings.Concurrency = 1
	}
	if err := ProductionRenderReady(); err != nil {
		return ProductionPreviewView{}, productionError(503, "production_render_unavailable", err.Error())
	}
	projectID := newID()
	if req.DraftProjectID != "" {
		project, draft, err := s.dramaForUser(p.UserID, req.DraftProjectID)
		if err != nil {
			return ProductionPreviewView{}, err
		}
		if draft.Status != model.DramaStatusDraft {
			return ProductionPreviewView{}, BadAuthRequest("只能从尚未开工的草稿启动生产")
		}
		projectID, req.DraftRevision = project.ID, draft.Revision
	}
	creation, err := s.prepareDramaCreation(p.UserID, projectID, req.Request)
	if err != nil {
		return ProductionPreviewView{}, err
	}
	req.Request.Settings = parseDramaSettings(creation.production.SettingsJSON)
	req.Request.Draft = nil
	if p.CredentialID != "" {
		c, err := s.repo.ProductionCredentialByID(p.CredentialID)
		if err != nil {
			return ProductionPreviewView{}, err
		}
		if req.Limits.BudgetMicrocredits > c.BudgetMicrocredits-c.CommittedMicrocredits || req.Limits.MaxTasks > c.MaxTasks-c.TasksUsed || req.Limits.MaxVideoSeconds > c.MaxVideoSeconds-c.VideoSecondsUsed {
			return ProductionPreviewView{}, productionError(409, "production_limit_exceeded", "请求上限超出外部委托剩余额度")
		}
	}
	raw, err := json.Marshal(req)
	if err != nil {
		return ProductionPreviewView{}, err
	}
	now := time.Now()
	preview := model.ProductionPreview{ID: newID(), UserID: p.UserID, CredentialID: p.CredentialID, Digest: productionDigest(req), RequestJSON: string(raw), ExpiresAt: now.Add(15 * time.Minute), CreatedAt: now}
	if err = s.repo.CreateProductionPreview(&preview); err != nil {
		if errors.Is(err, repository.ErrProductionStorage) {
			return ProductionPreviewView{}, QuotaExceeded(err.Error())
		}
		return ProductionPreviewView{}, err
	}
	words := 0
	producedChapters := 0
	for _, chapter := range creation.chapters {
		if chapter.Status == model.ProjectUnitStatusReady {
			words += chapter.WordCount
			producedChapters++
		}
	}
	estimate, e := s.EstimateDrama(p.UserID, DramaEstimateRequest{ChapterCount: producedChapters, WordCount: words, Settings: req.Request.Settings, EpisodeMode: req.Request.Settings.EpisodeMode})
	if e != nil {
		return ProductionPreviewView{}, e
	}
	display := req.Request
	display.Chapters = nil
	return ProductionPreviewView{ID: preview.ID, Digest: preview.Digest, ReadyToStart: true, Request: display, Limits: req.Limits, ExpiresAt: preview.ExpiresAt, Estimate: estimate}, nil
}

func (s *Service) StartProduction(p *ProductionPrincipal, req ProductionStartRequest) (ProductionRunView, error) {
	if _, err := s.productionUser(p, true); err != nil {
		return ProductionRunView{}, err
	}
	if len(req.IdempotencyKey) < 8 || len(req.IdempotencyKey) > 120 {
		return ProductionRunView{}, BadAuthRequest("幂等键需要 8–120 字节")
	}
	key := p.CredentialID + ":" + req.IdempotencyKey
	fingerprint := productionDigest(req)
	if prior, err := s.repo.ProductionRunByKey(p.UserID, key); err == nil {
		if prior.Fingerprint != fingerprint {
			return ProductionRunView{}, productionError(409, "production_idempotency_conflict", "同一幂等键不能更改请求")
		}
		return s.GetProduction(p, prior.ID)
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return ProductionRunView{}, err
	}
	preview, err := s.repo.ProductionPreview(p.UserID, req.PreviewID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ProductionRunView{}, NotFound("生产预览不存在")
		}
		return ProductionRunView{}, err
	}
	if preview.CredentialID != p.CredentialID || preview.Digest != req.Digest || !preview.ExpiresAt.After(time.Now()) {
		return ProductionRunView{}, productionError(409, "production_preview_expired", "预览已失效或不属于当前授权，请重新预检")
	}
	var frozen ProductionPreviewRequest
	if err = json.Unmarshal([]byte(preview.RequestJSON), &frozen); err != nil {
		return ProductionRunView{}, err
	}
	projectID := newID()
	if frozen.DraftProjectID != "" {
		projectID = frozen.DraftProjectID
	}
	creation, err := s.prepareDramaCreation(p.UserID, projectID, frozen.Request)
	if err != nil {
		return ProductionRunView{}, err
	}
	if creation.production.SettingsJSON != encodeDramaSettings(frozen.Request.Settings) {
		return ProductionRunView{}, productionError(409, "production_config_changed", "模型配置发生变化，请重新预检")
	}
	now := time.Now()
	run := model.ProductionRun{ID: newID(), UserID: p.UserID, RequestKey: key, Fingerprint: fingerprint, CredentialID: p.CredentialID, ProjectID: creation.project.ID, PreviewID: preview.ID, Name: creation.project.Name, Status: "running", ConfigJSON: creation.production.SettingsJSON, BudgetMicrocredits: frozen.Limits.BudgetMicrocredits, MaxTasks: frozen.Limits.MaxTasks, MaxVideoSeconds: frozen.Limits.MaxVideoSeconds, Revision: 1, CreatedAt: now, UpdatedAt: now}
	err = s.repo.Transaction(func(repo *repository.Repository) error {
		if err := repo.LockProductionOwner(p.UserID); err != nil {
			return err
		}
		active, err := repo.ActiveProductionRunCount(p.UserID)
		if err != nil {
			return err
		}
		if active >= 5 {
			return productionError(429, "production_active_limit", "最多同时保留 5 个进行中的生产运行")
		}
		if err = repo.CreateProductionRun(&run); err != nil {
			return err
		}
		if frozen.DraftProjectID != "" {
			project, err := repo.ProjectForUser(p.UserID, frozen.DraftProjectID)
			if err != nil {
				return err
			}
			creation.project.CreatedAt = project.CreatedAt
			// 草稿版本与预检一起冻结，授权后不能覆盖另一个窗口后来保存的内容。
			if err = repo.ReplaceDramaDraft(&creation.project, creation.chapters, &creation.production, creation.episodes, frozen.DraftRevision); err != nil {
				return err
			}
		} else if err = repo.CreateDramaProject(&creation.project, creation.chapters, &creation.production, creation.episodes...); err != nil {
			return err
		}
		return repo.AddProductionEvent(run.ID, "started", "")
	})
	if err != nil {
		if prior, e := s.repo.ProductionRunByKey(p.UserID, key); e == nil && prior.Fingerprint == fingerprint {
			return s.GetProduction(p, prior.ID)
		}
		if prior, e := s.repo.ProductionRunForPreview(p.UserID, req.PreviewID); e == nil && prior.CredentialID == p.CredentialID {
			return s.GetProduction(p, prior.ID)
		}
		if errors.Is(err, repository.ErrProjectNameConflict) {
			return ProductionRunView{}, dramaNameConflict()
		}
		if errors.Is(err, repository.ErrProductionConflict) || errors.Is(err, repository.ErrDramaDraftStarted) {
			return ProductionRunView{}, productionError(409, "production_preview_expired", "草稿已变化，请重新预检后授权")
		}
		return ProductionRunView{}, err
	}
	s.wakeDramaScheduler()
	return s.GetProduction(p, run.ID)
}

func (s *Service) GetProduction(p *ProductionPrincipal, id string) (ProductionRunView, error) {
	if _, err := s.productionUser(p, false); err != nil {
		return ProductionRunView{}, err
	}
	run, err := s.repo.ProductionRun(p.UserID, id)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ProductionRunView{}, NotFound("生产运行不存在")
		}
		return ProductionRunView{}, err
	}
	if p.CredentialID != "" && run.CredentialID != p.CredentialID {
		return ProductionRunView{}, NotFound("生产运行不存在")
	}
	summary, err := s.DramaSummary(p.UserID, run.ProjectID)
	if err != nil {
		return ProductionRunView{}, err
	}
	return productionRunView(run, summary), nil
}

func productionRunView(run *model.ProductionRun, summary DramaSummary) ProductionRunView {
	view := ProductionRunView{ProductionRun: *run, RunID: run.ID, Stage: summary.Production.Stage, Episodes: summary.Episodes, AllowedActions: []string{}}
	if run.Status == "running" {
		view.AllowedActions = []string{"pause", "cancel"}
		if summary.Production.Status == model.DramaStatusCompleted {
			view.Stage = "delivery"
		} else if summary.Production.Status == model.DramaStatusPaused {
			view.Status = "blocked"
			view.Reason = summary.Production.PauseReason
			view.AllowedActions = []string{"resume", "retry", "cancel"}
		} else if productionReviewPending(summary) {
			view.Status = "waiting_review"
			view.AllowedActions = []string{"pause", "cancel", "review"}
		} else if summary.InboxFailureCount > 0 {
			view.Status = "blocked"
			view.Reason = "production_step_failed"
			view.AllowedActions = []string{"pause", "retry", "cancel"}
		}
	}
	if run.Status == "paused" {
		view.AllowedActions = []string{"resume", "retry", "cancel"}
	}
	view.ChargedMicrocredits = summary.Production.SpentMicrocredits
	view.HeldMicrocredits = summary.Production.HeldMicrocredits
	return view
}

func productionReviewPending(summary DramaSummary) bool {
	if summary.InboxFailureCount > 0 {
		return false
	}
	for _, item := range summary.Inbox {
		if item.Kind == "review" {
			return true
		}
	}
	return false
}

func (s *Service) ListProductions(p *ProductionPrincipal) ([]ProductionRunView, error) {
	if _, err := s.productionUser(p, false); err != nil {
		return nil, err
	}
	rows, err := s.repo.ProductionRuns(p.UserID, p.CredentialID)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ProjectID)
	}
	summaries, err := s.repo.ProductionListSummaries(p.UserID, ids)
	if err != nil {
		return nil, err
	}
	billing, err := s.repo.DramaBillingTotals(p.UserID, ids)
	if err != nil {
		return nil, err
	}
	out := []ProductionRunView{}
	for _, row := range rows {
		item, ok := summaries[row.ProjectID]
		if !ok {
			return nil, NotFound("生产运行关联的短剧不存在")
		}
		settings := parseDramaSettings(item.SettingsJSON)
		totals := billing[row.ProjectID]
		summary := DramaSummary{Production: DramaProductionView{
			Stage: item.Stage, Status: item.Status, PauseReason: item.PauseReason,
			SpentMicrocredits: totals.ChargedMicrocredits(), HeldMicrocredits: totals.HeldMicrocredits(),
		}, InboxFailureCount: int(item.Failures)}
		// 与详情的下一步规则保持一致：失败优先于审阅；列表不携带完整分集与正文。
		if item.Failures == 0 && (item.PromptReviews > 0 || item.RewriteReviews > 0 || settings.ReviewMode == DramaReviewEvery && item.UnapprovedReviews > 0 || settings.ReviewMode == DramaReviewSample && !item.SampleApproved && item.SampleReady > 0) {
			summary.Inbox = []DramaInboxItem{{Kind: "review"}}
		}
		out = append(out, productionRunView(&row, summary))
	}
	return out, nil
}

func (s *Service) ControlProduction(p *ProductionPrincipal, id, action string, revision int64, keys ...string) (ProductionRunView, error) {
	view, err := s.GetProduction(p, id)
	if err != nil {
		return view, err
	}
	run := view.ProductionRun
	key := ""
	if len(keys) > 0 {
		key = keys[0]
	}
	fingerprint := productionDigest([]any{action, revision})
	if key != "" {
		if len(key) < 8 || len(key) > 120 {
			return view, BadAuthRequest("控制幂等键需要 8–120 字节")
		}
		if prior, e := s.repo.ProductionCommand(id, key); e == nil {
			if prior.Fingerprint != fingerprint {
				return view, productionError(409, "production_idempotency_conflict", "控制请求键不能更改参数")
			}
			return view, nil
		} else if !errors.Is(e, gorm.ErrRecordNotFound) {
			return view, e
		}
	}
	if run.Revision != revision {
		return view, productionError(409, "production_revision_conflict", "生产状态已变化，请刷新")
	}
	if run.Status == "cancelled" || view.Status == "completed" {
		return view, productionError(409, "production_terminal", "终态运行不能重新开工")
	}
	allowed := false
	for _, candidate := range view.AllowedActions {
		if action == candidate {
			allowed = true
		}
	}
	if !allowed {
		return view, productionError(409, "production_action_unavailable", "当前运行不允许此操作")
	}
	status := ""
	switch action {
	case "pause":
		status = "paused"
	case "cancel":
		status = "cancelled"
	case "resume", "retry":
		if _, err = s.productionUser(p, true); err != nil {
			return view, err
		}
		if _, err = s.productionUser(&ProductionPrincipal{UserID: run.UserID, CredentialID: run.CredentialID}, true); err != nil {
			return view, err
		}
		status = "running"
	default:
		return view, BadAuthRequest("不支持的运行操作")
	}
	err = s.repo.Transaction(func(repo *repository.Repository) error {
		if err := repo.LockProductionOwner(p.UserID); err != nil {
			return err
		}
		if key != "" {
			if prior, err := repo.ProductionCommand(id, key); err == nil {
				if prior.Fingerprint != fingerprint {
					return productionError(409, "production_idempotency_conflict", "控制请求键不能更改参数")
				}
				return nil
			} else if !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			if err := repo.CreateProductionCommand(id, key, fingerprint); err != nil {
				return err
			}
		}
		if err := repo.SetProductionState(&run, status, ""); err != nil {
			return err
		}
		if action == "retry" {
			if err := retryProductionFailedTextTasks(repo, run.UserID, run.ProjectID); err != nil {
				return err
			}
			// 复用本站现有重试策略；运行状态与控制回执仍与重试同事务提交。
			txService := &Service{repo: repo, dataDir: s.dataDir}
			_, err := txService.RetryFailedDrama(p.UserID, run.ProjectID, "all")
			return err
		}
		return nil
	})
	if err != nil {
		return view, err
	}
	s.wakeDramaScheduler()
	return s.GetProduction(p, id)
}

// 显式重试才为终态失败的文本任务重新排队；成功产物继续复用，视频不在此处重提。
func retryProductionFailedTextTasks(repo *repository.Repository, userID, projectID string) error {
	jobs, err := repo.DramaJobsByStatus(projectID, model.DramaJobFailed)
	if err != nil {
		return err
	}
	taskIDs := make([]string, 0, len(jobs))
	seen := make(map[string]struct{}, len(jobs))
	for _, job := range jobs {
		if job.TaskID == "" {
			continue
		}
		if _, exists := seen[job.TaskID]; !exists {
			seen[job.TaskID] = struct{}{}
			taskIDs = append(taskIDs, job.TaskID)
		}
	}
	tasks, err := repo.TaskStatusesForUser(userID, taskIDs)
	if err != nil {
		return err
	}
	for _, job := range jobs {
		if job.TaskID == "" {
			continue
		}
		task, exists := tasks[job.TaskID]
		if !exists {
			return gorm.ErrRecordNotFound
		}
		if task.ProjectID != projectID || task.Type != "canvas_text" || (task.Status != model.TaskStatusFailed && task.Status != model.TaskStatusCancelled) {
			continue
		}
		if _, err = repo.RequeueDramaJobForNewTask(projectID, job.ID, job.TaskID); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) CreateProductionInput(p *ProductionPrincipal, name, text string) (map[string]any, error) {
	if _, err := s.productionUser(p, true); err != nil {
		return nil, err
	}
	if !utf8.ValidString(text) || len(text) > 24<<20 || utf8.RuneCountInString(text) > 6_000_000 || strings.TrimSpace(text) == "" {
		return nil, BadAuthRequest("正文必须为非空 UTF-8 文本，最多 600 万字及 24 MiB")
	}
	count, err := s.repo.ProductionInputCount(p.UserID)
	if err != nil {
		return nil, err
	}
	if count >= 20 {
		return nil, BadAuthRequest("输入对象达到 20 个上限，请复用已上传输入")
	}
	heading := regexp.MustCompile(`(?m)^第[^\r\n]{1,40}[章节回集][^\r\n]*`)
	locs := heading.FindAllStringIndex(text, -1)
	chapters := []DramaChapterInput{}
	if len(locs) == 0 {
		chapters = append(chapters, DramaChapterInput{Title: "正文", Text: text})
	} else {
		if strings.TrimSpace(text[:locs[0][0]]) != "" {
			chapters = append(chapters, DramaChapterInput{Title: "前言", Text: text[:locs[0][0]]})
		}
		for i, loc := range locs {
			end := len(text)
			if i+1 < len(locs) {
				end = locs[i+1][0]
			}
			chapters = append(chapters, DramaChapterInput{Title: strings.TrimSpace(text[loc[0]:loc[1]]), Text: strings.TrimSpace(text[loc[1]:end])})
		}
	}
	if len(chapters) > 3000 {
		return nil, BadAuthRequest("章节数不能超过 3000")
	}
	raw, _ := json.Marshal(chapters)
	if name == "" {
		name = "未命名短剧"
	}
	input := model.ProductionInput{ID: newID(), UserID: p.UserID, Name: truncateRunes(name, 80), Digest: productionDigest(chapters), ChaptersJSON: string(raw), CreatedAt: time.Now()}
	if err = s.repo.CreateProductionInput(&input); err != nil {
		if errors.Is(err, repository.ErrProductionStorage) {
			return nil, QuotaExceeded(err.Error())
		}
		return nil, err
	}
	chapterSummary := []map[string]any{}
	for i, ch := range chapters {
		chapterSummary = append(chapterSummary, map[string]any{"index": i, "title": ch.Title, "wordCount": utf8.RuneCountInString(ch.Text)})
	}
	return map[string]any{"inputId": input.ID, "digest": input.Digest, "chapterCount": len(chapters), "chapters": chapterSummary}, nil
}

func (s *Service) ProductionCapabilities(p *ProductionPrincipal) (map[string]any, error) {
	_, err := s.productionUser(p, false)
	if err != nil {
		return nil, err
	}
	ready, reason := ProductionRenderCapability()
	enabled := productionEnabled() && ready
	if !productionEnabled() {
		reason = "自动生产未启用"
	}
	if feature, err := s.FeatureEnabled(FeatureShortDrama); err != nil {
		return nil, err
	} else if !feature {
		enabled = false
		reason = "短剧功能未开放"
	}
	catalog, err := s.DramaModelCatalog(p.UserID)
	if err != nil {
		return nil, err
	}
	request := CreateDramaRequest{Settings: DramaSettings{Models: catalog.Defaults}.normalized()}
	return map[string]any{"apiVersion": 1, "enabled": enabled, "reason": reason, "authMethods": []string{"oauth", "bearer"}, "scope": "personal", "automaticFinal": true, "canvasDelivery": true, "maxChaptersPerRun": 100, "maxTasks": 5000, "maxVideoSeconds": 36000, "renderReady": ready, "inputs": []string{"text", "chapters"}, "output": "mp4", "limitsAccounting": "conservative_submission_quotes", "amend": false, "models": catalog, "defaultRequest": request}, nil
}

// guardProductionEdit 约束已有手工写入口，避免修改冻结输入后仍借原自动运行继续收费。
func (s *Service) guardProductionEdit(projectID string) error {
	production, e := s.repo.DramaProduction(projectID)
	if errors.Is(e, gorm.ErrRecordNotFound) {
		return nil
	}
	if e != nil {
		return e
	}
	if !parseDramaSettings(production.SettingsJSON).AutomaticFinal {
		return nil
	}
	run, err := s.repo.ProductionRunForProject(projectID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if run.Status != "completed" && run.Status != "cancelled" && run.Status != "failed" {
		return productionError(409, "production_frozen", "自动运行的配置和输入已冻结，请先取消运行再精修")
	}
	return nil
}

func (s *Service) EnsureDramaManualWrite(userID, projectID string) error {
	if _, _, err := s.dramaForUser(userID, projectID); err != nil {
		return err
	}
	return s.guardProductionEdit(projectID)
}

func (s *Service) syncProductionRun(projectID string) error {
	run, err := s.repo.ProductionRunForProject(projectID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	summary, e := s.DramaSummary(run.UserID, projectID)
	if e != nil {
		return e
	}
	type episodeProgress struct {
		ID    string `json:"id"`
		Stage string `json:"stage"`
	}
	stages := []episodeProgress{}
	for _, ep := range summary.Episodes {
		stages = append(stages, episodeProgress{ID: ep.ID, Stage: ep.Stage})
	}
	payload, _ := json.Marshal(map[string]any{"stage": summary.Production.Stage, "jobCounts": summary.JobCounts, "episodes": stages, "committedMicrocredits": run.CommittedMicrocredits})
	if err = s.repo.ProductionProgress(run.ID, string(payload)); err != nil {
		return err
	}
	if run.Status != "running" {
		return nil
	}
	p, err := s.repo.DramaProduction(projectID)
	if err != nil {
		return err
	}
	if p.Status == model.DramaStatusCompleted {
		if _, err = s.productionUser(&ProductionPrincipal{UserID: run.UserID, CredentialID: run.CredentialID}, true); err != nil {
			return s.repo.Transaction(func(repo *repository.Repository) error {
				return repo.SetProductionState(run, "paused", "production_authorization_expired")
			})
		}
		if err := s.deliverProductionCanvas(run); err != nil {
			return s.repo.Transaction(func(repo *repository.Repository) error {
				return repo.SetProductionState(run, "paused", "production_canvas_delivery_failed")
			})
		}
		return s.repo.Transaction(func(repo *repository.Repository) error { return repo.SetProductionState(run, "completed", "") })
	}
	return nil
}

func (s *Service) tickProductionDeliveries() {
	rows, err := s.repo.PendingProductionDeliveries()
	if err != nil {
		return
	}
	for _, run := range rows {
		_ = s.syncProductionRun(run.ProjectID)
	}
}

func (s *Service) checkProductionProgress(p *model.DramaProduction) error {
	run, err := s.repo.ProductionRunForProject(p.ProjectID)
	if err != nil {
		return err
	}
	if run.Status != "running" {
		return productionError(409, "production_not_running", "自动生产已停止接收新步骤")
	}
	if _, err = s.productionUser(&ProductionPrincipal{UserID: run.UserID, CredentialID: run.CredentialID}, true); err != nil {
		return err
	}
	if p.SettingsJSON != run.ConfigJSON {
		return productionError(409, "production_config_changed", "制作配置与冻结快照不一致")
	}
	episodes, err := s.repo.DramaEpisodes(p.ProjectID)
	if err != nil {
		return err
	}
	if len(episodes) > 100 {
		return productionError(409, "production_episode_limit", "自动规划超过首期 100 集上限，已停止新步骤")
	}
	return nil
}

func (s *Service) ensureManualProductionTask(userID, id string) error {
	if id == "" {
		return nil
	}
	if canvas, err := s.repo.CanvasProjectForUser(userID, id); err == nil {
		id = canvas.ProjectID
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	if id == "" {
		return nil
	}
	project, err := s.repo.ProjectForUser(userID, id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if project.Type != "short-drama" {
		return nil
	}
	production, err := s.repo.DramaProduction(id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if parseDramaSettings(production.SettingsJSON).AutomaticFinal {
		run, err := s.repo.ProductionRunForProject(id)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		// 终态之后由用户重新提交的精修走普通任务计费，不续用已结束的有限生产授权。
		if err == nil && (run.Status == "completed" || run.Status == "cancelled" || run.Status == "failed") {
			return nil
		}
		return productionError(409, "production_managed_task", "自动生产任务只能通过生产运行的有限重试入口提交")
	}
	return nil
}

func productionTaskSeconds(task *model.Task) int64 {
	if task.Type != "canvas_video" {
		return 0
	}
	var in struct {
		Config struct {
			VideoSeconds string `json:"videoSeconds"`
		} `json:"config"`
	}
	if json.Unmarshal([]byte(task.InputJSON), &in) != nil {
		return 0
	}
	var sec int64
	_, _ = fmt.Sscan(in.Config.VideoSeconds, &sec)
	return sec
}
