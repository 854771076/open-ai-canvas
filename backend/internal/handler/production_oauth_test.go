package handler

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"yingce/backend/internal/service"
)

func productionExchange(r http.Handler, params url.Values) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/production/oauth/token", strings.NewReader(params.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func TestProductionOAuthBrowserToMCPAndRefresh(t *testing.T) {
	r, svc, _ := productionHTTPFixture(t)
	for _, bearer := range []string{"", "expired"} {
		w := assistantHTTPRequest(r, "POST", "/api/production/mcp", "", bearer, "", map[string]any{})
		if w.Code != 401 || !strings.Contains(w.Header().Get("WWW-Authenticate"), "resource_metadata=\"https://canvas.example.test/.well-known/oauth-protected-resource/api/production/mcp\"") {
			t.Fatal("缺失或失效凭据未引导 OAuth 发现")
		}
	}
	for _, path := range []string{"/.well-known/oauth-protected-resource/api/production/mcp", "/.well-known/oauth-authorization-server/api/production/oauth"} {
		w := assistantHTTPRequest(r, "GET", path, "", "", "", nil)
		if w.Code != 200 || strings.Contains(w.Body.String(), "admin-assistant") {
			t.Fatal("生产 OAuth 发现错误或泄漏管理资源")
		}
	}
	w := assistantHTTPRequest(r, "POST", "/api/production/oauth/register", "", "", "", map[string]any{"client_name": "OAuth 测试客户端", "redirect_uris": []string{"http://127.0.0.1:12345/callback"}, "grant_types": []string{"authorization_code", "refresh_token"}, "application_type": "native"})
	var registered struct {
		ClientID string `json:"client_id"`
	}
	if w.Code != 201 || json.Unmarshal(w.Body.Bytes(), &registered) != nil || registered.ClientID == "" {
		t.Fatal("无法动态注册生产 OAuth 客户端")
	}
	verifier := strings.Repeat("v", 64)
	hash := sha256.Sum256([]byte(verifier))
	params := map[string]any{"client_id": registered.ClientID, "redirect_uri": "http://127.0.0.1:12345/callback", "response_type": "code", "resource": "https://canvas.example.test/api/production/mcp", "scope": "production canvas:read canvas:write", "state": "production-test-state", "code_challenge": base64.RawURLEncoding.EncodeToString(hash[:]), "code_challenge_method": "S256"}
	query := url.Values{}
	for key, value := range params {
		query.Set(key, value.(string))
	}
	query.Set("section", "profile")
	w = assistantHTTPRequest(r, "GET", "/api/production/oauth/authorize?"+query.Encode(), "", "", "", nil)
	landing, _ := url.Parse(w.Header().Get("Location"))
	if w.Code != 302 || landing.Path != "/settings" || landing.Query().Get("section") != "production" || landing.Query().Get("authorize") != "1" {
		t.Fatal("未跳转个人生产授权页")
	}
	for _, cookie := range []string{"", "session-user.test-token"} {
		w = assistantHTTPRequest(r, "GET", "/api/production/oauth/consent?"+query.Encode(), cookie, "", "", nil)
		if (cookie == "" && w.Code != 401) || (cookie != "" && w.Code != 200) {
			t.Fatal("授权页会话边界错误")
		}
	}
	params["approve"] = true
	params["days"] = 2
	params["budgetMicrocredits"] = 9000000
	params["maxTasks"] = 12
	params["maxVideoSeconds"] = 180
	params["workspaces"] = []map[string]any{{"workspaceId": "personal", "read": true, "write": true}}
	w = assistantHTTPRequest(r, "POST", "/api/production/oauth/consent", "session-user.test-token", "", "https://evil.example", params)
	if w.Code != 403 {
		t.Fatal("跨站请求可签发授权")
	}
	params["approve"] = false
	w = assistantHTTPRequest(r, "POST", "/api/production/oauth/consent", "session-user.test-token", "", "https://canvas.example.test", params)
	var consent struct {
		Data struct {
			RedirectURL string `json:"redirectUrl"`
		} `json:"data"`
	}
	if json.Unmarshal(w.Body.Bytes(), &consent) != nil {
		t.Fatal("拒绝响应格式错误")
	}
	denied, _ := url.Parse(consent.Data.RedirectURL)
	if w.Code != 200 || denied.Query().Get("error") != "access_denied" || denied.Query().Get("code") != "" || denied.Query().Get("state") != "production-test-state" {
		t.Fatal("拒绝授权回传错误")
	}
	params["approve"] = true
	w = assistantHTTPRequest(r, "POST", "/api/production/oauth/consent", "session-user.test-token", "", "https://canvas.example.test", params)
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &consent) != nil {
		t.Fatal("普通用户无法确认生产授权")
	}
	callback, _ := url.Parse(consent.Data.RedirectURL)
	if callback.Query().Get("code") == "" || strings.Contains(consent.Data.RedirectURL, "psp") {
		t.Fatal("授权回调没有授权码或包含凭据")
	}
	exchange := url.Values{"grant_type": {"authorization_code"}, "client_id": {registered.ClientID}, "code": {callback.Query().Get("code")}, "redirect_uri": {params["redirect_uri"].(string)}, "code_verifier": {verifier}, "resource": {params["resource"].(string)}}
	for _, bad := range []struct{ key, value string }{{"code_verifier", strings.Repeat("x", 64)}, {"redirect_uri", "http://127.0.0.1:12345/evil"}, {"resource", "https://canvas.example.test/api/admin-assistant/mcp"}, {"client_id", "wrong-client"}} {
		original := exchange.Get(bad.key)
		exchange.Set(bad.key, bad.value)
		if productionExchange(r, exchange).Code != 400 {
			t.Fatalf("错误 %s 可兑换授权码", bad.key)
		}
		exchange.Set(bad.key, original)
	}
	w = productionExchange(r, exchange)
	var tokens struct {
		Access       string `json:"access_token"`
		Refresh      string `json:"refresh_token"`
		CredentialID string `json:"credential_id"`
	}
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(w.Body.Bytes(), &tokens) != nil || tokens.Access == "" || tokens.Refresh == "" {
		t.Fatal("授权码无法安全兑换")
	}
	if productionExchange(r, exchange).Code != 400 {
		t.Fatal("授权码被重复兑换")
	}
	principal, err := svc.AuthenticateProduction(tokens.Access)
	if err != nil || principal.UserID != "user" || principal.CredentialID != tokens.CredentialID {
		t.Fatal("OAuth 身份或授权归属错误")
	}
	if _, err = svc.AuthenticateAssistant(tokens.Access); err == nil {
		t.Fatal("生产 OAuth 凭据获得后台管理权限")
	}
	credentials, err := svc.ProductionTokens("user")
	if err != nil || len(credentials) != 1 || credentials[0].BudgetMicrocredits != 9000000 || credentials[0].MaxTasks != 12 || credentials[0].MaxVideoSeconds != 180 {
		t.Fatal("用户确认的额度未被保存")
	}
	server := httptest.NewServer(r)
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	client := mcp.NewClient(&mcp.Implementation{Name: "production-oauth-test", Version: "1"}, nil)
	session, err := client.Connect(ctx, &mcp.StreamableClientTransport{Endpoint: server.URL + "/api/production/mcp", HTTPClient: &http.Client{Transport: assistantTokenTransport{token: tokens.Access}}}, nil)
	if err != nil {
		t.Fatal("OAuth 凭据无法完成真实 MCP 握手", err)
	}
	defer session.Close()
	tools, err := session.ListTools(ctx, &mcp.ListToolsParams{})
	if err != nil || len(tools.Tools) != len(service.ProductionToolNames)+len(service.ClientMCPTools()) {
		t.Fatal("OAuth 无法发现完整生产工具")
	}
	result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "production_capabilities", Arguments: map[string]any{}})
	if err != nil {
		t.Fatal(err)
	}
	if productionToolData(t, result)["scope"] != "personal" {
		t.Fatal("OAuth 超出个人空间")
	}
	created, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "canvas_create", Arguments: map[string]any{"workspaceId": "personal", "canvasId": "oauth-canvas", "idempotencyKey": "oauth-create-canvas", "arguments": map[string]any{"title": "OAuth 画布"}}})
	if err != nil {
		t.Fatal(err)
	}
	productionToolData(t, created)
	read, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "canvas_get_state", Arguments: map[string]any{"workspaceId": "personal", "canvasId": "oauth-canvas", "arguments": map[string]any{}}})
	if err != nil {
		t.Fatal(err)
	}
	state := productionToolData(t, read)
	edited, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "canvas_apply_ops", Arguments: map[string]any{"workspaceId": "personal", "canvasId": "oauth-canvas", "idempotencyKey": "oauth-edit-canvas", "arguments": map[string]any{"snapshotHash": state["snapshotHash"], "ops": []any{map[string]any{"type": "add_node", "id": "oauth-text", "nodeType": "text", "content": "OAuth 写入"}}}}})
	if err != nil {
		t.Fatal(err)
	}
	productionToolData(t, edited)
	canvas, err := svc.UserCanvasProject("user", "oauth-canvas")
	if err != nil || !strings.Contains(string(canvas), "OAuth 写入") {
		t.Fatal("MCP 编辑未被真实画布接口读到", err)
	}
	refresh := url.Values{"grant_type": {"refresh_token"}, "client_id": {registered.ClientID}, "refresh_token": {tokens.Refresh}, "resource": {params["resource"].(string)}}
	w = productionExchange(r, refresh)
	var fresh struct {
		Access       string `json:"access_token"`
		Refresh      string `json:"refresh_token"`
		CredentialID string `json:"credential_id"`
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &fresh) != nil || fresh.CredentialID != tokens.CredentialID || fresh.Refresh == tokens.Refresh {
		t.Fatal("刷新未沿用原额度授权或未轮换凭据")
	}
	if _, err = svc.AuthenticateProduction(tokens.Access); err == nil {
		t.Fatal("旧访问凭据未失效")
	}
	if _, err = svc.AuthenticateProduction(fresh.Access); err != nil {
		t.Fatal("新访问凭据不可用")
	}
	if productionExchange(r, refresh).Code != 400 {
		t.Fatal("旧刷新凭据被重复使用")
	}
	if _, err = svc.AuthenticateProduction(fresh.Access); err == nil {
		t.Fatal("刷新重放未撤销原授权")
	}
}
