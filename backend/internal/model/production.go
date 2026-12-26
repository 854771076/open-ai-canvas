package model

import "time"

// ProductionCredential 的额度是累计委托上限，创建新运行不会重置；只持久化令牌摘要。
type ProductionCredential struct {
	ID                    string                    `json:"id" gorm:"primaryKey;size:36"`
	UserID                string                    `json:"-" gorm:"index;size:36"`
	Name                  string                    `json:"name" gorm:"size:80"`
	TokenHash             string                    `json:"-" gorm:"uniqueIndex;size:64"`
	ScopesJSON            string                    `json:"-" gorm:"type:text"`
	Scopes                []string                  `json:"scopes" gorm:"-"`
	Workspaces            []ClientMCPWorkspaceGrant `json:"workspaces,omitempty" gorm:"-"`
	BudgetMicrocredits    int64                     `json:"budgetMicrocredits"`
	MaxTasks              int64                     `json:"maxTasks"`
	MaxVideoSeconds       int64                     `json:"maxVideoSeconds"`
	CommittedMicrocredits int64                     `json:"committedMicrocredits"`
	TasksUsed             int64                     `json:"tasksUsed"`
	VideoSecondsUsed      int64                     `json:"videoSecondsUsed"`
	ExpiresAt             time.Time                 `json:"expiresAt"`
	RevokedAt             *time.Time                `json:"revokedAt,omitempty"`
	CreatedAt             time.Time                 `json:"createdAt"`
	UpdatedAt             time.Time                 `json:"updatedAt"`
}

// ProductionPreview 冻结经过校验的请求，启动只接受该快照，避免客户端换参数复用授权。
type ProductionPreview struct {
	ID           string    `json:"id" gorm:"primaryKey;size:36"`
	UserID       string    `json:"-" gorm:"index;size:36"`
	CredentialID string    `json:"-" gorm:"size:36"`
	Digest       string    `json:"digest" gorm:"size:64"`
	RequestJSON  string    `json:"-" gorm:"type:text"`
	ExpiresAt    time.Time `json:"expiresAt" gorm:"index"`
	CreatedAt    time.Time `json:"createdAt"`
}

type ProductionRun struct {
	ID                    string    `json:"id" gorm:"primaryKey;size:36"`
	UserID                string    `json:"-" gorm:"index;size:36;uniqueIndex:idx_production_request,priority:1"`
	RequestKey            string    `json:"-" gorm:"size:160;uniqueIndex:idx_production_request,priority:2"`
	Fingerprint           string    `json:"-" gorm:"size:64"`
	CredentialID          string    `json:"credentialId,omitempty" gorm:"index;size:36"`
	ProjectID             string    `json:"projectId" gorm:"uniqueIndex;size:36"`
	PreviewID             string    `json:"previewId" gorm:"size:36;uniqueIndex"`
	Name                  string    `json:"name" gorm:"size:80"`
	Status                string    `json:"status" gorm:"index;size:24"`
	Reason                string    `json:"reason,omitempty" gorm:"size:160"`
	ConfigJSON            string    `json:"-" gorm:"type:text"`
	BudgetMicrocredits    int64     `json:"budgetMicrocredits"`
	MaxTasks              int64     `json:"maxTasks"`
	MaxVideoSeconds       int64     `json:"maxVideoSeconds"`
	CommittedMicrocredits int64     `json:"committedMicrocredits"`
	TasksUsed             int64     `json:"tasksUsed"`
	VideoSecondsUsed      int64     `json:"videoSecondsUsed"`
	Revision              int64     `json:"revision"`
	CreatedAt             time.Time `json:"createdAt"`
	UpdatedAt             time.Time `json:"updatedAt"`
}

// ProductionAttempt 与任务、计费预留同事务创建，恢复时不凭内存重复占用。
type ProductionAttempt struct {
	TaskID               string `gorm:"primaryKey;size:36"`
	RunID                string `gorm:"index;size:36"`
	OrderID              string `gorm:"index;size:36"`
	ReservedMicrocredits int64
	VideoSeconds         int64
	CreatedAt            time.Time
}

type ProductionInput struct {
	ID           string    `json:"id" gorm:"primaryKey;size:36"`
	UserID       string    `json:"-" gorm:"index;size:36"`
	Name         string    `json:"name" gorm:"size:80"`
	Digest       string    `json:"digest" gorm:"size:64"`
	ChaptersJSON string    `json:"-" gorm:"type:text"`
	CreatedAt    time.Time `json:"createdAt"`
}

type ProductionEvent struct {
	ID        int64     `json:"id" gorm:"primaryKey;autoIncrement"`
	RunID     string    `json:"runId" gorm:"index;size:36"`
	Type      string    `json:"type" gorm:"size:40"`
	Payload   string    `json:"payload" gorm:"type:text"`
	CreatedAt time.Time `json:"createdAt"`
}

type ProductionCommand struct {
	RunID       string `gorm:"primaryKey;size:36"`
	Key         string `gorm:"primaryKey;size:120"`
	Fingerprint string `gorm:"size:64"`
	CreatedAt   time.Time
}
