package repository

import (
	"errors"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"time"
	"yingce/backend/internal/model"
)

var ErrProductionLimit = errors.New("production_limit_exceeded")
var ErrProductionConflict = errors.New("production_revision_conflict")
var ErrProductionStorage = errors.New("生产正文与预览容量达到 64 MiB 上限")
var ErrProductionHistoryReferenced = errors.New("production_history_referenced")

func (r *Repository) checkProductionInputStorage(userID string, incoming int64) error {
	if err := r.db.Where("user_id = ? AND expires_at < ? AND id NOT IN (?)", userID, time.Now(), r.db.Model(&model.ProductionRun{}).Select("preview_id")).Delete(&model.ProductionPreview{}).Error; err != nil {
		return err
	}
	var previews, inputs int64
	previewBytes := "COALESCE(SUM(LENGTH(CAST(request_json AS BLOB))), 0)"
	inputBytes := "COALESCE(SUM(LENGTH(CAST(chapters_json AS BLOB))), 0)"
	if r.db.Dialector.Name() == "postgres" {
		previewBytes = "COALESCE(SUM(OCTET_LENGTH(request_json)), 0)"
		inputBytes = "COALESCE(SUM(OCTET_LENGTH(chapters_json)), 0)"
	}
	if err := r.db.Model(&model.ProductionPreview{}).Select(previewBytes).Where("user_id = ?", userID).Scan(&previews).Error; err != nil {
		return err
	}
	if err := r.db.Model(&model.ProductionInput{}).Select(inputBytes).Where("user_id = ?", userID).Scan(&inputs).Error; err != nil {
		return err
	}
	if incoming < 0 || previews+inputs+incoming > 64<<20 {
		return ErrProductionStorage
	}
	return nil
}

func (r *Repository) ActiveProductionRunCount(userID string) (int64, error) {
	var count int64
	err := r.db.Model(&model.ProductionRun{}).Where("user_id = ? AND status NOT IN ?", userID, []string{"completed", "cancelled", "failed"}).Count(&count).Error
	return count, err
}
func (r *Repository) PendingProductionDeliveries() ([]model.ProductionRun, error) {
	var rows []model.ProductionRun
	err := r.db.Where("status = ? AND project_id IN (?)", "running", r.db.Model(&model.DramaProduction{}).Select("project_id").Where("status = ?", model.DramaStatusCompleted)).Order("updated_at ASC").Limit(20).Find(&rows).Error
	return rows, err
}
func (r *Repository) ProductionProgress(runID, payload string) error {
	var last model.ProductionEvent
	err := r.db.Where("run_id = ? AND type = ?", runID, "progress").Order("id DESC").First(&last).Error
	if err == nil && last.Payload == payload {
		return nil
	}
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	return r.AddProductionEvent(runID, "progress", payload)
}

func (r *Repository) LockProductionOwner(userID string) error {
	var u model.User
	return r.db.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", userID).First(&u).Error
}
func (r *Repository) ProductionCommand(runID, key string) (*model.ProductionCommand, error) {
	var row model.ProductionCommand
	err := r.db.Where("run_id = ? AND key = ?", runID, key).First(&row).Error
	return &row, err
}
func (r *Repository) CreateProductionCommand(runID, key, fingerprint string) error {
	return r.db.Create(&model.ProductionCommand{RunID: runID, Key: key, Fingerprint: fingerprint, CreatedAt: time.Now()}).Error
}

