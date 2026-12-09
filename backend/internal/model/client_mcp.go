package model

import "time"

// 每个空间单独保存委托与累计用量，团队钱包不能借用个人空间的授权。
type ClientMCPWorkspaceGrant struct {
	CredentialID          string `json:"-" gorm:"primaryKey;size:36"`
	WorkspaceID           string `json:"workspaceId" gorm:"primaryKey;size:100"`
	Read                  bool   `json:"read"`
	Write                 bool   `json:"write"`
	Generate              bool   `json:"generate"`
	BudgetMicrocredits    int64  `json:"budgetMicrocredits"`
	MaxTasks              int64  `json:"maxTasks"`
	MaxVideoSeconds       int64  `json:"maxVideoSeconds"`
	CommittedMicrocredits int64  `json:"committedMicrocredits"`
	TasksUsed             int64  `json:"tasksUsed"`
	VideoSecondsUsed      int64  `json:"videoSecondsUsed"`
}

// 调用回执与画布变更、任务和用量同事务保存，重连不能再次执行。
type ClientMCPCall struct {
	CredentialID string `gorm:"primaryKey;size:36"`
	Key          string `gorm:"primaryKey;size:120"`
	WorkspaceID  string `gorm:"size:100"`
	CanvasID     string `gorm:"size:100"`
	Tool         string `gorm:"size:80"`
	Fingerprint  string `gorm:"size:64"`
	ResultJSON   string `gorm:"type:text"`
	CreatedAt    time.Time
}

// 预检冻结有效任务规格和报价，启动只接受预检身份。
type ClientMCPMediaPreview struct {
	ID                string `gorm:"primaryKey;size:36"`
	CredentialID      string `gorm:"index;size:36"`
	WorkspaceID       string `gorm:"size:100"`
	CanvasID          string `gorm:"size:100"`
	RequestJSON       string `gorm:"type:text"`
	PlanJSON          string `gorm:"type:text"`
	ResolvedHash      string `gorm:"size:64"`
	Digest            string `gorm:"size:64"`
	QuoteMicrocredits int64
	VideoSeconds      int64
	ExpiresAt         time.Time `gorm:"index"`
	TaskID            string    `gorm:"size:100"`
}
