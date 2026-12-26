package handler

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"yingce/backend/internal/service"
)

func productionPrincipal(c *gin.Context, svc *service.Service, write bool) (*service.ProductionPrincipal, error) {
	if h := c.GetHeader("Authorization"); h != "" {
		fields := strings.Fields(h)
		if len(fields) != 2 || !strings.EqualFold(fields[0], "Bearer") {
			return nil, service.Unauthorized("需要生产 Bearer Token")
		}
		return svc.AuthenticateProduction(fields[1])
	}
	u, err := currentUser(c, svc)
	if err != nil {
		return nil, err
	}
	if write {
		base, err := service.AssistantBaseURL()
		if err != nil {
			return nil, err
		}
		if c.GetHeader("Origin") != base {
			return nil, service.Forbidden("需要同源浏览器操作")
		}
	}
	return &service.ProductionPrincipal{UserID: u.ID}, nil
}

func RegisterProductionRoutes(api *gin.RouterGroup, svc *service.Service) {
	RegisterProductionSkillRoutes(api, svc)
	g := api.Group("/production")
	registerProductionOAuth(g, svc)
	registerProductionMediaSource(g, svc)
	g.GET("/canvas-resources/:id", func(c *gin.Context) {
		p, err := productionPrincipal(c, svc, false)
		if err != nil {
			failService(c, err)
			return
		}
		delivery, err := svc.ClientMCPResource(p, c.Query("workspaceId"), c.Param("id"), c.GetHeader("Range"))
		if err != nil {
			failService(c, err)
			return
		}
		serveResourceDelivery(c, delivery, "private, no-store", "attachment")
	})
	g.GET("/setup", func(c *gin.Context) {
		if c.GetHeader("Authorization") != "" {
			failService(c, service.Forbidden("接入配置需要本人浏览器登录"))
			return
		}
		p, err := productionPrincipal(c, svc, false)
		if err != nil {
			failService(c, err)
			return
		}
		caps, err := svc.ProductionCapabilities(p)
		if err != nil {
			failService(c, err)
			return
		}
		site, err := service.AssistantBaseURL()
		if err != nil {
			failService(c, err)
			return
		}
		var teams any
		if enabled, e := svc.FeatureEnabled(service.FeatureTeams); e != nil {
			failService(c, e)
			return
		} else if enabled {
			teams, err = svc.ListMyTeams(p.UserID)
			if err != nil {
				failService(c, err)
				return
			}
		}
		ok(c, gin.H{"site": site, "mcpUrl": site + "/api/production/mcp", "skillUrl": site + "/api/production/skill/latest", "installerUrl": site + "/api/production/skill/install.py", "installPrompt": service.ProductionInstallInstructions(site), "enabled": caps["enabled"], "reason": caps["reason"], "authMethods": []string{"oauth", "bearer"}, "scopeOptions": service.ClientMCPScopes, "teams": teams})
	})
	g.GET("/tokens", func(c *gin.Context) {
		if c.GetHeader("Authorization") != "" {
			failService(c, service.Forbidden("凭据管理仅支持本人浏览器登录"))
			return
		}
		p, err := productionPrincipal(c, svc, false)
		if err != nil {
			failService(c, err)
			return
		}
		items, err := svc.ProductionTokens(p.UserID)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"items": items})
	})
	g.POST("/tokens", func(c *gin.Context) {
		if c.GetHeader("Authorization") != "" {
			failService(c, service.Forbidden("不能用生产 Token 创建新授权"))
			return
		}
		p, err := productionPrincipal(c, svc, true)
		if err != nil {
			failService(c, err)
			return
		}
		var req service.ProductionTokenRequest
		if !assistantDecode(c, &req) {
			return
		}
		out, err := svc.CreateProductionToken(p.UserID, req)
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("Cache-Control", "no-store")
		ok(c, out)
	})
	g.DELETE("/tokens/:id", func(c *gin.Context) {
		if c.GetHeader("Authorization") != "" {
			failService(c, service.Forbidden("凭据撤销仅支持本人浏览器登录"))
			return
		}
		p, err := productionPrincipal(c, svc, true)
		if err != nil {
			failService(c, err)
			return
		}
		if err = svc.RevokeProductionToken(p.UserID, c.Param("id")); err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"revoked": true})
	})
	g.POST("/call", func(c *gin.Context) {
		p, err := productionPrincipal(c, svc, true)
		if err != nil {
			failService(c, err)
			return
		}
		if !enforceRateLimit(c, "production:"+p.UserID, 120, time.Minute) {
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 32<<20)
		var req struct {
			Tool      string          `json:"tool"`
			Arguments json.RawMessage `json:"arguments"`
		}
		d := json.NewDecoder(c.Request.Body)
		d.DisallowUnknownFields()
		if err = d.Decode(&req); err != nil {
			failService(c, service.BadAuthRequest("生产请求格式错误"))
			return
		}
		var extra any
		if d.Decode(&extra) != io.EOF {
			failService(c, service.BadAuthRequest("仅允许一个请求对象"))
			return
		}
		out, err := svc.CallProduction(p, req.Tool, req.Arguments)
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("Cache-Control", "no-store")
		ok(c, out)
	})
	g.GET("/runs/:runId/resources/:resourceId", func(c *gin.Context) {
		p, err := productionPrincipal(c, svc, false)
		if err != nil {
			failService(c, err)
			return
		}
		delivery, err := svc.ProductionDownload(p, c.Param("runId"), c.Param("resourceId"), c.GetHeader("Range"))
		if err != nil {
			failService(c, err)
			return
		}
		serveResourceDelivery(c, delivery, "private, no-store", "attachment")
	})
	handler := productionMCP(svc)
	g.Any("/mcp", func(c *gin.Context) {
		if !enforceRateLimit(c, "production-mcp:"+c.ClientIP(), 240, time.Minute) {
			return
		}
		if origin := c.GetHeader("Origin"); origin != "" {
			base, err := service.AssistantBaseURL()
			if err != nil || origin != base {
				c.AbortWithStatus(http.StatusForbidden)
				return
			}
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2<<20)
		handler.ServeHTTP(c.Writer, c.Request)
	})
}

