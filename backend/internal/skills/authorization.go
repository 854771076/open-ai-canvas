package skills

import (
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
	"yingce/backend/internal/kernel"
	"yingce/backend/internal/model"
)

// IsAdministrator checks current persisted authorization, never a caller's cached role.
// Active ordinary users are not administrators; missing and disabled accounts are errors.
func (s *Service) IsAdministrator(userID string) (bool, error) {
	if strings.TrimSpace(userID) == "" {
		return false, kernel.Unauthorized("请先登录")
	}
	user, err := s.repo.User(userID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, kernel.Unauthorized("用户不存在，请重新登录")
	}
	if err != nil {
		return false, err
	}
	if user.Status != model.UserStatusActive {
		return false, kernel.Forbidden("账号已停用")
	}
	return user.Role == model.UserRoleAdmin, nil
}

// RequireSkillAccess is the shared boundary for an authenticated user's skill usage.
// Management operations use RequireAdministrator separately.
func (s *Service) RequireSkillAccess(userID string) error {
	if strings.TrimSpace(userID) == "" {
		return kernel.Unauthorized("请先登录")
	}
	user, err := s.repo.User(userID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return kernel.Unauthorized("用户不存在，请重新登录")
	}
	if err != nil {
		return err
	}
	if user.Status != model.UserStatusActive {
		return kernel.Forbidden("账号已停用")
	}
	return nil
}

// EnsureOfficialSkillInstalls is called by user-facing skill APIs after the
// active-account check. It is intentionally separate from RequireSkillAccess
// so authorization-only guards keep their no-side-effect contract.
func (s *Service) EnsureOfficialSkillInstalls(userID string) error {
	if err := s.RequireSkillAccess(userID); err != nil {
		return err
	}
	return s.ensureOfficialSkillInstalls(userID)
}

// ensureOfficialSkillInstalls gives every active user the official guides and
// workflow by default. Existing state rows, including explicit uninstalls and
// manual modes, are never overwritten.
func (s *Service) ensureOfficialSkillInstalls(userID string) error {
	if s.repo == nil {
		return nil
	}
	skills, err := s.repo.OfficialAutoInstallSkills(model.OfficialAutoInstallSkillIDs)
	if err != nil || len(skills) == 0 {
		return err
	}
	existing, err := s.repo.UserSkillStatesBySkillIDs(userID, model.OfficialAutoInstallSkillIDs)
	if err != nil {
		return err
	}
	have := make(map[string]bool, len(existing))
	for _, state := range existing {
		have[state.SkillID] = true
	}
	now := time.Now().UTC()
	states := make([]model.UserSkillState, 0, len(skills))
	for _, skill := range skills {
		if have[skill.ID] {
			continue
		}
		states = append(states, model.UserSkillState{
			ID: kernel.NewID(), UserID: userID, SkillID: skill.ID,
			InstalledVersionID: skill.CurrentVersionID, AutoUpdate: skill.AutoUpdate,
			Added: true, AgentMode: model.UserSkillAgentModeAuto, CreatedAt: now, UpdatedAt: now,
		})
	}
	return s.repo.EnsureOfficialSkillStates(states)
}

// RequireAdministrator is the shared boundary for skill management.
func (s *Service) RequireAdministrator(userID string) error {
	admin, err := s.IsAdministrator(userID)
	if err != nil {
		return err
	}
	if !admin {
		return kernel.Forbidden("只有管理员可以上传和管理技能")
	}
	return nil
}

func (s *Service) requireSkillAdmin(actor *model.User) error {
	if actor == nil {
		return kernel.Unauthorized("请先登录")
	}
	return s.RequireAdministrator(actor.ID)
}
