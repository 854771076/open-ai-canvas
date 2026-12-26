package skills

import (
	"slices"
	"testing"

	"yingce/backend/internal/model"
)

func TestPlatformGuidesShipAsFirstPartyBuiltinSkills(t *testing.T) {
	svc, _ := newCatalogTest(t)
	if err := svc.EnsureBuiltinSkills(); err != nil {
		t.Fatal(err)
	}
	guideIDs := append(append([]string{}, model.PlatformGuideSkillIDs...), model.MCPUsageGuideSkillID)
	for _, id := range guideIDs {
		skill, err := svc.repo.Skill(id)
		if err != nil {
			t.Fatalf("platform guide %s was not seeded: %v", id, err)
		}
		if skill.OwnerID != model.PlatformGuideOwnerID || skill.SourceType != model.PlatformGuideSourceType || skill.IsPrivate || skill.CurrentVersionID == "" || skill.Description == "" {
			t.Fatalf("platform guide %s has unexpected metadata: %#v", id, skill)
		}
		files, err := svc.SkillPackageFiles("owner", id)
		if err != nil {
			t.Fatal(err)
		}
		if !slices.ContainsFunc(files, func(file SkillPackageFileItem) bool {
			return file.Path == "SKILL.md" && file.Kind == "markdown" && file.Size > 0
		}) {
			t.Fatalf("platform guide %s lacks readable SKILL.md", id)
		}
	}
}
