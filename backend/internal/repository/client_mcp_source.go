package repository

import (
	"errors"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"time"
	"yingce/backend/internal/model"
)

func (r *Repository) ClientMCPSource(id string, lock bool) (*model.ClientMCPMediaSource, error) {
	var row model.ClientMCPMediaSource
	query := r.db
	if lock {
		query = query.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	err := query.First(&row, "id = ?", id).Error
	return &row, err
}

func (r *Repository) SaveClientMCPSource(row *model.ClientMCPMediaSource) (*model.ClientMCPMediaSource, error) {
	// 按用户配额串行复用同一快照的确认；过期候选不是执行回执，清理不会重新产生外部副作用。
	result := row
	err := r.Transaction(func(tx *Repository) error {
		credential, err := tx.ProductionCredentialByID(row.CredentialID)
		if err != nil {
			return err
		}
		if err = tx.LockMCPQuota(credential.UserID); err != nil {
			return err
		}
		var expired []model.ClientMCPMediaSource
		if err = tx.db.Where("credential_id = ? AND expires_at < ?", row.CredentialID, time.Now().UTC().Add(-time.Hour)).Find(&expired).Error; err != nil {
			return err
		}
		for _, old := range expired {
			if err = tx.db.Delete(&old).Error; err != nil {
				return err
			}
			if err = tx.adjustMCPStoredBytes(credential.UserID, -int64(1024+len(old.RequestJSON)+len(old.ChoicesJSON))); err != nil {
				return err
			}
		}
		var existing model.ClientMCPMediaSource
		err = tx.db.First(&existing, "credential_id = ? AND request_hash = ? AND snapshot_hash = ? AND expires_at > ?", row.CredentialID, row.RequestHash, row.SnapshotHash, time.Now().UTC()).Error
		if err == nil {
			result = &existing
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var count int64
		if err = tx.db.Model(&model.ClientMCPMediaSource{}).Where("credential_id = ? AND expires_at > ?", row.CredentialID, time.Now().UTC()).Count(&count).Error; err != nil {
			return err
		}
		if count >= 50 {
			return ErrProductionLimit
		}
		if err = tx.adjustMCPStoredBytes(credential.UserID, int64(1024+len(row.RequestJSON)+len(row.ChoicesJSON))); err != nil {
			return err
		}
		return tx.db.Create(row).Error
	})
	return result, err
}

func (r *Repository) ConfirmClientMCPSource(row *model.ClientMCPMediaSource) error {
	return r.db.Model(row).Updates(map[string]any{"status": row.Status, "selected_node_id": row.SelectedNodeID, "selected_task_id": row.SelectedTaskID, "confirmed_at": row.ConfirmedAt}).Error
}
