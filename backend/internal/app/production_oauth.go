package app

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

const ProductionOAuthScope = "production"

type ProductionOAuthRequest struct {
	ClientID        string `json:"client_id"`
	RedirectURI     string `json:"redirect_uri"`
	ResponseType    string `json:"response_type"`
	Resource        string `json:"resource"`
	Scope           string `json:"scope"`
	State           string `json:"state"`
	Challenge       string `json:"code_challenge"`
	ChallengeMethod string `json:"code_challenge_method"`
}

type ProductionOAuthTokenResponse struct {
	AccessToken  string `json:"access_token"`
	TokenType    string `json:"token_type"`
	ExpiresIn    int    `json:"expires_in"`
	Scope        string `json:"scope"`
	RefreshToken string `json:"refresh_token"`
	CredentialID string `json:"credential_id"`
}

func (s *Service) RegisterProductionClient(name string, redirects []string) (*model.ProductionOAuthClient, error) {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 80 || len(redirects) == 0 || len(redirects) > 10 {
		return nil, BadAuthRequest("填写客户端名称及有效回调地址")
	}
	for _, uri := range redirects {
		if !validAssistantRedirect(uri) {
			return nil, BadAuthRequest("回调必须为 HTTPS 或本机回环 HTTP 地址")
		}
	}
	row := &model.ProductionOAuthClient{ID: "pspc_" + assistantSecret(), Name: name, RedirectURIsJSON: assistantJSON(redirects), CreatedAt: time.Now()}
	return row, s.repo.CreateProductionOAuthClient(row)
}

func productionOAuthResource(resource string) (string, error) {
	base, err := AssistantBaseURL()
	if err != nil {
		return "", err
	}
	target := base + "/api/production/mcp"
	if resource != "" && resource != target {
		return "", BadAuthRequest("生产授权的资源地址不匹配")
	}
	return target, nil
}

func (s *Service) validateProductionAuthorization(req *ProductionOAuthRequest) (*model.ProductionOAuthClient, error) {
	resource, err := productionOAuthResource(req.Resource)
	if err != nil {
		return nil, err
	}
	req.Resource = resource
	if req.Scope == "" {
		req.Scope = ProductionOAuthScope
	}
	if req.ResponseType != "code" || req.ChallengeMethod != "S256" || !assistantPKCE.MatchString(req.Challenge) || len(req.State) > 2048 || validateClientMCPScopes(strings.Fields(req.Scope)) != nil {
		return nil, BadAuthRequest("无效的生产 OAuth 授权参数")
	}
	client, err := s.repo.ProductionOAuthClient(req.ClientID)
	if err != nil {
		return nil, BadAuthRequest("未知生产 OAuth 客户端")
	}
	for _, uri := range assistantScopes(client.RedirectURIsJSON) {
		if uri == req.RedirectURI {
			return client, nil
		}
	}
	return nil, BadAuthRequest("生产回调地址未注册")
}

func (s *Service) PreviewProductionAuthorization(userID string, req ProductionOAuthRequest) (map[string]any, error) {
	if _, err := s.productionUser(&ProductionPrincipal{UserID: userID}, false); err != nil {
		return nil, err
	}
	client, err := s.validateProductionAuthorization(&req)
	if err != nil {
		return nil, err
	}
	var teams any
	if enabled, featureErr := s.FeatureEnabled(FeatureTeams); featureErr != nil {
		return nil, featureErr
	} else if enabled {
		teams, err = s.ListMyTeams(userID)
		if err != nil {
			return nil, err
		}
	}
	return map[string]any{"clientName": client.Name, "clientId": client.ID, "redirectUri": req.RedirectURI, "resource": req.Resource, "scope": req.Scope, "scopeOptions": strings.Fields(req.Scope), "teams": teams}, nil
}