func (r *Repository) CreateProductionCredential(v *model.ProductionCredential) error {
	return r.db.Create(v).Error
}
func (r *Repository) ProductionCredential(hash string) (*model.ProductionCredential, error) {
	var v model.ProductionCredential
	err := r.db.Where("token_hash = ?", hash).First(&v).Error
	return &v, err
}
func (r *Repository) ProductionCredentialByID(id string) (*model.ProductionCredential, error) {
	var v model.ProductionCredential
	err := r.db.Where("id = ?", id).First(&v).Error
	return &v, err
}
func (r *Repository) ProductionCredentials(userID string) ([]model.ProductionCredential, error) {
	var v []model.ProductionCredential
	err := r.db.Where("user_id = ?", userID).Order("created_at DESC").Limit(50).Find(&v).Error
	return v, err
}
func (r *Repository) RevokeProductionCredential(userID, id string) error {
	result := r.db.Model(&model.ProductionCredential{}).Where("id = ? AND user_id = ?", id, userID).Update("revoked_at", time.Now())
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
func (r *Repository) CreateProductionPreview(v *model.ProductionPreview) error {
	return r.Transaction(func(repo *Repository) error {
		if err := repo.LockProductionOwner(v.UserID); err != nil {
			return err
		}
		if err := repo.checkProductionInputStorage(v.UserID, int64(len(v.RequestJSON))); err != nil {
			return err
		}
		return repo.db.Create(v).Error
	})
}
func (r *Repository) ProductionPreview(userID, id string) (*model.ProductionPreview, error) {
	var v model.ProductionPreview
	err := r.db.Where("id = ? AND user_id = ?", id, userID).First(&v).Error
	return &v, err
}
func (r *Repository) CreateProductionInput(v *model.ProductionInput) error {
	return r.Transaction(func(repo *Repository) error {
		if err := repo.LockProductionOwner(v.UserID); err != nil {
			return err
		}
		if err := repo.checkProductionInputStorage(v.UserID, int64(len(v.ChaptersJSON))); err != nil {
			return err
		}
		return repo.db.Create(v).Error
	})
}
func (r *Repository) ProductionInput(userID, id string) (*model.ProductionInput, error) {
	var v model.ProductionInput
	err := r.db.Where("id = ? AND user_id = ?", id, userID).First(&v).Error
	return &v, err
}
func (r *Repository) ProductionInputCount(userID string) (int64, error) {
	var n int64
	err := r.db.Model(&model.ProductionInput{}).Where("user_id = ?", userID).Count(&n).Error
	return n, err
}
func (r *Repository) ProductionRun(userID, id string) (*model.ProductionRun, error) {
	var v model.ProductionRun
	err := r.db.Where("id = ? AND user_id = ?", id, userID).First(&v).Error
	return &v, err
}
func (r *Repository) ProductionRunForProject(projectID string) (*model.ProductionRun, error) {
	var v model.ProductionRun
	err := r.db.Where("project_id = ?", projectID).First(&v).Error
	return &v, err
}
func (r *Repository) ProductionRunByKey(userID, key string) (*model.ProductionRun, error) {
	var v model.ProductionRun
	err := r.db.Where("user_id = ? AND request_key = ?", userID, key).First(&v).Error
	return &v, err
}
func (r *Repository) ProductionRunForPreview(userID, id string) (*model.ProductionRun, error) {
	var row model.ProductionRun
	err := r.db.Where("user_id = ? AND preview_id = ?", userID, id).First(&row).Error
	return &row, err
}
func (r *Repository) ProductionRuns(userID, credentialID string) ([]model.ProductionRun, error) {
	var v []model.ProductionRun
	query := r.db.Where("user_id = ?", userID)
	if credentialID != "" {
		query = query.Where("credential_id = ?", credentialID)
	}
	err := query.Order("created_at DESC").Limit(100).Find(&v).Error
	return v, err
}

// ProductionListSummary 只投影列表状态需要的计数，不读取原稿、分集正文或完整收件箱。
type ProductionListSummary struct {
	ProjectID         string
	Status            string
	Stage             string
	PauseReason       string
	SettingsJSON      string
	SampleApproved    bool
	Failures          int64
	PromptReviews     int64
	RewriteReviews    int64
	UnapprovedReviews int64
	SampleReady       int64
}

func (r *Repository) ProductionListSummaries(userID string, projectIDs []string) (map[string]ProductionListSummary, error) {
	out := make(map[string]ProductionListSummary, len(projectIDs))
	if len(projectIDs) == 0 {
		return out, nil
	}
	episodes := r.db.Model(&model.DramaEpisode{}).Where("project_id IN ?", projectIDs).Group("project_id").Select(`project_id,
		SUM(CASE WHEN error <> '' THEN 1 ELSE 0 END) AS failures,
		SUM(CASE WHEN stage = 'review' AND rewrite_review_required = ? THEN 1 ELSE 0 END) AS rewrite_reviews,
		SUM(CASE WHEN stage = 'review' AND approved = ? THEN 1 ELSE 0 END) AS unapproved_reviews,
		SUM(CASE WHEN number = 1 AND stage = 'done' AND final_stale = ? THEN 1 ELSE 0 END) AS sample_ready`, true, false, false)
	segments := r.db.Model(&model.DramaSegment{}).Where("project_id IN ?", projectIDs).Group("project_id").Select(`project_id,
		SUM(CASE WHEN prompt_status = 'failed' OR video_status = 'failed' THEN 1 ELSE 0 END) AS failures,
		SUM(CASE WHEN prompt_status IN ('review', 'conflict') THEN 1 ELSE 0 END) AS prompt_reviews`)
	casts := r.db.Model(&model.DramaCast{}).Where("project_id IN ?", projectIDs).Group("project_id").Select(`project_id,
		SUM(CASE WHEN image_status = 'failed' THEN 1 ELSE 0 END) AS failures`)
	var rows []ProductionListSummary
	err := r.db.Table("drama_productions AS p").Select(`p.project_id, p.status, p.stage, p.pause_reason, p.settings_json, p.sample_approved,
		COALESCE(e.failures, 0) + COALESCE(s.failures, 0) + COALESCE(c.failures, 0) AS failures,
		COALESCE(s.prompt_reviews, 0) AS prompt_reviews, COALESCE(e.rewrite_reviews, 0) AS rewrite_reviews,
		COALESCE(e.unapproved_reviews, 0) AS unapproved_reviews, COALESCE(e.sample_ready, 0) AS sample_ready`).
		Joins("LEFT JOIN (?) AS e ON e.project_id = p.project_id", episodes).
		Joins("LEFT JOIN (?) AS s ON s.project_id = p.project_id", segments).
		Joins("LEFT JOIN (?) AS c ON c.project_id = p.project_id", casts).
		Where("p.user_id = ? AND p.project_id IN ?", userID, projectIDs).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		out[row.ProjectID] = row
	}
	return out, nil
}
func (r *Repository) CreateProductionRun(v *model.ProductionRun) error { return r.db.Create(v).Error }
func (r *Repository) AddProductionEvent(runID, kind, payload string) error {
	return r.db.Create(&model.ProductionEvent{RunID: runID, Type: kind, Payload: payload, CreatedAt: time.Now()}).Error
}
func (r *Repository) ProductionEvents(runID string, after int64) ([]model.ProductionEvent, error) {
	var v []model.ProductionEvent
	err := r.db.Where("run_id = ? AND id > ?", runID, after).Order("id ASC").Limit(100).Find(&v).Error
	return v, err
}

