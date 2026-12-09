package repository

import (
	"fmt"
	"gorm.io/gorm"
	"time"
	"yingce/backend/internal/model"
)

func (r *Repository) ClientMCPPreviewForTask(credential, taskID string) (*model.ClientMCPMediaPreview, error) {
	var preview model.ClientMCPMediaPreview
	err := r.db.First(&preview, "credential_id = ? AND task_id = ?", credential, taskID).Error
	return &preview, err
}
func (r *Repository) ClientMCPPreviewByTask(taskID string) (*model.ClientMCPMediaPreview, error) {
	var preview model.ClientMCPMediaPreview
	err := r.db.First(&preview, "task_id = ?", taskID).Error
	return &preview, err
}

func (r *Repository) CreateClientMCPGrant(grant *model.ClientMCPWorkspaceGrant) error {
	return r.db.Create(grant).Error
}
func (r *Repository) ClientMCPGrant(credential, workspace string) (*model.ClientMCPWorkspaceGrant, error) {
	var grant model.ClientMCPWorkspaceGrant
	err := r.db.First(&grant, "credential_id = ? AND workspace_id = ?", credential, workspace).Error
	return &grant, err
}
func (r *Repository) ClientMCPGrants(credential string) ([]model.ClientMCPWorkspaceGrant, error) {
	var grants []model.ClientMCPWorkspaceGrant
	err := r.db.Where("credential_id = ?", credential).Find(&grants).Error
	return grants, err
}
func (r *Repository) ClientMCPCall(credential, key string) (*model.ClientMCPCall, error) {
	var call model.ClientMCPCall
	err := r.db.First(&call, "credential_id = ? AND key = ?", credential, key).Error
	return &call, err
}
func (r *Repository) SaveClientMCPCall(call *model.ClientMCPCall) error {
	credential, err := r.ProductionCredentialByID(call.CredentialID)
	if err != nil {
		return err
	}
	if err = r.adjustMCPStoredBytes(credential.UserID, int64(1024+len(call.ResultJSON))); err != nil {
		return err
	}
	return r.db.Create(call).Error
}
func (r *Repository) SaveClientMCPPreview(preview *model.ClientMCPMediaPreview) error {
	return r.Transaction(func(tx *Repository) error {
		credential, err := tx.ProductionCredentialByID(preview.CredentialID)
		if err != nil {
			return err
		}
		if err = tx.LockMCPQuota(credential.UserID); err != nil {
			return err
		}
		var old []model.ClientMCPMediaPreview
		if err = tx.db.Where("credential_id = ? AND expires_at < ? AND task_id = ''", preview.CredentialID, time.Now().UTC().Add(-time.Hour)).Find(&old).Error; err != nil {
			return err
		}
		for _, item := range old {
			if err = tx.db.Delete(&item).Error; err != nil {
				return err
			}
			if err = tx.adjustMCPStoredBytes(credential.UserID, -int64(1024+len(item.RequestJSON)+len(item.PlanJSON))); err != nil {
				return err
			}
		}
		var count int64
		if err = tx.db.Model(&model.ClientMCPMediaPreview{}).Where("credential_id = ? AND expires_at > ?", preview.CredentialID, time.Now().UTC()).Count(&count).Error; err != nil {
			return err
		}
		if count >= 50 {
			return ErrProductionLimit
		}
		if err = tx.adjustMCPStoredBytes(credential.UserID, int64(1024+len(preview.RequestJSON)+len(preview.PlanJSON))); err != nil {
			return err
		}
		return tx.db.Create(preview).Error
	})
}
func (r *Repository) ClientMCPPreview(credential, id string) (*model.ClientMCPMediaPreview, error) {
	var preview model.ClientMCPMediaPreview
	err := r.db.First(&preview, "credential_id = ? AND id = ?", credential, id).Error
	return &preview, err
}
func (r *Repository) CommitClientMCPPreview(id, taskID string) error {
	// 报价使用 UTC；SQLite 时间列按文本比较，查询必须保持相同的时区表示。
	res := r.db.Model(&model.ClientMCPMediaPreview{}).Where("id = ? AND task_id = '' AND expires_at > ?", id, time.Now().UTC()).Update("task_id", taskID)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		var current model.ClientMCPMediaPreview
		if err := r.db.First(&current, "id = ?", id).Error; err != nil {
			return err
		}
		return fmt.Errorf("预检消费冲突（已绑定=%t，已到期=%t）: %w", current.TaskID != "", !current.ExpiresAt.After(time.Now()), ErrProductionConflict)
	}
	return nil
}
func (r *Repository) ReserveClientMCPGrant(credential, workspace string, charge, seconds int64) error {
	if charge < 0 || seconds < 0 {
		return ErrProductionLimit
	}
	res := r.db.Model(&model.ClientMCPWorkspaceGrant{}).Where("credential_id = ? AND workspace_id = ? AND generate = ? AND budget_microcredits - committed_microcredits >= ? AND max_tasks > tasks_used AND max_video_seconds - video_seconds_used >= ?", credential, workspace, true, charge, seconds).Updates(map[string]any{"committed_microcredits": gorm.Expr("committed_microcredits + ?", charge), "tasks_used": gorm.Expr("tasks_used + 1"), "video_seconds_used": gorm.Expr("video_seconds_used + ?", seconds)})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return ErrProductionLimit
	}
	return nil
}