func (s *Service) AuthorizeProduction(userID string, req ProductionOAuthRequest, limits ProductionTokenRequest, approve bool) (string, error) {
	if _, err := s.productionUser(&ProductionPrincipal{UserID: userID}, false); err != nil {
		return "", err
	}
	client, err := s.validateProductionAuthorization(&req)
	if err != nil {
		return "", err
	}
	callback, _ := url.Parse(req.RedirectURI)
	query := callback.Query()
	query.Set("state", req.State)
	query.Del("code")
	query.Del("error")
	if !approve {
		query.Set("error", "access_denied")
	} else {
		if len(limits.Scopes) == 0 {
			limits.Scopes = strings.Fields(req.Scope)
		}
		for _, scope := range limits.Scopes {
			if !slices.Contains(strings.Fields(req.Scope), scope) {
				return "", Forbidden("不能扩大客户端请求的权限")
			}
		}
		if err = s.validateClientMCPAuthorization(userID, &limits); err != nil {
			return "", err
		}
		if limits.Days < 1 || limits.Days > 365 {
			return "", BadAuthRequest("授权有效期需要 1–365 天")
		}
		// 名称来自已验证的客户端，不能让外部请求伪装成另一项授权。
		limits.Name = truncateRunes("OAuth: "+client.Name, 80)
		now := time.Now()
		code := assistantSecret()
		row := &model.ProductionOAuthCode{ID: assistantHash(code), ClientID: client.ID, UserID: userID, RedirectURI: req.RedirectURI, Resource: req.Resource, Challenge: req.Challenge, AuthorizationJSON: assistantJSON(limits), CredentialExpiresAt: now.Add(time.Duration(limits.Days) * 24 * time.Hour), ExpiresAt: now.Add(5 * time.Minute)}
		if err = s.repo.CreateProductionOAuthCode(row); err != nil {
			return "", err
		}
		query.Set("code", code)
	}
	callback.RawQuery = query.Encode()
	return callback.String(), nil
}

func (s *Service) ExchangeProductionToken(req AssistantOAuthTokenRequest) (*ProductionOAuthTokenResponse, error) {
	resource, err := productionOAuthResource(req.Resource)
	if err != nil {
		return nil, err
	}
	if req.Scope != "" && validateClientMCPScopes(strings.Fields(req.Scope)) != nil {
		return nil, BadAuthRequest("生产授权范围不匹配")
	}
	if req.GrantType == "refresh_token" {
		return s.refreshProductionToken(req)
	}
	if req.GrantType != "authorization_code" || !assistantVerifier.MatchString(req.Verifier) {
		return nil, BadAuthRequest("无效的授权码或 PKCE")
	}
	code, err := s.repo.ProductionOAuthCode(assistantHash(req.Code))
	if err != nil || code.ConsumedAt != nil || !code.ExpiresAt.After(time.Now()) || code.ClientID != req.ClientID || code.RedirectURI != req.RedirectURI || code.Resource != resource {
		return nil, BadAuthRequest("生产授权码已失效")
	}
	h := sha256.Sum256([]byte(req.Verifier))
	if base64.RawURLEncoding.EncodeToString(h[:]) != code.Challenge {
		return nil, BadAuthRequest("PKCE 校验失败")
	}
	var limits ProductionTokenRequest
	if err = json.Unmarshal([]byte(code.AuthorizationJSON), &limits); err != nil {
		return nil, err
	}
	if err = s.validateClientMCPAuthorization(code.UserID, &limits); err != nil {
		return nil, err
	}
	now := time.Now()
	// OAuth 与手动 Token 共用累计额度记录，刷新凭据不能重置已确认的授权用量。
	credential := &model.ProductionCredential{ID: newID(), UserID: code.UserID, Name: limits.Name, TokenHash: assistantHash(assistantSecret()), BudgetMicrocredits: limits.BudgetMicrocredits, MaxTasks: limits.MaxTasks, MaxVideoSeconds: limits.MaxVideoSeconds, ExpiresAt: code.CredentialExpiresAt, CreatedAt: now, UpdatedAt: now}
	credential.ScopesJSON = assistantJSON(limits.Scopes)
	tokens, session := productionOAuthTokens(credential.ID, code.ClientID, credential.ExpiresAt, strings.Join(limits.Scopes, " "))
	err = s.repo.Transaction(func(tx *repository.Repository) error {
		if err := tx.LockProductionOwner(code.UserID); err != nil {
			return err
		}
		items, err := tx.ProductionCredentials(code.UserID)
		if err != nil {
			return err
		}
		if len(items) >= 50 {
			return BadAuthRequest("生产凭据已达到 50 条上限")
		}
		if err = tx.ConsumeProductionOAuthCode(code.ID, now); err != nil {
			return err
		}
		if err = tx.CreateProductionCredential(credential); err != nil {
			return err
		}
		if err = createClientMCPGrants(tx, credential.ID, limits.Workspaces); err != nil {
			return err
		}
		return tx.CreateProductionOAuthSession(session)
	})
	if err != nil {
		return nil, BadAuthRequest("生产授权码已使用或授权失败")
	}
	return tokens, nil
}

