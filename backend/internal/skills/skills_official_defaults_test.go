package skills

import (
	"strings"
	"testing"

	"yingce/backend/internal/model"
)

func TestDramaRhythmIncludedAndLiveComicDirectorOptional(t *testing.T) {
	svc, db := newCatalogTest(t)
	svc.SetBrandNameResolver(func() string { return "云踪" })
	if err := svc.EnsureBuiltinSkills(); err != nil {
		t.Fatal(err)
	}
	user := createSkillTestUser(t, db, "drama-reader", model.UserRoleUser, model.UserStatusActive)
	const id = "yingce-live-comic-director"
	director, err := svc.SkillDetail(user.ID, id)
	if err != nil || director.SkillName != "云踪 · 电影级真人漫剧导演" {
		t.Fatalf("专项技能未上架或品牌错误: %v", err)
	}
	added, err := svc.AddedSkills(user.ID)
	if err != nil || len(added) != len(model.OfficialAutoInstallSkillIDs) {
		t.Fatalf("默认安装数量异常: %d %v", len(added), err)
	}
	for _, item := range added {
		if item.SkillID == id {
			t.Fatal("专项技能不应默认安装")
		}
	}
	rhythm, err := svc.SkillPackageFile(user.ID, model.ShortDramaWorkflowSkillID, "references/storyboard-rhythm.md")
	if err != nil || !strings.Contains(rhythm.Content, "手写") || !strings.Contains(rhythm.Content, "节奏曲线") {
		t.Fatalf("工作流缺失节奏规则: %v", err)
	}
	if _, err := svc.SetSkillAdded(user.ID, id, true); err != nil {
		t.Fatal(err)
	}
	cards, err := svc.SkillPackageFile(user.ID, id, "references/visual-cards.md")
	if err != nil || !strings.Contains(cards.Content, "场景九宫格") {
		t.Fatalf("手动安装后无法读取资产卡: %v", err)
	}
}

func TestOfficialSkillsRenderConfiguredBrandAndRefreshOnChange(t *testing.T) {
	svc, _ := newCatalogTest(t)
	brand := "云踪"
	svc.SetBrandNameResolver(func() string { return brand })
	if err := svc.EnsureBuiltinSkills(); err != nil {
		t.Fatal(err)
	}
	for _, id := range model.OfficialAutoInstallSkillIDs {
		skill, err := svc.repo.Skill(id)
		if err != nil {
			t.Fatalf("official skill %s missing: %v", id, err)
		}
		if strings.Contains(skill.Name, "影策") || strings.Contains(skill.Instruction, "影策") || strings.Contains(skill.Instruction, model.BuiltinBrandToken) {
			t.Fatalf("official skill %s kept placeholder or old hardcoded brand: name=%q", id, skill.Name)
		}
		if !strings.Contains(skill.Instruction, brand) {
			t.Fatalf("official skill %s did not render configured brand %q", id, brand)
		}
	}
	old, err := svc.repo.Skill(model.ShortDramaWorkflowSkillID)
	if err != nil {
		t.Fatal(err)
	}
	if old.Name != "云踪短剧制作工作流" || old.AuthorName != brand {
		t.Fatalf("workflow metadata did not use configured brand: name=%q author=%q", old.Name, old.AuthorName)
	}
	brand = "云上"
	if err := svc.EnsureBuiltinSkills(); err != nil {
		t.Fatal(err)
	}
	updated, err := svc.repo.Skill(model.ShortDramaWorkflowSkillID)
	if err != nil {
		t.Fatal(err)
	}
	if updated.Name != "云上短剧制作工作流" || strings.Contains(updated.Instruction, "云踪") || !strings.Contains(updated.Instruction, brand) {
		t.Fatalf("official skill did not refresh after brand change: name=%q author=%q hasNew=%v hasOld=%v infoEdited=%v contentEdited=%v", updated.Name, updated.AuthorName, strings.Contains(updated.Instruction, brand), strings.Contains(updated.Instruction, "云踪"), updated.AdminInfoEditedAt, updated.AdminContentEditedAt)
	}
}

func TestOfficialSkillsAutoInstallByDefaultAndRespectRemoval(t *testing.T) {
	svc, db := newCatalogTest(t)
	svc.SetBrandNameResolver(func() string { return "云踪" })
	if err := svc.EnsureBuiltinSkills(); err != nil {
		t.Fatal(err)
	}
	reader := createSkillTestUser(t, db, "official-reader", model.UserRoleUser, model.UserStatusActive)
	if err := svc.EnsureOfficialSkillInstalls(reader.ID); err != nil {
		t.Fatal(err)
	}
	added, err := svc.AddedSkills(reader.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(added) != len(model.OfficialAutoInstallSkillIDs) {
		t.Fatalf("expected all official skills installed by default, got %d: %+v", len(added), added)
	}
	for _, id := range model.OfficialAutoInstallSkillIDs {
		state, err := svc.repo.UserSkillState(reader.ID, id)
		if err != nil || state == nil || !state.Added || state.AgentMode != model.UserSkillAgentModeAuto {
			t.Fatalf("official skill %s missing default auto install: %+v, %v", id, state, err)
		}
	}
	// Explicit removal creates a durable state row and must not be undone by later access.
	if _, err := svc.SetSkillAdded(reader.ID, model.DirectorGuideSkillID, false); err != nil {
		t.Fatal(err)
	}
	if err := svc.EnsureOfficialSkillInstalls(reader.ID); err != nil {
		t.Fatal(err)
	}
	state, err := svc.repo.UserSkillState(reader.ID, model.DirectorGuideSkillID)
	if err != nil || state == nil || state.Added {
		t.Fatalf("explicitly removed official skill was reinstalled: %+v, %v", state, err)
	}

	// A guide disabled by an administrator is not silently installed for new users.
	if err := db.Model(&model.Skill{}).Where("id = ?", model.DramaProductionGuideSkillID).Update("status", model.SkillStatusDisabled).Error; err != nil {
		t.Fatal(err)
	}
	next := createSkillTestUser(t, db, "official-reader-next", model.UserRoleUser, model.UserStatusActive)
	if err := svc.EnsureOfficialSkillInstalls(next.ID); err != nil {
		t.Fatal(err)
	}
	if state, err := svc.repo.UserSkillState(next.ID, model.DramaProductionGuideSkillID); err != nil || state != nil {
		t.Fatalf("disabled official skill was auto-installed: %+v, %v", state, err)
	}
}

func TestLiveVideoSkillTemplates(t *testing.T) {
	svc, db := newCatalogTest(t)
	if err := svc.EnsureBuiltinSkills(); err != nil {
		t.Fatal(err)
	}
	reader := createSkillTestUser(t, db, "video-reader", model.UserRoleUser, model.UserStatusActive)
	for id, count := range map[string]int{"yingce-live-video-prompts": 12, "yingce-video-remix": 10, "yingce-ugc-director": 6} {
		item, err := svc.SkillDetail(reader.ID, id)
		if err != nil || item.IsAdded {
			t.Fatalf("应按需安装 %s: %v", id, err)
		}
		if _, err := svc.SetSkillAdded(reader.ID, id, true); err != nil {
			t.Fatal(err)
		}
		templates, err := svc.SkillPackageFile(reader.ID, id, "references/templates.md")
		if err != nil {
			t.Fatal(err)
		}
		if strings.Count(templates.Content, "```text") != count {
			t.Fatalf("%s 模板数量不符", id)
		}
	}
}
