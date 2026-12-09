package app

import (
	"slices"
	"strings"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

var ClientMCPScopes = []string{"production", "canvas:read", "canvas:write", "canvas:generate"}

type ClientMCPWorkspaceRequest struct {
	WorkspaceID string `json:"workspaceId"`
	Read        bool   `json:"read"`
	Write       bool   `json:"write"`
	Generate    bool   `json:"generate"`
	ProductionLimits
}

func productionCredentialScopes(c *model.ProductionCredential) []string {
	if c.ScopesJSON == "" {
		return []string{"production"}
	}
	return assistantScopes(c.ScopesJSON)
}

func validateClientMCPScopes(scopes []string) error {
	if len(scopes) == 0 || len(scopes) > len(ClientMCPScopes) {
		return BadAuthRequest("请选择有效的 MCP 权限")
	}
	seen := map[string]bool{}
	for _, scope := range scopes {
		if !slices.Contains(ClientMCPScopes, scope) || seen[scope] {
			return BadAuthRequest("未知或重复的 MCP 权限")
		}
		seen[scope] = true
	}
	if (slices.Contains(scopes, "canvas:write") || slices.Contains(scopes, "canvas:generate")) && !slices.Contains(scopes, "canvas:read") {
		return BadAuthRequest("画布编辑和生成需要显式请求读取权限")
	}
	if slices.Contains(scopes, "canvas:generate") && !slices.Contains(scopes, "canvas:write") {
		return BadAuthRequest("画布生成需要显式请求编辑权限")
	}
	return nil
}

func (s *Service) validateClientMCPAuthorization(userID string, req *ProductionTokenRequest) error {
	if len(req.Scopes) == 0 {
		req.Scopes = []string{"production"}
	}
	if err := validateClientMCPScopes(req.Scopes); err != nil {
		return err
	}
	if slices.Contains(req.Scopes, "production") {
		if _, err := s.productionUser(&ProductionPrincipal{UserID: userID}, true); err != nil {
			return err
		}
		if err := validateProductionLimits(req.ProductionLimits); err != nil {
			return err
		}
	} else if _, err := s.productionUser(&ProductionPrincipal{UserID: userID}, false); err != nil {
		return err
	}
	if len(req.Workspaces) > 30 {
		return BadAuthRequest("最多授权 30 个空间")
	}
	seen := map[string]bool{}
	for _, grant := range req.Workspaces {
		if grant.WorkspaceID == "" || seen[grant.WorkspaceID] || !grant.Read {
			return BadAuthRequest("请选择唯一的空间并授予读取权限")
		}
		seen[grant.WorkspaceID] = true
		if !slices.Contains(req.Scopes, "canvas:read") || (grant.Write && !slices.Contains(req.Scopes, "canvas:write")) || (grant.Generate && (!grant.Write || !slices.Contains(req.Scopes, "canvas:generate"))) {
			return BadAuthRequest("空间权限超出本次授权范围")
		}
		if _, err := s.clientMCPWorkspaceOwner(s.repo, userID, grant.WorkspaceID); err != nil {
			return err
		}
		if grant.Generate {
			if err := validateProductionLimits(grant.ProductionLimits); err != nil {
				return err
			}
		}
	}
	if slices.Contains(req.Scopes, "canvas:read") && len(req.Workspaces) == 0 {
		return BadAuthRequest("请选择允许访问的空间")
	}
	return nil
}

func (s *Service) clientMCPWorkspaceOwner(repo *repository.Repository, userID, workspace string) (string, error) {
	if workspace == "personal" {
		return userID, nil
	}
	if err := s.RequireFeature(FeatureTeams); err != nil {
		return "", err
	}
	if workspace == "" || strings.TrimSpace(workspace) != workspace {
		return "", BadAuthRequest("需要明确的 workspaceId（personal 或团队 ID）")
	}
	if _, err := teamMemberAccess(repo, userID, workspace, false); err != nil {
		return "", err
	}
	return model.TeamContentKey(workspace), nil
}

func createClientMCPGrants(repo *repository.Repository, credential string, requests []ClientMCPWorkspaceRequest) error {
	for _, req := range requests {
		grant := model.ClientMCPWorkspaceGrant{CredentialID: credential, WorkspaceID: req.WorkspaceID, Read: req.Read, Write: req.Write, Generate: req.Generate, BudgetMicrocredits: req.BudgetMicrocredits, MaxTasks: req.MaxTasks, MaxVideoSeconds: req.MaxVideoSeconds}
		if err := repo.CreateClientMCPGrant(&grant); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) clientMCPAuthorize(repo *repository.Repository, p *ProductionPrincipal, workspace, permission string) (string, error) {
	txService := &Service{repo: repo}
	if _, err := txService.productionUser(p, false); err != nil {
		return "", err
	}
	if p.CredentialID == "" {
		return "", Forbidden("客户端 MCP 需要独立授权凭据")
	}
	c, err := repo.ProductionCredentialByID(p.CredentialID)
	if err != nil {
		return "", err
	}
	if !slices.Contains(productionCredentialScopes(c), permission) {
		return "", Forbidden("凭据未授予此画布能力，请重新授权")
	}
	grant, err := repo.ClientMCPGrant(p.CredentialID, workspace)
	if err != nil {
		return "", Forbidden("凭据未授权此空间")
	}
	if !grant.Read || (permission == "canvas:write" && !grant.Write) || (permission == "canvas:generate" && !grant.Generate) {
		return "", Forbidden("空间权限不足")
	}
	return txService.clientMCPWorkspaceOwner(repo, p.UserID, workspace)
}
