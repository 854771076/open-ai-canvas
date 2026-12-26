package repository

import (
	"time"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

func (r *Repository) CreateProductionOAuthClient(row *model.ProductionOAuthClient) error {
	return r.db.Create(row).Error
}

func (r *Repository) ProductionOAuthClient(id string) (*model.ProductionOAuthClient, error) {
	var row model.ProductionOAuthClient
	err := r.db.First(&row, "id = ?", id).Error
	return &row, err
}

func (r *Repository) CreateProductionOAuthCode(row *model.ProductionOAuthCode) error {
	if err := r.db.Where("expires_at < ?", time.Now().Add(-24*time.Hour)).Delete(&model.ProductionOAuthCode{}).Error; err != nil {
		return err
	}
	return r.db.Create(row).Error
}

func (r *Repository) ProductionOAuthCode(hash string) (*model.ProductionOAuthCode, error) {
	var row model.ProductionOAuthCode
	err := r.db.First(&row, "id = ?", hash).Error
	return &row, err
}

func (r *Repository) ConsumeProductionOAuthCode(hash string, now time.Time) error {
	res := r.db.Model(&model.ProductionOAuthCode{}).Where("id = ? AND consumed_at IS NULL AND expires_at > ?", hash, now).Update("consumed_at", now)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func (r *Repository) CreateProductionOAuthSession(row *model.ProductionOAuthSession) error {
	return r.db.Create(row).Error
}

func (r *Repository) ProductionOAuthAccess(hash string) (*model.ProductionOAuthSession, error) {
	var row model.ProductionOAuthSession
	err := r.db.First(&row, "access_hash = ?", hash).Error
	return &row, err
}

func (r *Repository) ProductionOAuthRefresh(hash string) (*model.ProductionOAuthSession, bool, error) {
	var row model.ProductionOAuthSession
	err := r.db.First(&row, "refresh_hash = ?", hash).Error
	if err == nil {
		return &row, false, nil
	}
	if err != gorm.ErrRecordNotFound {
		return nil, false, err
	}
	var used model.ProductionOAuthRefreshUse
	if err = r.db.First(&used, "hash = ?", hash).Error; err != nil {
		return nil, false, err
	}
	err = r.db.First(&row, "credential_id = ?", used.CredentialID).Error
	return &row, true, err
}

func (r *Repository) RotateProductionOAuthSession(row *model.ProductionOAuthSession, oldHash string) error {
	result := r.db.Model(&model.ProductionOAuthSession{}).Where("credential_id = ? AND refresh_hash = ?", row.CredentialID, oldHash).Updates(map[string]any{"access_hash": row.AccessHash, "refresh_hash": row.RefreshHash, "access_expires_at": row.AccessExpiresAt})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return r.db.Create(&model.ProductionOAuthRefreshUse{Hash: oldHash, CredentialID: row.CredentialID}).Error
}
