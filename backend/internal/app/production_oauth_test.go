package app

import (
	"crypto/sha256"
	"encoding/base64"
	"net/url"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

func productionOAuthTestGrant(t *testing.T) (*Service, *gorm.DB, *ProductionOAuthTokenResponse, AssistantOAuthTokenRequest) {
	t.Helper()
	t.Setenv("CANVAS_PRODUCTION_ENABLED", "true")
	s, db, user := assistantTestService(t)
	client, err := s.RegisterProductionClient("生产测试", []string{"http://127.0.0.1:12345/callback"})
	if err != nil {
		t.Fatal(err)
	}
	verifier := strings.Repeat("p", 64)
	h := sha256.Sum256([]byte(verifier))
	req := ProductionOAuthRequest{ClientID: client.ID, RedirectURI: "http://127.0.0.1:12345/callback", ResponseType: "code", Challenge: base64.RawURLEncoding.EncodeToString(h[:]), ChallengeMethod: "S256"}
	for _, mutate := range []func(*ProductionOAuthRequest){func(r *ProductionOAuthRequest) { r.Resource = "https://canvas.example.test/api/admin-assistant/mcp" }, func(r *ProductionOAuthRequest) { r.Scope = "users:write" }, func(r *ProductionOAuthRequest) { r.ChallengeMethod = "plain" }, func(r *ProductionOAuthRequest) { r.RedirectURI += "/other" }} {
		bad := req
		mutate(&bad)
		if _, err = s.AuthorizeProduction(user.ID, bad, ProductionTokenRequest{}, true); err == nil {
			t.Fatal("非法请求签发了生产授权")
		}
	}
	limits := ProductionTokenRequest{ProductionLimits: ProductionLimits{BudgetMicrocredits: 1000000, MaxTasks: 20, MaxVideoSeconds: 60}, Days: 2}
	target, err := s.AuthorizeProduction(user.ID, req, limits, true)
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(target)
	exchange := AssistantOAuthTokenRequest{GrantType: "authorization_code", ClientID: client.ID, Code: u.Query().Get("code"), RedirectURI: req.RedirectURI, Verifier: verifier}
	tokens, err := s.ExchangeProductionToken(exchange)
	if err != nil {
		t.Fatal(err)
	}
	return s, db, tokens, exchange
}

func TestProductionOAuthRefreshPreservesLimitsAndRevocation(t *testing.T) {
	s, db, tokens, exchange := productionOAuthTestGrant(t)
	if err := db.Model(&model.ProductionCredential{}).Where("id = ?", tokens.CredentialID).Updates(map[string]any{"committed_microcredits": 123456, "tasks_used": 7, "video_seconds_used": 19}).Error; err != nil {
		t.Fatal(err)
	}
	before, _ := s.repo.ProductionCredentialByID(tokens.CredentialID)
	refresh := AssistantOAuthTokenRequest{GrantType: "refresh_token", ClientID: exchange.ClientID, RefreshToken: tokens.RefreshToken}
	wrong := refresh
	wrong.ClientID = "another-client"
	if _, err := s.ExchangeProductionToken(wrong); err == nil {
		t.Fatal("刷新未绑定原客户端")
	}
	wrong = refresh
	wrong.Resource = "https://canvas.example.test/api/admin-assistant/mcp"
	if _, err := s.ExchangeProductionToken(wrong); err == nil {
		t.Fatal("刷新未绑定生产资源")
	}
	fresh, err := s.ExchangeProductionToken(refresh)
	if err != nil {
		t.Fatal(err)
	}
	after, _ := s.repo.ProductionCredentialByID(tokens.CredentialID)
	if after.CommittedMicrocredits != 123456 || after.TasksUsed != 7 || after.VideoSecondsUsed != 19 || after.BudgetMicrocredits != before.BudgetMicrocredits || !after.ExpiresAt.Equal(before.ExpiresAt) || fresh.CredentialID != tokens.CredentialID {
		t.Fatal("刷新重置了额度、用量或有效期")
	}
	if err = s.RevokeProductionToken(after.UserID, after.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = s.AuthenticateProduction(fresh.AccessToken); err == nil {
		t.Fatal("撤销后访问凭据仍可用")
	}
	refresh.RefreshToken = fresh.RefreshToken
	if _, err = s.ExchangeProductionToken(refresh); err == nil {
		t.Fatal("撤销后可刷新凭据")
	}
}

func TestProductionOAuthExpiryAndInactiveUser(t *testing.T) {
	s, db, tokens, exchange := productionOAuthTestGrant(t)
	if err := db.Model(&model.ProductionOAuthSession{}).Where("credential_id = ?", tokens.CredentialID).Update("access_expires_at", time.Now().Add(-time.Minute)).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.AuthenticateProduction(tokens.AccessToken); err == nil {
		t.Fatal("过期访问凭据可用")
	}
	fresh, err := s.ExchangeProductionToken(AssistantOAuthTokenRequest{GrantType: "refresh_token", ClientID: exchange.ClientID, RefreshToken: tokens.RefreshToken})
	if err != nil {
		t.Fatal("原授权有效时应能刷新", err)
	}
	credential, _ := s.repo.ProductionCredentialByID(tokens.CredentialID)
	if err = db.Model(&model.User{}).Where("id = ?", credential.UserID).Update("status", "disabled").Error; err != nil {
		t.Fatal(err)
	}
	if _, err = s.AuthenticateProduction(fresh.AccessToken); err == nil {
		t.Fatal("停用用户仍可访问")
	}
	if _, err = s.ExchangeProductionToken(AssistantOAuthTokenRequest{GrantType: "refresh_token", ClientID: exchange.ClientID, RefreshToken: fresh.RefreshToken}); err == nil {
		t.Fatal("停用用户仍可刷新")
	}
	if err = db.Model(&model.User{}).Where("id = ?", credential.UserID).Update("status", model.UserStatusActive).Error; err != nil {
		t.Fatal(err)
	}
	if err = db.Model(&model.ProductionCredential{}).Where("id = ?", credential.ID).Update("expires_at", time.Now().Add(-time.Minute)).Error; err != nil {
		t.Fatal(err)
	}
	if _, err = s.ExchangeProductionToken(AssistantOAuthTokenRequest{GrantType: "refresh_token", ClientID: exchange.ClientID, RefreshToken: fresh.RefreshToken}); err == nil {
		t.Fatal("到期授权被刷新延长")
	}
}
