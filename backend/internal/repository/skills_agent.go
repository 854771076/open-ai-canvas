package repository

import (
	"strings"
	"time"

	"yingce/backend/internal/model"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// AgentSkillCatalogRow 是 Agent 技能目录需要的最小字段集：不取正文，避免每轮建目录时搬运整份 SKILL.md。
type AgentSkillCatalogRow struct {
	ID                string     `gorm:"column:id"`
	Status            int        `gorm:"column:status"`
	Name              string     `gorm:"column:name"`
	Description       string     `gorm:"column:description"`
	Tag               string     `gorm:"column:tag"`
	CurrentVersionID  string     `gorm:"column:current_version_id"`
	VersionLabel      string     `gorm:"column:version_label"`
	ContentHash       string     `gorm:"column:content_hash"`
	FileCount         int        `gorm:"column:file_count"`
	SortWeight        int        `gorm:"column:sort_weight"`
	OwnerID           string     `gorm:"column:owner_id"`
	InitialAddedCount int64      `gorm:"column:initial_added_count"`
	Added             bool       `gorm:"column:added"`
	AgentMode         string     `gorm:"column:agent_mode"`
	AgentUseCount     int64      `gorm:"column:agent_use_count"`
	AgentLastUsedAt   *time.Time `gorm:"column:agent_last_used_at"`
	InstalledAt       *time.Time `gorm:"column:installed_at"`
}

// SkillFilePathRow 是某个技能版本里的一个文件路径。
type SkillFilePathRow struct {
	SkillVersionID string `gorm:"column:skill_version_id"`
	Path           string `gorm:"column:path"`
	MimeType       string `gorm:"column:mime_type"`
	Size           int64  `gorm:"column:size"`
}

const agentSkillCatalogColumns = "skills.id, skills.status, skills.name, skills.description, skills.tag, skills.current_version_id, skills.version_label, " +
	"skills.content_hash, skills.file_count, skills.sort_weight, skills.owner_id, skills.initial_added_count, " +
	"COALESCE(user_skill_states.added, false) AS added, " +
	"user_skill_states.agent_mode, COALESCE(user_skill_states.agent_use_count, 0) AS agent_use_count, " +
	"user_skill_states.agent_last_used_at, user_skill_states.created_at AS installed_at"

// AgentSkillCatalogRows 返回用户技能库中启用的技能（自建 + 已安装的公开技能），口径与“我的技能”一致。
func (r *Repository) AgentSkillCatalogRows(userID string) ([]AgentSkillCatalogRow, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil, gorm.ErrRecordNotFound
	}
	var rows []AgentSkillCatalogRow
	err := r.installedAgentSkills(userID).Select(agentSkillCatalogColumns).
		Order("skills.id ASC").
		Scan(&rows).Error
	return rows, err
}

func (r *Repository) installedAgentSkills(userID string) *gorm.DB {
	return r.db.Model(&model.Skill{}).
		Joins("LEFT JOIN user_skill_states ON user_skill_states.skill_id = skills.id AND user_skill_states.user_id = ?", userID).
		Scopes(readableSkills).
		Where("skills.owner_id = ? OR (user_skill_states.added = ? AND skills.is_private = ?)", userID, true, false)
}

func (r *Repository) AgentAutoSkillVersions(userID string, limit int) (map[string]string, error) {
	type skillVersionRow struct{ ID, CurrentVersionID string }
	versions := make(map[string]string, len(model.PlatformGuideSkillIDs))
	// Public first-party guides are readable by every active user even before
	// they are added to the personal library. Explicit manual mode still opts a
	// guide out of automatic discovery; pinning or mentioning keeps it readable.
	var guides []skillVersionRow
	err := r.db.Model(&model.Skill{}).
		Select("skills.id, skills.current_version_id").
		Where("skills.id IN ? AND skills.owner_id = ? AND skills.source_type = ? AND skills.source = ? AND skills.status = ? AND skills.is_private = ? AND TRIM(skills.current_version_id) <> ''",
			model.PlatformGuideSkillIDs, model.PlatformGuideOwnerID, model.PlatformGuideSourceType, model.PlatformGuideSkillSource, model.SkillStatusEnabled, false).
		Where("NOT EXISTS (SELECT 1 FROM user_skill_states guide_states WHERE guide_states.user_id = ? AND guide_states.skill_id = skills.id AND TRIM(COALESCE(guide_states.agent_mode, '')) = ?)", strings.TrimSpace(userID), model.UserSkillAgentModeManual).
		Order("skills.sort_weight DESC, skills.id ASC").
		Scan(&guides).Error
	if err != nil {
		return nil, err
	}
	for _, row := range guides {
		if limit > 0 && len(versions) >= limit {
			return versions, nil
		}
		versions[row.ID] = row.CurrentVersionID
	}

	var installed []skillVersionRow
	err = r.installedAgentSkills(userID).Select("skills.id, skills.current_version_id").
		Where("TRIM(skills.current_version_id) <> '' AND COALESCE(TRIM(user_skill_states.agent_mode), '') <> ?", model.UserSkillAgentModeManual).
		Order("COALESCE(user_skill_states.agent_use_count, 0) DESC, skills.sort_weight DESC, user_skill_states.created_at DESC NULLS LAST, skills.id ASC").
		Limit(limit).Scan(&installed).Error
	if err != nil {
		return nil, err
	}
	for _, row := range installed {
		if limit > 0 && len(versions) >= limit {
			break
		}
		if _, exists := versions[row.ID]; !exists {
			versions[row.ID] = row.CurrentVersionID
		}
	}
	return versions, nil
}

