package model

import "time"

// 生产客户端与后台管理客户端独立注册，生产授权不能兑换管理权限。
type ProductionOAuthClient struct {
	ID               string `gorm:"primaryKey;size:100"`
	Name             string `gorm:"size:120"`
	RedirectURIsJSON string `gorm:"type:text"`
	CreatedAt        time.Time
}

func (ProductionOAuthClient) TableName() string { return "production_oauth_clients" }

// 授权码只存摘要；额度和有效期在用户确认时冻结，兑换不能重新指定。
type ProductionOAuthCode struct {
	ID                  string `gorm:"primaryKey;size:64"`
	ClientID            string `gorm:"size:100"`
	UserID              string `gorm:"index;size:36"`
	RedirectURI         string `gorm:"type:text"`
	Resource            string `gorm:"type:text"`
	Challenge           string `gorm:"size:100"`
	AuthorizationJSON   string `gorm:"type:text"`
	CredentialExpiresAt time.Time
	ExpiresAt           time.Time `gorm:"index"`
	ConsumedAt          *time.Time
}

func (ProductionOAuthCode) TableName() string { return "production_oauth_codes" }

// Access 和 Refresh 轮换时仍指向同一有限授权，不能重置累计用量。
type ProductionOAuthSession struct {
	CredentialID    string `gorm:"primaryKey;size:36"`
	ClientID        string `gorm:"size:100"`
	AccessHash      string `gorm:"uniqueIndex;size:64"`
	RefreshHash     string `gorm:"uniqueIndex;size:64"`
	AccessExpiresAt time.Time
}

func (ProductionOAuthSession) TableName() string { return "production_oauth_sessions" }

// 已消费的 Refresh 摘要用于检测重放并撤销原有限授权。
type ProductionOAuthRefreshUse struct {
	Hash         string `gorm:"primaryKey;size:64"`
	CredentialID string `gorm:"index;size:36"`
}

func (ProductionOAuthRefreshUse) TableName() string { return "production_oauth_refresh_uses" }
