package skills

import (
	"slices"
	"strings"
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

func TestCanvasCutGuideShipsAsOfficialBuiltinSkill(t *testing.T) {
	svc, _ := newCatalogTest(t)
	if err := svc.EnsureBuiltinSkills(); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(model.OfficialAutoInstallSkillIDs, model.CanvasCutGuideSkillID) {
		t.Fatalf("%s must be an official auto-installed skill", model.CanvasCutGuideSkillID)
	}
	skill, err := svc.repo.Skill(model.CanvasCutGuideSkillID)
	if err != nil {
		t.Fatalf("canvas cut guide was not seeded: %v", err)
	}
	if skill.OwnerID != model.PlatformGuideOwnerID || skill.SourceType != model.PlatformGuideSourceType || skill.IsPrivate || skill.CurrentVersionID == "" || skill.Description == "" {
		t.Fatalf("canvas cut guide has unexpected metadata: %#v", skill)
	}
	for _, phrase := range []string{"canvas_cut_read", "canvas_cut_edit", "committed=true", "stale_snapshot", "idempotencyKey", "mcp_idempotency_conflict", "全屏编辑", "导出成片", "下载成片", "Whisper Tiny", "声音分离"} {
		if !strings.Contains(skill.Instruction, phrase) {
			t.Fatalf("canvas cut guide lost usage or boundary contract %q", phrase)
		}
	}
	files, err := svc.SkillPackageFiles("owner", model.CanvasCutGuideSkillID)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(files, func(file SkillPackageFileItem) bool {
		return file.Path == "SKILL.md" && file.Kind == "markdown" && file.Size > 0
	}) {
		t.Fatal("canvas cut guide lacks readable SKILL.md")
	}
}