// OfficialAutoInstallSkills returns only enabled, public first-party packages
// eligible for the default personal library install.
func (r *Repository) OfficialAutoInstallSkills(ids []string) ([]model.Skill, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	var skills []model.Skill
	err := r.db.Model(&model.Skill{}).
		Select("id, current_version_id, auto_update").
		Where("id IN ? AND status = ? AND owner_id = ? AND source_type = ? AND source = ? AND is_private = ? AND TRIM(current_version_id) <> ''",
			ids, model.SkillStatusEnabled, model.PlatformGuideOwnerID, model.PlatformGuideSourceType, model.PlatformGuideSkillSource, false).
		Order("sort_weight DESC, id ASC").
		Find(&skills).Error
	return skills, err
}

// EnsureOfficialSkillStates inserts default installs only when a user has no
// state row for the skill. ON CONFLICT DO NOTHING preserves explicit opt-outs
// (added=false) and any manual agent mode the user already chose.
func (r *Repository) EnsureOfficialSkillStates(states []model.UserSkillState) error {
	if len(states) == 0 {
		return nil
	}
	return r.db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "user_id"}, {Name: "skill_id"}},
		DoNothing: true,
	}).Create(&states).Error
}

// AgentSkillCatalogRowsByIDs 只取指定技能的目录字段，范围仍限于该用户可见的启用技能。
func (r *Repository) AgentSkillCatalogRowsByIDs(userID string, ids []string) ([]AgentSkillCatalogRow, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil, gorm.ErrRecordNotFound
	}
	if len(ids) == 0 {
		return nil, nil
	}
	var rows []AgentSkillCatalogRow
	err := r.db.Model(&model.Skill{}).
		Select(agentSkillCatalogColumns).
		Joins("LEFT JOIN user_skill_states ON user_skill_states.skill_id = skills.id AND user_skill_states.user_id = ?", userID).
		Scopes(readableSkills).Where("skills.id IN ?", ids).
		Where("skills.owner_id = ? OR skills.is_private = ?", userID, false).
		Scan(&rows).Error
	return rows, err
}

// MarketSkillCatalogRows 返回该用户尚未安装的公开启用技能，用于在对话里推荐安装。
func (r *Repository) MarketSkillCatalogRows(userID string, limit int) ([]AgentSkillCatalogRow, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil, gorm.ErrRecordNotFound
	}
	if limit <= 0 || limit > 2000 {
		limit = 2000
	}
	var rows []AgentSkillCatalogRow
	err := r.db.Model(&model.Skill{}).
		Select(agentSkillCatalogColumns).
		Joins("LEFT JOIN user_skill_states ON user_skill_states.skill_id = skills.id AND user_skill_states.user_id = ?", userID).
		Where("skills.status = ? AND skills.is_private = ? AND skills.owner_id <> ?", 1, false, userID).
		Where("COALESCE(user_skill_states.added, ?) = ?", false, false).
		Order("skills.sort_weight DESC").Order("skills.id ASC").
		Limit(limit).
		Scan(&rows).Error
	return rows, err
}

// SetUserSkillAgentMode 只改 agent_mode，不触碰安装、收藏和分类状态。
func (r *Repository) SetUserSkillAgentMode(state *model.UserSkillState) error {
	if state == nil || strings.TrimSpace(state.UserID) == "" || strings.TrimSpace(state.SkillID) == "" {
		return gorm.ErrRecordNotFound
	}
	return r.db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "user_id"}, {Name: "skill_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"agent_mode", "updated_at"}),
	}).Create(state).Error
}

// RecordUserSkillAgentUse 记录 Agent 实际读取过这些技能；没有安装状态行的技能（如自建技能旧数据）忽略。
func (r *Repository) RecordUserSkillAgentUse(userID string, skillIDs []string, at time.Time) error {
	userID = strings.TrimSpace(userID)
	if userID == "" || len(skillIDs) == 0 {
		return nil
	}
	return r.db.Model(&model.UserSkillState{}).
		Where("user_id = ? AND skill_id IN ?", userID, skillIDs).
		Updates(map[string]any{"agent_use_count": gorm.Expr("COALESCE(agent_use_count, 0) + 1"), "agent_last_used_at": at}).Error
}

// SkillFilePathsByVersionIDs 一次取回多个技能版本的文件清单（不含内容）。
func (r *Repository) SkillFilePathsByVersionIDs(versionIDs []string) (map[string][]SkillFilePathRow, error) {
	result := make(map[string][]SkillFilePathRow, len(versionIDs))
	if len(versionIDs) == 0 {
		return result, nil
	}
	var rows []SkillFilePathRow
	if err := r.db.Model(&model.SkillFile{}).
		Select("skill_version_id, path, mime_type, size").
		Where("skill_version_id IN ?", versionIDs).
		Order("path ASC").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, row := range rows {
		result[row.SkillVersionID] = append(result[row.SkillVersionID], row)
	}
	return result, nil
}
