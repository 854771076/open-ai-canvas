package repository

import (
	"errors"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

// CanvasProjectForAgent 只扩展 Agent 的画布查询，不改变个人内容 API 的归属校验。
// 团队、公司、所有者和成员的有效状态统一复用团队目录查询，避免离队后继续读写。
func (r *Repository) CanvasProjectForAgent(userID, id string, metadataOnly bool) (*model.CanvasProject, error) {
	var project *model.CanvasProject
	var err error
	if metadataOnly {
		project, err = r.CanvasProjectMetadataForUser(userID, id)
	} else {
		project, err = r.CanvasProjectForUser(userID, id)
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return project, err
	}
	var shared model.CanvasProject
	// 先确认对象确实属于团队，再查询成员关系；个人画布与缺失对象不依赖团队表。
	err = r.db.Select("id", "user_id", "project_id", "title", "revision", "created_at", "updated_at").
		First(&shared, "id = ? AND user_id LIKE ?", id, model.TeamContentKey("%")).Error
	if err != nil {
		return nil, err
	}
	teamID, _ := model.TeamIDFromContentKey(shared.UserID)
	if _, err := r.TeamMembershipForUser(teamID, userID); err != nil {
		return nil, err
	}
	if metadataOnly {
		return &shared, nil
	}
	return r.CanvasProjectForUser(shared.UserID, id)
}
