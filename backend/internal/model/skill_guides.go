package model

// Platform guide skills are first-party, public built-in skills that the canvas
// Agent may read without the user installing them from the skill market.
const (
	PlatformGuideSkillID        = "yingce-platform-guide"
	DramaProductionGuideSkillID = "yingce-drama-production-guide"
	DirectorGuideSkillID        = "yingce-director-guide"
	MCPUsageGuideSkillID        = "yingce-mcp-usage-guide"
	PlatformGuideOwnerID        = "yingce-system"
	PlatformGuideSkillSource    = 3
	PlatformGuideSourceType     = "builtin"
)

// PlatformGuideSkillIDs is ordered by the recommended reading priority.
var PlatformGuideSkillIDs = []string{
	PlatformGuideSkillID,
	DramaProductionGuideSkillID,
	DirectorGuideSkillID,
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