type productionContextKey struct{}

func productionMCP(svc *service.Service) http.Handler {
	server := mcp.NewServer(&mcp.Implementation{Name: "pixelshort-production", Version: "1"}, &mcp.ServerOptions{Instructions: service.ProductionMCPInstructions()})
	for _, item := range service.ProductionSkillGuides() {
		guide := item
		server.AddPrompt(&mcp.Prompt{Name: guide.PromptName, Title: guide.Title, Description: guide.Description}, func(context.Context, *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
			return &mcp.GetPromptResult{
				Description: guide.Description,
				Messages: []*mcp.PromptMessage{{
					Role:    mcp.Role("user"),
					Content: &mcp.TextContent{Text: "以下为影策平台向导原文，用于理解平台流程与能力边界。你在当前 MCP 可用的工具仅以 tools/list 为准，不包含 skill_read_file、previs_* 或 canvas_*；短剧后台生产按已安装的 pixelshort-production Skill 和真实生产工具执行。\n\n" + guide.Content},
				}},
			}, nil
		})
		server.AddResource(&mcp.Resource{URI: guide.URI, Name: guide.PromptName, Title: guide.Title, Description: guide.Description, MIMEType: "text/markdown", Size: int64(len(guide.Content))}, func(_ context.Context, req *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
			if req == nil || req.Params == nil || req.Params.URI != guide.URI {
				uri := ""
				if req != nil && req.Params != nil {
					uri = req.Params.URI
				}
				return nil, mcp.ResourceNotFoundError(uri)
			}
			return &mcp.ReadResourceResult{Contents: []*mcp.ResourceContents{{URI: guide.URI, MIMEType: "text/markdown", Text: guide.Content}}}, nil
		})
	}
	definitions := service.ClientMCPTools()
	for _, tool := range service.ProductionToolNames {
		definitions = append(definitions, service.ClientMCPTool{Name: tool, Description: "短剧生产工具；先查询 production_capabilities。受个人生产授权、额度与幂等约束。", InputSchema: service.ProductionToolSchema(tool)})
	}
	for _, definition := range definitions {
		name := definition.Name
		server.AddTool(&mcp.Tool{Name: name, Description: definition.Description, InputSchema: definition.InputSchema}, func(ctx context.Context, req *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			p, _ := ctx.Value(productionContextKey{}).(*service.ProductionPrincipal)
			out, err := svc.CallProduction(p, name, req.Params.Arguments)
			if err != nil {
				reason := "production_error"
				code := 500
				retryable := false
				var appErr *service.AppError
				if errors.As(err, &appErr) {
					reason = string(appErr.Reason)
					code = appErr.Code
					retryable = appErr.Retryable
				}
				raw, _ := json.Marshal(map[string]any{"code": code, "reason": reason, "msg": err.Error(), "retryable": retryable})
				return &mcp.CallToolResult{IsError: true, Content: []mcp.Content{&mcp.TextContent{Text: string(raw)}}}, nil
			}
			raw, err := json.Marshal(out)
			if err != nil {
				return nil, err
			}
			return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: string(raw)}}, StructuredContent: out}, nil
		})
	}
	stream := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server }, &mcp.StreamableHTTPOptions{Stateless: true})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		base, err := service.AssistantBaseURL()
		if err != nil {
			http.Error(w, "生产授权入口未配置", 503)
			return
		}
		// 缺少或失效的凭据都给出资源元数据，宿主才能发现浏览器登录入口。
		challenge := `Bearer resource_metadata="` + base + `/.well-known/oauth-protected-resource/api/production/mcp", scope="production"`
		fields := strings.Fields(r.Header.Get("Authorization"))
		if len(fields) != 2 || !strings.EqualFold(fields[0], "Bearer") {
			w.Header().Set("WWW-Authenticate", challenge)
			http.Error(w, "需要生产 Bearer Token", 401)
			return
		}
		p, err := svc.AuthenticateProduction(fields[1])
		if err != nil {
			w.Header().Set("WWW-Authenticate", challenge+`, error="invalid_token"`)
			http.Error(w, "生产授权已失效", 401)
			return
		}
		stream.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), productionContextKey{}, p)))
	})
}
