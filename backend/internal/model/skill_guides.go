package model

import "strings"

// Platform guide skills are first-party, public built-in skills that the canvas
// Agent may read without the user installing them from the skill market.
const (
	PlatformGuideSkillID        = "yingce-platform-guide"
	DramaProductionGuideSkillID = "yingce-drama-production-guide"
	DirectorGuideSkillID        = "yingce-director-guide"
	CanvasCutGuideSkillID       = "yingce-canvas-cut-guide"
	MCPUsageGuideSkillID        = "yingce-mcp-usage-guide"
	TikHubGuideSkillID          = "yingce-tikhub-guide"
	ShortDramaWorkflowSkillID   = "yingce-short-drama-workflow"
	PlatformGuideOwnerID        = "yingce-system"
	PlatformGuideSkillSource    = 3
	PlatformGuideSourceType     = "builtin"
	// BuiltinBrandToken is replaced with the configured site brand whenever a
	// first-party skill is synchronized, read, or packaged.
	BuiltinBrandToken        = "{{siteName}}"
	DefaultBuiltinSkillBrand = "影策"
)

// PlatformGuideSkillIDs is ordered by the recommended reading priority.
var PlatformGuideSkillIDs = []string{
	PlatformGuideSkillID,
	DramaProductionGuideSkillID,
	DirectorGuideSkillID,
	TikHubGuideSkillID,
}

// OfficialAutoInstallSkillIDs are first-party skills added to every active
// user's library by default. Explicit removal is preserved because auto-install
// only inserts when no personal state row exists yet.
var OfficialAutoInstallSkillIDs = []string{
	ShortDramaWorkflowSkillID,
	PlatformGuideSkillID,
	DramaProductionGuideSkillID,
	DirectorGuideSkillID,
	CanvasCutGuideSkillID,
	MCPUsageGuideSkillID,
	TikHubGuideSkillID,
}

// RenderBuiltinBrand fills site-name placeholders without interpreting the
// result as a template, so configured brand text stays literal data.
func RenderBuiltinBrand(content, brand string) string {
	brand = strings.TrimSpace(brand)
	if brand == "" {
		brand = DefaultBuiltinSkillBrand
	}
	if !strings.Contains(content, BuiltinBrandToken) {
		return content
	}
	return strings.ReplaceAll(content, BuiltinBrandToken, brand)
}

// IsPlatformGuideSkillID reports whether id is an always-discoverable guide
// shipped with the platform rather than a user-installed market skill.
func IsPlatformGuideSkillID(id string) bool {
	for _, guideID := range PlatformGuideSkillIDs {
		if id == guideID {
			return true
		}
	}
	return false
}

// IsAgentGuideSkillID includes the optional MCP usage guide that is installed
// when a user gains an MCP connection. It is only hinted when that installed
// guide is already part of the run's frozen auto-skill versions.
func IsAgentGuideSkillID(id string) bool {
	return IsPlatformGuideSkillID(id) || id == MCPUsageGuideSkillID
}
