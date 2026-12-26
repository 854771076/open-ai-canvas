package handler

import (
	"github.com/gin-gonic/gin"
	"yingce/backend/internal/service"
)

// MCP 凭据可以发起确认，但最终选择只允许当前账号在同源浏览器页面提交。
func registerProductionMediaSource(g *gin.RouterGroup, svc *service.Service) {
	g.GET("/media-source-confirmations/:id", func(c *gin.Context) {
		if c.GetHeader("Authorization") != "" {
			failService(c, service.Forbidden("来源确认需要本人浏览器登录"))
			return
		}
		p, err := productionPrincipal(c, svc, false)
		if err != nil {
			failService(c, err)
			return
		}
		result, err := svc.ClientMCPMediaSourceConsent(p.UserID, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("Cache-Control", "no-store")
		ok(c, result)
	})
	g.POST("/media-source-confirmations/:id", func(c *gin.Context) {
		if c.GetHeader("Authorization") != "" {
			failService(c, service.Forbidden("MCP 凭据不能代替本人确认来源"))
			return
		}
		p, err := productionPrincipal(c, svc, true)
		if err != nil {
			failService(c, err)
			return
		}
		var args struct {
			Approve *bool   `json:"approve"`
			NodeID  *string `json:"nodeId"`
		}
		if !assistantDecode(c, &args) {
			return
		}
		if args.Approve == nil {
			failService(c, service.BadAuthRequest("需要明确确认或拒绝"))
			return
		}
		result, err := svc.ConfirmClientMCPMediaSource(p.UserID, c.Param("id"), args.NodeID, *args.Approve)
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("Cache-Control", "no-store")
		ok(c, result)
	})
}
