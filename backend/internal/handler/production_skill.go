package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"yingce/backend/internal/service"
)

// 分发入口公开且不读取凭据；生产执行仍由独立认证入口负责。
func RegisterProductionSkillRoutes(api *gin.RouterGroup, services ...*service.Service) {
	var svc *service.Service
	if len(services) > 0 {
		svc = services[0]
	}
	skillPackage := func() (service.ProductionSkillManifest, []byte, error) {
		if svc != nil {
			return svc.ProductionSkillPackage()
		}
		return service.ProductionSkillPackage()
	}
	g := api.Group("/production/skill")
	g.GET("/latest", func(c *gin.Context) {
		manifest, _, err := skillPackage()
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("Cache-Control", "no-store")
		ok(c, manifest)
	})
	g.GET("/install.py", func(c *gin.Context) {
		data, err := service.ProductionSkillInstaller()
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("Cache-Control", "no-store")
		c.Header("Content-Disposition", "attachment; filename=pixelshort_production.py")
		c.Data(http.StatusOK, "text/x-python; charset=utf-8", data)
	})
	g.GET("/releases/:version", func(c *gin.Context) {
		manifest, data, err := skillPackage()
		if err != nil {
			failService(c, err)
			return
		}
		if c.Param("version") != manifest.Version+".zip" {
			failService(c, service.NotFound("此服务版本不提供该生产 Skill 包"))
			return
		}
		etag := "\"" + manifest.SHA256 + "\""
		c.Header("Cache-Control", "public, max-age=31536000, immutable")
		c.Header("ETag", etag)
		if c.GetHeader("If-None-Match") == etag {
			c.Status(http.StatusNotModified)
			return
		}
		c.Data(http.StatusOK, "application/zip", data)
	})
}
