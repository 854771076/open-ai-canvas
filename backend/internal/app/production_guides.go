package app

import (
	"fmt"
	"path"

	builtin "yingce/backend/builtin"
	"yingce/backend/internal/model"
)

// ProductionGuide is a platform guide exposed to external agents through the
// production MCP prompts/resources and the downloadable production Skill.
type ProductionGuide struct {
	ID          string
	PromptName  string
	URI         string
	Title       string
	Description string
	Content     string
}

var productionGuideCatalog = []struct {
	ID          string
	PromptName  string
	URI         string
	Title       string
	Description string
}{
	{
		ID: model.PlatformGuideSkillID, PromptName: "pixelshort-platform-guide", URI: "pixelshort://guides/platform",
		Title: model.BuiltinBrandToken + "平台创作向导", Description: "区分短剧、画布、导演台与外部生产 MCP 的入口和能力边界。",
	},
	{
		ID: model.DramaProductionGuideSkillID, PromptName: "pixelshort-short-drama-production", URI: "pixelshort://guides/short-drama-production",
		Title: model.BuiltinBrandToken + "短剧标准制作流程", Description: "后台自动生产、互动画布制作与已有作品精修的标准路线、阶段门槛和交付口径。",
	},
	{
		ID: model.DirectorGuideSkillID, PromptName: "pixelshort-director-desk", URI: "pixelshort://guides/director-desk",
		Title: model.BuiltinBrandToken + "导演台使用指南", Description: "导演台搭景、走位、动作、机位运镜、预演和交付的操作路线；生产 MCP 当前不开放导演台工具。",
	},
	{
		ID: model.TikHubGuideSkillID, PromptName: "pixelshort-tikhub-guide", URI: "pixelshort://guides/tikhub",
		Title: "TikHub 短视频搜索与导入", Description: "站内 Agent 搜索 TikTok 和抖音、查询作品数据、导入授权视频的参数、审批和计费规则。",
	},
}

// ProductionSkillGuides returns fresh copies of the canonical guide Skills
// embedded in the backend. The external package and MCP endpoints share this
// source so in-app and external guidance cannot drift independently.
func ProductionSkillGuides() []ProductionGuide {
	return ProductionSkillGuidesForBrand(model.DefaultBuiltinSkillBrand)
}

// ProductionSkillGuidesForBrand renders canonical guides with the configured
// website name for external MCP clients and downloadable packages.
func ProductionSkillGuidesForBrand(brand string) []ProductionGuide {
	guides := make([]ProductionGuide, 0, len(productionGuideCatalog))
	for _, definition := range productionGuideCatalog {
		content, err := builtin.FS.ReadFile(path.Join(definition.ID, "SKILL.md"))
		if err != nil {
			panic(fmt.Sprintf("embedded platform guide %s is missing: %v", definition.ID, err))
		}
		guides = append(guides, ProductionGuide{
			ID: definition.ID, PromptName: definition.PromptName, URI: definition.URI,
			Title: model.RenderBuiltinBrand(definition.Title, brand), Description: model.RenderBuiltinBrand(definition.Description, brand),
			Content: model.RenderBuiltinBrand(string(content), brand),
		})
	}
	return guides
}

// ProductionMCPInstructions is returned during MCP initialization so clients
// that do not surface prompts/resources can still route to the right entry.
func ProductionMCPInstructions() string {
	return ProductionMCPInstructionsForBrand(model.DefaultBuiltinSkillBrand)
}

func ProductionMCPInstructionsForBrand(brand string) string {
	return model.RenderBuiltinBrand("{{siteName}}短剧后台生产 MCP。先调用 production_capabilities 获取实际能力与限制；开始生产前先读 prompts/list 或 resources/list 中的平台向导（短剧标准制作流程），已安装 pixelshort-production Skill 时读其中 guides/。标准流程：能力发现 → production_input_create → production_preview → 站点同源页面建立有限授权 → 以 previewId、原 digest 和稳定幂等键 production_start → production_events/get 查询 → 必要时 production_review 或 production_control → production_artifacts 核验并下载。请求预算不等于授权，结果未知先核对原运行和回执，不换键重试。本 MCP 只开放后台短剧生产与审阅，不开放画布编辑或导演台（世界引擎）工具；导演台请由用户在{{siteName}}导演台手动操作或在内置小影的画布对话中办理。", brand)
}