func productionOAuthTokens(credentialID, clientID string, expiry time.Time, scope string) (*ProductionOAuthTokenResponse, *model.ProductionOAuthSession) {
	access, refresh := "pspa_"+assistantSecret(), "pspr_"+assistantSecret()
	accessExpiry := time.Now().Add(time.Hour)
	if expiry.Before(accessExpiry) {
		accessExpiry = expiry
	}
	return &ProductionOAuthTokenResponse{AccessToken: access, TokenType: "Bearer", ExpiresIn: int(time.Until(accessExpiry).Seconds()), Scope: scope, RefreshToken: refresh, CredentialID: credentialID}, &model.ProductionOAuthSession{CredentialID: credentialID, ClientID: clientID, AccessHash: assistantHash(access), RefreshHash: assistantHash(refresh), AccessExpiresAt: accessExpiry}
}

func (s *Service) authenticateProductionOAuth(token string) (*ProductionPrincipal, error) {
	if len(token) != 48 {
		return nil, Unauthorized("无效生产 OAuth Token")
	}
	session, err := s.repo.ProductionOAuthAccess(assistantHash(token))
	if err != nil || !session.AccessExpiresAt.After(time.Now()) {
		return nil, Unauthorized("生产 OAuth Token 已失效")
	}
	credential, err := s.repo.ProductionCredentialByID(session.CredentialID)
	if err != nil {
		return nil, Unauthorized("生产授权不存在")
	}
	p := &ProductionPrincipal{UserID: credential.UserID, CredentialID: credential.ID}
	_, err = s.productionUser(p, false)
	return p, err
}

func (s *Service) refreshProductionToken(req AssistantOAuthTokenRequest) (*ProductionOAuthTokenResponse, error) {
	if !strings.HasPrefix(req.RefreshToken, "pspr_") || len(req.RefreshToken) != 48 {
		return nil, BadAuthRequest("无效生产刷新凭据")
	}
	old := assistantHash(req.RefreshToken)
	var tokens *ProductionOAuthTokenResponse
	replayed := false
	err := s.repo.Transaction(func(tx *repository.Repository) error {
		session, _, err := tx.ProductionOAuthRefresh(old)
		if err != nil || session.ClientID != req.ClientID {
			return BadAuthRequest("生产刷新凭据不匹配")
		}
		credential, err := tx.ProductionCredentialByID(session.CredentialID)
		if err != nil {
			return err
		}
		if err = tx.LockProductionOwner(credential.UserID); err != nil {
			return err
		}
		// 获取所有者锁后重新读，避免并发刷新同时消费同一个令牌。
		session, used, err := tx.ProductionOAuthRefresh(old)
		if err != nil {
			return err
		}
		if used {
			replayed = true
			return tx.RevokeProductionCredential(credential.UserID, credential.ID)
		}
		credential, err = tx.ProductionCredentialByID(session.CredentialID)
		if err != nil || credential.RevokedAt != nil || !credential.ExpiresAt.After(time.Now()) {
			return BadAuthRequest("生产授权已失效")
		}
		u, err := tx.User(credential.UserID)
		if err != nil || u.Status != model.UserStatusActive {
			return Unauthorized("账号不可用")
		}
		var next *model.ProductionOAuthSession
		if req.Scope != "" {
			for _, scope := range strings.Fields(req.Scope) {
				if !slices.Contains(productionCredentialScopes(credential), scope) {
					return Forbidden("不能刷新未授权范围")
				}
			}
		}
		tokens, next = productionOAuthTokens(credential.ID, session.ClientID, credential.ExpiresAt, strings.Join(productionCredentialScopes(credential), " "))
		return tx.RotateProductionOAuthSession(next, old)
	})
	if err != nil || replayed {
		return nil, BadAuthRequest("生产刷新凭据已失效，请重新授权")
	}
	return tokens, nil
}
