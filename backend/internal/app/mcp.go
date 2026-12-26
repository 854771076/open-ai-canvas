package app

import (
	"context"
	"log"

	mcpintegration "yingce/backend/internal/integrations/mcp"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

type MCPTemplateInput = mcpintegration.TemplateInput
type MCPTemplateView = mcpintegration.TemplateView
type MCPConnectionInput = mcpintegration.ConnectionInput
type MCPConnectionView = mcpintegration.ConnectionView

type MCPUsageGuideUpdateResult struct {
	SkillID      string `json:"skillId"`
	SkillName    string `json:"skillName"`
	UserCount    int    `json:"userCount"`
	SkippedCount int    `json:"skippedCount"`
}

func (s *Service) mcpDomain() *mcpintegration.Service {
	return mcpintegration.New(s.repo, s.encryptSettingSecret, s.decryptSettingSecret, s.coordinator)
}

func (s *Service) requireMCPActor(actor *model.User, admin bool) error {
	if actor == nil || actor.ID == "" {
		return Unauthorized("请先登录")
	}
	if admin {
		return s.RequireAdmin(actor)
	}
	return nil
}

func (s *Service) MCPCatalog(actor *model.User, admin bool) ([]MCPTemplateView, error) {
	if err := s.requireMCPActor(actor, admin); err != nil {
		return nil, err
	}
	return s.mcpDomain().Catalog(admin)
}

func (s *Service) SaveMCPTemplate(actor *model.User, id string, input MCPTemplateInput) (MCPTemplateView, error) {
	if err := s.requireMCPActor(actor, true); err != nil {
		return MCPTemplateView{}, err
	}
	var view MCPTemplateView
	err := s.repo.Transaction(func(repo *repository.Repository) error {
		var err error
		view, err = mcpintegration.New(repo, s.encryptSettingSecret, s.decryptSettingSecret, s.coordinator).SaveTemplate(id, input)
		if err != nil {
			return err
		}
		event, err := newAdminAuditEvent(actor, "mcp.catalog.save", "mcp_template", view.ID, "保存 MCP 市场配置", map[string]any{"published": view.Published, "parameterCount": len(view.Parameters)})
		if err != nil {
			return err
		}
		return repo.AppendAdminAudit(event)
	})
	return view, err
}

func (s *Service) DeleteMCPTemplate(actor *model.User, id string) error {
	if err := s.requireMCPActor(actor, true); err != nil {
		return err
	}
	return s.repo.Transaction(func(repo *repository.Repository) error {
		if err := mcpintegration.New(repo, s.encryptSettingSecret, s.decryptSettingSecret, s.coordinator).DeleteTemplate(id); err != nil {
			return err
		}
		event, err := newAdminAuditEvent(actor, "mcp.catalog.delete", "mcp_template", id, "删除 MCP 市场配置", nil)
		if err != nil {
			return err
		}
		return repo.AppendAdminAudit(event)
	})
}

func (s *Service) MCPConnections(actor *model.User, admin bool) ([]MCPConnectionView, error) {
	if err := s.requireMCPActor(actor, admin); err != nil {
		return nil, err
	}
	return s.mcpDomain().Connections(actor.ID, admin)
}

func (s *Service) SaveMCPConnection(actor *model.User, id string, admin bool, input MCPConnectionInput) (MCPConnectionView, error) {
	if err := s.requireMCPActor(actor, admin); err != nil {
		return MCPConnectionView{}, err
	}
	if !admin {
		view, err := s.mcpDomain().SaveConnection(actor.ID, id, false, input)
		if err == nil && id == "" {
			s.installMCPUsageGuide(actor.ID)
		}
		return view, err
	}
	var view MCPConnectionView
	err := s.repo.Transaction(func(repo *repository.Repository) error {
		var err error
		view, err = mcpintegration.New(repo, s.encryptSettingSecret, s.decryptSettingSecret, s.coordinator).SaveConnection(actor.ID, id, true, input)
		if err != nil {
			return err
		}
		event, err := newAdminAuditEvent(actor, "mcp.connection.save", "mcp_connection", view.ID, "保存平台 MCP 连接", map[string]any{"enabled": view.Enabled, "allowedTools": view.AllowedTools, "revision": view.Revision})
		if err != nil {
			return err
		}
		return repo.AppendAdminAudit(event)
	})
	if err == nil && id == "" {
		s.installMCPUsageGuide(view.AllowedUserIDs...)
	}
	return view, err
}

// installMCPUsageGuide adds the built-in MCP usage guide when a new connection
// is created. A failure must not turn an otherwise saved MCP connection into a
// failed install; the next run simply falls back to the regular tool contract.
func (s *Service) installMCPUsageGuide(userIDs ...string) {
	seen := make(map[string]bool, len(userIDs))
	for _, userID := range userIDs {
		if userID == "" || seen[userID] {
			continue
		}
		seen[userID] = true
		if _, err := s.SetSkillAdded(userID, model.MCPUsageGuideSkillID, true); err != nil {
			log.Printf("mcp usage guide auto-install skipped: %v", err)
		}
	}
}

// UpdateMCPUsageGuide is the explicit repair/update path for connections that
// predate automatic installation. Users refresh their own guide; platform
// admins refresh it for every user granted a platform connection.
func (s *Service) UpdateMCPUsageGuide(actor *model.User, admin bool) (MCPUsageGuideUpdateResult, error) {
	if err := s.requireMCPActor(actor, admin); err != nil {
		return MCPUsageGuideUpdateResult{}, err
	}
	result := MCPUsageGuideUpdateResult{SkillID: model.MCPUsageGuideSkillID, SkillName: "MCP 工具使用规范"}
	if !admin {
		connections, err := s.mcpDomain().Connections(actor.ID, false)
		if err != nil {
			return result, err
		}
		if len(connections) == 0 {
			return result, BadAuthRequest("请先安装或添加一个 MCP 连接")
		}
		item, err := s.SetSkillAdded(actor.ID, model.MCPUsageGuideSkillID, true)
		if err != nil {
			return result, err
		}
		result.SkillName, result.UserCount = item.SkillName, 1
		return result, nil
	}
	connections, err := s.mcpDomain().Connections(actor.ID, true)
	if err != nil {
		return result, err
	}
	seen := map[string]bool{}
	var lastErr error
	for _, connection := range connections {
		for _, userID := range connection.AllowedUserIDs {
			if userID == "" || seen[userID] {
				continue
			}
			seen[userID] = true
			item, err := s.SetSkillAdded(userID, model.MCPUsageGuideSkillID, true)
			if err != nil {
				result.SkippedCount++
				lastErr = err
				continue
			}
			result.SkillName = item.SkillName
			result.UserCount++
		}
	}
	if len(seen) == 0 {
		return result, BadAuthRequest("当前没有获授权使用平台 MCP 的用户")
	}
	if result.UserCount == 0 && lastErr != nil {
		return result, lastErr
	}
	return result, nil
}

func (s *Service) DeleteMCPConnection(actor *model.User, id string, admin bool) error {
	if err := s.requireMCPActor(actor, admin); err != nil {
		return err
	}
	if !admin {
		return s.mcpDomain().DeleteConnection(actor.ID, id, false)
	}
	return s.repo.Transaction(func(repo *repository.Repository) error {
		if err := mcpintegration.New(repo, s.encryptSettingSecret, s.decryptSettingSecret, s.coordinator).DeleteConnection(actor.ID, id, true); err != nil {
			return err
		}
		event, err := newAdminAuditEvent(actor, "mcp.connection.delete", "mcp_connection", id, "删除平台 MCP 连接", nil)
		if err != nil {
			return err
		}
		return repo.AppendAdminAudit(event)
	})
}

func (s *Service) TestMCPConnection(ctx context.Context, actor *model.User, id string, admin bool) (MCPConnectionView, error) {
	if err := s.requireMCPActor(actor, admin); err != nil {
		return MCPConnectionView{}, err
	}
	return s.mcpDomain().TestConnection(ctx, actor.ID, id, admin)
}
