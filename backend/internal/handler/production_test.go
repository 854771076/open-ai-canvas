package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"yingce/backend/internal/model"
	"yingce/backend/internal/service"
)

func productionHTTPFixture(t *testing.T) (*gin.Engine, *service.Service, *model.User) {
	t.Helper()
	t.Setenv("CANVAS_PRODUCTION_ENABLED", "true")
	r, svc, admin, _ := assistantHTTPFixture(t)
	RegisterProductionRoutes(r.Group("/api"), svc)
	RegisterProductionMetadata(r, svc)
	return r, svc, admin
}

func productionHTTPToken(t *testing.T, r http.Handler) (string, string) {
	t.Helper()
	w := assistantHTTPRequest(r, http.MethodPost, "/api/production/tokens", "session-user.test-token", "", "https://canvas.example.test", map[string]any{
		"name": "SDK 协议验收", "days": 1, "budgetMicrocredits": 1000000, "maxTasks": 10, "maxVideoSeconds": 60,
	})
	var envelope struct {
		Code int `json:"code"`
		Data struct {
			Token      string `json:"token"`
			Credential struct {
				ID string `json:"id"`
			} `json:"credential"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if w.Code != http.StatusOK || envelope.Code != 0 || !strings.HasPrefix(envelope.Data.Token, "psp_") || envelope.Data.Credential.ID == "" {
		t.Fatalf("普通用户签发生产凭据失败，status=%d code=%d", w.Code, envelope.Code)
	}
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("凭据响应不得缓存")
	}
	return envelope.Data.Credential.ID, envelope.Data.Token
}

func productionToolData(t *testing.T, result *mcp.CallToolResult) map[string]any {
	t.Helper()
	if result == nil || result.IsError {
		t.Fatalf("生产工具调用失败: %+v", result)
	}
	raw, err := json.Marshal(result.StructuredContent)
	if err != nil {
		t.Fatal(err)
	}
	var data map[string]any
	if err = json.Unmarshal(raw, &data); err != nil {
		t.Fatal(err)
	}
	if data == nil {
		t.Fatal("生产工具未返回结构化数据")
	}
	return data
}

func TestProductionMCPRealSDKTransportAndRevocation(t *testing.T) {
	r, svc, _ := productionHTTPFixture(t)
	id, token := productionHTTPToken(t, r)
	server := httptest.NewServer(r)
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	client := mcp.NewClient(&mcp.Implementation{Name: "production-sdk-test", Version: "1"}, nil)
	session, err := client.Connect(ctx, &mcp.StreamableClientTransport{
		Endpoint: server.URL + "/api/production/mcp", HTTPClient: &http.Client{Transport: assistantTokenTransport{token: token}},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	tools, err := session.ListTools(ctx, &mcp.ListToolsParams{})
	if err != nil {
		t.Fatal(err)
	}
	wanted := make(map[string]bool)
	for _, name := range service.ProductionToolNames {
		wanted[name] = false
	}
	for _, definition := range service.ClientMCPTools() {
		wanted[definition.Name] = false
	}
	for _, tool := range tools.Tools {
		if _, exists := wanted[tool.Name]; !exists || strings.HasPrefix(tool.Name, "admin_") {
			t.Fatalf("暴露了目录外工具 %s", tool.Name)
		}
		wanted[tool.Name] = true
	}
	for name, found := range wanted {
		if !found {
			t.Fatalf("缺少生产工具 %s", name)
		}
	}
	prompts, err := session.ListPrompts(ctx, &mcp.ListPromptsParams{})
	if err != nil {
		t.Fatal(err)
	}
	resources, err := session.ListResources(ctx, &mcp.ListResourcesParams{})
	if err != nil {
		t.Fatal(err)
	}
	guides := service.ProductionSkillGuides()
	if len(prompts.Prompts) != len(guides) || len(resources.Resources) != len(guides) {
		t.Fatalf("生产 MCP 向导入口不完整: prompts=%d resources=%d", len(prompts.Prompts), len(resources.Resources))
	}
	for _, guide := range guides {
		prompt, err := session.GetPrompt(ctx, &mcp.GetPromptParams{Name: guide.PromptName})
		if err != nil || len(prompt.Messages) != 1 {
			t.Fatalf("读取生产向导 prompt %s 失败: %+v %v", guide.PromptName, prompt, err)
		}
		text, ok := prompt.Messages[0].Content.(*mcp.TextContent)
		if !ok || !strings.Contains(text.Text, guide.Content) || !strings.Contains(text.Text, "仅以 tools/list 为准") {
			t.Fatalf("生产向导 prompt %s 与内置指南不一致", guide.PromptName)
		}
		resource, err := session.ReadResource(ctx, &mcp.ReadResourceParams{URI: guide.URI})
		if err != nil || len(resource.Contents) != 1 || resource.Contents[0].Text != guide.Content || resource.Contents[0].MIMEType != "text/markdown" {
			t.Fatalf("读取生产向导 resource %s 失败: %+v %v", guide.URI, resource, err)
		}
	}
	guide, err := session.ReadResource(ctx, &mcp.ReadResourceParams{URI: "pixelshort://guides/tikhub"})
	if err != nil || len(guide.Contents) != 1 {
		t.Fatalf("TikHub 向导读取失败: %v", err)
	}
	guideBody := guide.Contents[0].Text
	for _, name := range []string{"social_search_videos", "social_resolve_video", "social_import_video"} {
		if !strings.Contains(guideBody, name) || strings.Contains(guideBody, "{{siteName}}") {
			t.Fatalf("TikHub 指南缺少 %s 或品牌未渲染", name)
		}
	}
	out, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "production_capabilities", Arguments: map[string]any{}})
	if err != nil {
		t.Fatal(err)
	}
	caps := productionToolData(t, out)
	if caps["apiVersion"] != float64(1) || caps["scope"] != "personal" {
		t.Fatalf("能力合同错误: %+v", caps)
	}
	// 真实输入写入只验证解析和归属，不调用 preview/start，避免产生生成任务或模型费用。
	out, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "production_input_create", Arguments: map[string]any{"name": "测试故事", "text": "第一章 重逢\n两人在车站重逢。"}})
	if err != nil {
		t.Fatal(err)
	}
	input := productionToolData(t, out)
	inputID, _ := input["inputId"].(string)
	inputDigest, _ := input["digest"].(string)
	if inputID == "" || inputDigest == "" || input["chapterCount"] != float64(1) {
		t.Fatalf("输入未创建: %+v", input)
	}
	principal, err := svc.AuthenticateProduction(token)
	if err != nil {
		t.Fatal(err)
	}
	if principal.UserID != "user" {
		t.Fatalf("生产身份被替换为 %s", principal.UserID)
	}
	out, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "production_input_create", Arguments: map[string]any{"text": ""}})
	if err != nil {
		t.Fatalf("业务失败应为工具 isError，不能成为协议错误: %v", err)
	}
	if out == nil || !out.IsError || len(out.Content) == 0 {
		t.Fatalf("非法输入未返回 isError: %+v", out)
	}
	text, ok := out.Content[0].(*mcp.TextContent)
	if !ok {
		t.Fatal("业务错误缺少 JSON 文本")
	}
	var failure map[string]any
	if err := json.Unmarshal([]byte(text.Text), &failure); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"code", "reason", "retryable"} {
		if _, exists := failure[key]; !exists {
			t.Fatalf("业务错误缺少 %s", key)
		}
	}
	if failure["code"] == float64(0) {
		t.Fatal("业务失败返回了成功码")
	}
	w := assistantHTTPRequest(r, http.MethodDelete, "/api/production/tokens/"+id, "session-user.test-token", "", "https://canvas.example.test", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("撤销失败: %d %s", w.Code, w.Body)
	}
	if _, err := svc.AuthenticateProduction(token); err == nil {
		t.Fatal("已撤销生产 Token 仍可认证")
	}
	if out, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "production_capabilities", Arguments: map[string]any{}}); err == nil && out != nil && !out.IsError {
		t.Fatal("既有 MCP 会话在撤销后仍能调用")
	}
}

func TestProductionHTTPIdentityOriginAndAuthorizationBoundaries(t *testing.T) {
	r, svc, admin := productionHTTPFixture(t)
	id, token := productionHTTPToken(t, r)
	_, adminToken, err := svc.CreateAssistantToken(admin, service.AssistantTokenRequest{Name: "隔离校验", Scopes: []string{"users:read"}})
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, method, path, cookie, bearer, origin string
		body                                       any
		status                                     int
	}{
		{"anonymous token", "POST", "/api/production/tokens", "", "", "https://canvas.example.test", map[string]any{}, 401},
		{"missing origin", "POST", "/api/production/tokens", "session-user.test-token", "", "", map[string]any{}, 403},
		{"foreign origin", "POST", "/api/production/tokens", "session-user.test-token", "", "https://evil.example", map[string]any{}, 403},
		{"bearer cannot delegate", "POST", "/api/production/tokens", "", token, "https://canvas.example.test", map[string]any{}, 403},
		{"bearer cannot list credentials", "GET", "/api/production/tokens", "", token, "", nil, 403},
		{"bearer cannot revoke", "DELETE", "/api/production/tokens/" + id, "", token, "https://canvas.example.test", nil, 403},
		{"source read requires browser", "GET", "/api/production/media-source-confirmations/test", "", token, "", nil, 403},
		{"source confirmation rejects bearer", "POST", "/api/production/media-source-confirmations/test", "session-user.test-token", token, "https://canvas.example.test", map[string]any{"approve": true, "nodeId": ""}, 403},
		{"source missing origin", "POST", "/api/production/media-source-confirmations/test", "session-user.test-token", "", "", map[string]any{"approve": true, "nodeId": ""}, 403},
		{"source foreign origin", "POST", "/api/production/media-source-confirmations/test", "session-user.test-token", "", "https://evil.example", map[string]any{"approve": true, "nodeId": ""}, 403},
		{"source anonymous", "GET", "/api/production/media-source-confirmations/test", "", "", "", nil, 401},
		{"source decision must be explicit", "POST", "/api/production/media-source-confirmations/test", "session-user.test-token", "", "https://canvas.example.test", map[string]any{}, 400},
		{"admin token cannot produce", "POST", "/api/production/call", "", adminToken, "", map[string]any{"tool": "production_capabilities", "arguments": map[string]any{}}, 401},
		{"production token cannot administer", "GET", "/api/admin-assistant/operations", "", token, "", nil, 401},
		{"foreign MCP origin", "POST", "/api/production/mcp", "", token, "https://evil.example", map[string]any{}, 403},
		{"MCP requires bearer", "POST", "/api/production/mcp", "session-user.test-token", "", "https://canvas.example.test", map[string]any{}, 401},
		{"admin token cannot connect MCP", "POST", "/api/production/mcp", "", adminToken, "", map[string]any{}, 401},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := assistantHTTPRequest(r, tc.method, tc.path, tc.cookie, tc.bearer, tc.origin, tc.body)
			if w.Code != tc.status {
				t.Fatalf("status=%d want=%d body=%s", w.Code, tc.status, w.Body)
			}
		})
	}
	w := assistantHTTPRequest(r, "GET", "/api/production/tokens", "session-user.test-token", "", "", nil)
	if w.Code != 200 || bytes.Contains(w.Body.Bytes(), []byte(token)) || strings.Contains(w.Body.String(), "tokenHash") {
		t.Fatal("凭据列表失败或泄露秘密")
	}
}

func TestProductionHTTPRejectsMalformedJSONArguments(t *testing.T) {
	r, _, _ := productionHTTPFixture(t)
	_, token := productionHTTPToken(t, r)
	for _, body := range []string{
		`{"tool":"production_capabilities","arguments":{},"userId":"admin"}`,
		`{"tool":"production_input_create","arguments":[]}`,
		`{"tool":"production_input_create","arguments":{"text":42}}`,
		`{"tool":"production_capabilities","arguments":{}} {}`,
		`{"tool":`,
	} {
		req := httptest.NewRequest("POST", "/api/production/call", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("非法 JSON 被接受，status=%d body=%s", w.Code, w.Body)
		}
	}
	w := assistantHTTPRequest(r, "POST", "/api/production/call", "", token, "", map[string]any{"tool": "admin_execute_operation", "arguments": map[string]any{}})
	if w.Code != http.StatusNotFound {
		t.Fatalf("允许调用管理工具: %d %s", w.Code, w.Body)
	}
}