// SetProductionState 与制作控制面同时改变；任务准入在同一行上复验状态，暂停不依赖队列内存。
func (r *Repository) SetProductionState(v *model.ProductionRun, status, reason string) error {
	result := r.db.Model(&model.ProductionRun{}).Where("id = ? AND revision = ?", v.ID, v.Revision).Updates(map[string]any{"status": status, "reason": reason, "revision": gorm.Expr("revision + 1"), "updated_at": time.Now()})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrProductionConflict
	}
	productionStatus := "paused"
	if status == "running" {
		productionStatus = "running"
	}
	if status == "completed" {
		productionStatus = "completed"
	}
	if err := r.db.Model(&model.DramaProduction{}).Where("project_id = ?", v.ProjectID).Updates(map[string]any{"status": productionStatus, "pause_reason": reason}).Error; err != nil {
		return err
	}
	if status == "cancelled" {
		if err := r.db.Model(&model.DramaJob{}).Where("project_id = ? AND status = ?", v.ProjectID, model.DramaJobQueued).Updates(map[string]any{"status": model.DramaJobCanceled, "finished_at": time.Now()}).Error; err != nil {
			return err
		}
	}
	return r.AddProductionEvent(v.ID, status, reason)
}

// ReserveProductionTask 在任务和订单事务内占用运行及委托的上限。这里保守保留每次准入报价，
// 退款不会自动扩大委托额度，实际账单另行展示，防止跨运行反复利用未核对的释放额。
func (r *Repository) ReserveProductionTask(projectID string, task *model.Task, order *model.BillingOrder, seconds int64, enabled bool) error {
	var run model.ProductionRun
	err := r.db.Where("project_id = ?", projectID).First(&run).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	// 所有生产命令统一按“账号 → 运行 → 凭据”顺序加锁，避免撤权竞态及控制与准入互锁。
	if err = r.LockProductionOwner(run.UserID); err != nil {
		return err
	}
	if err = r.db.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", run.ID).First(&run).Error; err != nil {
		return err
	}
	if !enabled {
		return ErrProductionConflict
	}
	if run.Status != "running" {
		return ErrProductionConflict
	}
	var user model.User
	if err = r.db.Where("id = ?", run.UserID).First(&user).Error; err != nil {
		return err
	}
	if user.Status != model.UserStatusActive {
		return ErrProductionConflict
	}
	var p model.DramaProduction
	if err = r.db.Where("project_id = ?", projectID).First(&p).Error; err != nil {
		return err
	}
	if p.SettingsJSON != run.ConfigJSON {
		return ErrProductionConflict
	}
	var existing model.ProductionAttempt
	if err = r.db.Where("task_id = ?", task.ID).First(&existing).Error; err == nil {
		return nil
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	reserved := int64(0)
	orderID := ""
	if order != nil {
		reserved = order.AmountMicrocredits
		orderID = order.ID
	}
	if reserved < 0 || seconds < 0 || (task.Type == "canvas_video" && seconds <= 0) {
		return ErrProductionLimit
	}
	// 本地合成不消耗媒体调用次数；仍受运行状态和平台队列限制。
	count := int64(1)
	if task.Type == model.TaskTypeTimelineRender {
		count = 0
	}
	if run.CredentialID != "" {
		result := r.db.Model(&model.ProductionCredential{}).Where("id = ? AND revoked_at IS NULL AND expires_at > ? AND committed_microcredits <= budget_microcredits - ? AND tasks_used <= max_tasks - ? AND video_seconds_used <= max_video_seconds - ?", run.CredentialID, time.Now(), reserved, count, seconds).Updates(map[string]any{"committed_microcredits": gorm.Expr("committed_microcredits + ?", reserved), "tasks_used": gorm.Expr("tasks_used + ?", count), "video_seconds_used": gorm.Expr("video_seconds_used + ?", seconds)})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrProductionLimit
		}
	}
	result := r.db.Model(&model.ProductionRun{}).Where("id = ? AND status = 'running' AND committed_microcredits <= budget_microcredits - ? AND tasks_used <= max_tasks - ? AND video_seconds_used <= max_video_seconds - ?", run.ID, reserved, count, seconds).Updates(map[string]any{"committed_microcredits": gorm.Expr("committed_microcredits + ?", reserved), "tasks_used": gorm.Expr("tasks_used + ?", count), "video_seconds_used": gorm.Expr("video_seconds_used + ?", seconds), "updated_at": time.Now()})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrProductionLimit
	}
	if err := r.db.Create(&model.ProductionAttempt{TaskID: task.ID, RunID: run.ID, OrderID: orderID, ReservedMicrocredits: reserved, VideoSeconds: seconds, CreatedAt: time.Now()}).Error; err != nil {
		return err
	}
	return r.AddProductionEvent(run.ID, "task_accepted", task.ID)
}
