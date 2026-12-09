package handler

import (
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"yingce/backend/internal/service"
)

func RegisterProductionMetadata(r *gin.Engine, svc *service.Service) {
	r.GET("/.well-known/oauth-protected-resource/api/production/mcp", productionResourceMetadata)
	r.GET("/.well-known/oauth-authorization-server/api/production/oauth", productionAuthorizationMetadata)
}

func productionResourceMetadata(c *gin.Context) {
	base, err := service.AssistantBaseURL()
	if err != nil {
		failService(c, err)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(200, gin.H{"resource": base + "/api/production/mcp", "authorization_servers": []string{base + "/api/production/oauth"}, "scopes_supported": service.ClientMCPScopes, "bearer_methods_supported": []string{"header"}})
}

func productionAuthorizationMetadata(c *gin.Context) {
	base, err := service.AssistantBaseURL()
	if err != nil {
		failService(c, err)
		return
	}
	prefix := base + "/api/production/oauth"
	c.Header("Cache-Control", "no-store")
	c.JSON(200, gin.H{"issuer": prefix, "authorization_endpoint": prefix + "/authorize", "token_endpoint": prefix + "/token", "registration_endpoint": prefix + "/register", "response_types_supported": []string{"code"}, "grant_types_supported": []string{"authorization_code", "refresh_token"}, "code_challenge_methods_supported": []string{"S256"}, "token_endpoint_auth_methods_supported": []string{"none"}, "scopes_supported": service.ClientMCPScopes})
}

func productionAuthRequest(q url.Values) service.ProductionOAuthRequest {
	return service.ProductionOAuthRequest{ClientID: q.Get("client_id"), RedirectURI: q.Get("redirect_uri"), ResponseType: q.Get("response_type"), Resource: q.Get("resource"), Scope: q.Get("scope"), State: q.Get("state"), Challenge: q.Get("code_challenge"), ChallengeMethod: q.Get("code_challenge_method")}
}

// 凭据签发只接受同源会话，生产 Bearer 不能自行授权或扩大额度。
func productionConsentUser(c *gin.Context, svc *service.Service, write bool) (*service.ProductionPrincipal, error) {
	if c.GetHeader("Authorization") != "" {
		return nil, service.Forbidden("生产授权需要本人浏览器登录")
	}
	return productionPrincipal(c, svc, write)
}

func registerProductionOAuth(g *gin.RouterGroup, svc *service.Service) {
	g.GET("/oauth/resource-metadata", productionResourceMetadata)
	g.GET("/oauth/metadata", productionAuthorizationMetadata)
	g.POST("/oauth/register", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		if !enforceRateLimit(c, "production-register:"+c.ClientIP(), 10, time.Hour) {
			return
		}
		var req struct {
			Name          string   `json:"client_name"`
			Redirects     []string `json:"redirect_uris"`
			AuthMethod    string   `json:"token_endpoint_auth_method"`
			GrantTypes    []string `json:"grant_types"`
			ResponseTypes []string `json:"response_types"`
			Scope         string   `json:"scope"`
		}
		if !assistantDecodeObject(c, &req, true) {
			return
		}
		valid := req.AuthMethod == "" || req.AuthMethod == "none"
		for _, scope := range strings.Fields(req.Scope) {
			valid = valid && slices.Contains(service.ClientMCPScopes, scope)
		}
		for _, v := range req.GrantTypes {
			valid = valid && (v == "authorization_code" || v == "refresh_token")
		}
		for _, v := range req.ResponseTypes {
			valid = valid && v == "code"
		}
		if !valid {
			c.JSON(400, gin.H{"error": "invalid_client_metadata"})
			return
		}
		row, err := svc.RegisterProductionClient(req.Name, req.Redirects)
		if err != nil {
			c.JSON(400, gin.H{"error": "invalid_client_metadata"})
			return
		}
		c.JSON(201, gin.H{"client_id": row.ID, "client_name": row.Name, "redirect_uris": req.Redirects, "grant_types": []string{"authorization_code", "refresh_token"}, "response_types": []string{"code"}, "token_endpoint_auth_method": "none", "scope": strings.Join(service.ClientMCPScopes, " ")})
	})
	g.GET("/oauth/authorize", func(c *gin.Context) {
		base, err := service.AssistantBaseURL()
		if err != nil {
			failService(c, err)
			return
		}
		if len(c.Request.URL.RawQuery) > 8192 {
			failService(c, service.BadAuthRequest("授权请求过大"))
			return
		}
		c.Header("Cache-Control", "no-store")
		c.Header("Referrer-Policy", "no-referrer")
		query := c.Request.URL.Query()
		query.Set("section", "production")
		query.Set("authorize", "1")
		c.Redirect(http.StatusFound, base+"/settings?"+query.Encode())
	})
	g.GET("/oauth/consent", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		p, err := productionConsentUser(c, svc, false)
		if err != nil {
			failService(c, err)
			return
		}
		out, err := svc.PreviewProductionAuthorization(p.UserID, productionAuthRequest(c.Request.URL.Query()))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, out)
	})
	g.POST("/oauth/consent", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		p, err := productionConsentUser(c, svc, true)
		if err != nil {
			failService(c, err)
			return
		}
		var req struct {
			service.ProductionOAuthRequest
			service.ProductionTokenRequest
			Approve *bool `json:"approve"`
		}
		if !assistantDecode(c, &req) {
			return
		}
		if req.Approve == nil {
			failService(c, service.BadAuthRequest("请选择授权或拒绝"))
			return
		}
		target, err := svc.AuthorizeProduction(p.UserID, req.ProductionOAuthRequest, req.ProductionTokenRequest, *req.Approve)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"redirectUrl": target})
	})
	g.POST("/oauth/token", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		c.Header("Pragma", "no-cache")
		if !enforceRateLimit(c, "production-oauth-token:"+c.ClientIP(), 60, time.Minute) {
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
		if err := c.Request.ParseForm(); err != nil {
			c.JSON(400, gin.H{"error": "invalid_request"})
			return
		}
		token, err := svc.ExchangeProductionToken(service.AssistantOAuthTokenRequest{GrantType: c.PostForm("grant_type"), ClientID: c.PostForm("client_id"), Code: c.PostForm("code"), RedirectURI: c.PostForm("redirect_uri"), Verifier: c.PostForm("code_verifier"), Resource: c.PostForm("resource"), RefreshToken: c.PostForm("refresh_token"), Scope: c.PostForm("scope")})
		if err != nil {
			c.JSON(400, gin.H{"error": "invalid_grant", "error_description": "生产授权无效，请重新登录授权"})
			return
		}
		c.JSON(200, token)
	})
}
