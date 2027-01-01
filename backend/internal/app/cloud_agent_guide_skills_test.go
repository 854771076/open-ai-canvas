package app

import (
	"strings"
	"testing"

	"yingce/backend/internal/model"
)

func TestPlatformGuidesAreAutoAvailableToCanvasAgent(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	if err := s.EnsureBuiltinSkills(); err != nil {
		t.Fatal(err)
	}
	pool, err := s.cloudAgentBuildSkillPool("user", "帮我判断这个短剧该怎么开始", nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range model.PlatformGuideSkillIDs {
		if pool.Versions[id] == "" || !strings.Contains(pool.Hints, id) {
			t.Fatalf("fresh user did not receive built-in guide %s: versions=%v hints=%q", id, pool.Versions, pool.Hints)
		}
	}
	if !strings.Contains(pool.Hints, "已在本轮可用") || !strings.Contains(pool.Hints, "skill_read_file") {
		t.Fatalf("guide hints do not explain on-demand reading: %q", pool.Hints)
	}
	if pool.Versions[model.MCPUsageGuideSkillID] == "" || !strings.Contains(pool.Hints, model.MCPUsageGuideSkillID) {
		t.Fatalf("official MCP guide should be auto-installed and discoverable by default: %v %q", pool.Versions, pool.Hints)
	}
	var installed int64
	if err := db.Model(&model.UserSkillState{}).Where("user_id = ? AND added = ?", "user", true).Count(&installed).Error; err != nil || installed != int64(len(model.OfficialAutoInstallSkillIDs)) {
		t.Fatalf("official skills were not auto-installed: count=%d err=%v", installed, err)
	}

	state := &cloudAgentRuntime{SkillVersions: pool.Versions, Request: CloudAgentRequest{SkillsEnabled: true}}
	for id, path := range map[string]string{
		model.PlatformGuideSkillID:        "SKILL.md",
		model.DramaProductionGuideSkillID: "SKILL.md",
		model.DirectorGuideSkillID:        "SKILL.md",
		model.TikHubGuideSkillID:          "SKILL.md",
	} {
		result, err := cloudAgentReadTool(nil, "user", state, skillFeedbackCall(id, path), s)
		if err != nil {
			t.Fatalf("read guide %s: %v", id, err)
		}
		content, _ := result.(map[string]any)["content"].(string)
		if !strings.Contains(content, "系统执行合同") {
			t.Fatalf("guide %s body unavailable: %q", id, content)
		}
	}
	search := cloudAgentCall{ID: "guide-search"}
	search.Function.Name = "skill_search"
	search.Function.Arguments = `{"keyword":"导演台 世界引擎 运镜 机位"}`
	found, err := cloudAgentReadTool(nil, "user", state, search, s)
	if err != nil {
		t.Fatal(err)
	}
	matches, _ := found.(map[string]any)["matches"].([]map[string]any)
	if len(matches) == 0 || matches[0]["skillId"] != model.DirectorGuideSkillID {
		t.Fatalf("director guide was not ranked for its entry terms: %#v", found)
	}
}

func TestCanvasCutGuideAutoAvailableAndSearchableForCanvasAgent(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	if err := s.EnsureBuiltinSkills(); err != nil {
		t.Fatal(err)
	}
	pool, err := s.cloudAgentBuildSkillPool("user", "帮我把画布里的素材剪辑一下，加英语字幕、分离人声并导出成片", nil)
	if err != nil {
		t.Fatal(err)
	}
	if pool.Versions[model.CanvasCutGuideSkillID] == "" {
		t.Fatalf("canvas cut guide was not auto-installed into the Agent skill pool: %v", pool.Versions)
	}
	var stateRow model.UserSkillState
	if err := db.First(&stateRow, "user_id = ? AND skill_id = ?", "user", model.CanvasCutGuideSkillID).Error; err != nil || !stateRow.Added || stateRow.AgentMode != model.UserSkillAgentModeAuto {
		t.Fatalf("canvas cut guide should be installed in auto mode by default: %+v %v", stateRow, err)
	}
	state := &cloudAgentRuntime{SkillVersions: pool.Versions, Request: CloudAgentRequest{SkillsEnabled: true}}
	search := cloudAgentCall{ID: "cut-guide-search"}
	search.Function.Name = "skill_search"
	search.Function.Arguments = `{"keyword":"画布剪辑 字幕 声音分离 导出成片"}`
	found, err := cloudAgentReadTool(nil, "user", state, search, s)
	if err != nil {
		t.Fatal(err)
	}
	matches, _ := found.(map[string]any)["matches"].([]map[string]any)
	if len(matches) == 0 || matches[0]["skillId"] != model.CanvasCutGuideSkillID {
		t.Fatalf("canvas cut guide was not ranked for its entry terms: %#v", found)
	}
	read, err := cloudAgentReadTool(nil, "user", state, skillFeedbackCall(model.CanvasCutGuideSkillID, "SKILL.md"), s)
	if err != nil {
		t.Fatal(err)
	}
	content, _ := read.(map[string]any)["content"].(string)
	for _, phrase := range []string{"canvas_cut_read", "canvas_cut_edit", "committed=true", "stale_snapshot", "全屏编辑", "导出成片"} {
		if !strings.Contains(content, phrase) {
			t.Fatalf("canvas cut guide body lost usage or boundary contract %q", phrase)
		}
	}
}

func requireTikHubInstalled(t *testing.T, s *Service, userID string) {
	t.Helper()
	// 直接读安装记录，避免 SkillDetail 的补装逻辑掩盖连接创建时漏装。
	row, err := s.repo.UserSkillState(userID, model.TikHubGuideSkillID)
	if err != nil || row == nil || !row.Added || row.AgentMode != model.UserSkillAgentModeAuto || row.InstalledVersionID == "" {
		t.Fatalf("MCP 未自动安装 TikHub 向导: %+v %v", row, err)
	}
}

func TestNewMCPConnectionInstallsUsageGuideSkill(t *testing.T) {
	remote := newAgentMCPTestServer(t)
	s, _, _, _ := creationTestService(t)
	if err := s.EnsureBuiltinSkills(); err != nil {
		t.Fatal(err)
	}
	actor := &model.User{ID: "user", Role: model.UserRoleUser, Status: model.UserStatusActive}
	view, err := s.SaveMCPConnection(actor, "", false, MCPConnectionInput{Name: "自动安装规范验收", Transport: "streamable_http", ServerURL: remote.url})
	if err != nil {
		t.Fatal(err)
	}
	requireTikHubInstalled(t, s, actor.ID)
	detail, err := s.SkillDetail("user", model.MCPUsageGuideSkillID)
	if err != nil || !detail.IsAdded || detail.AgentMode != model.UserSkillAgentModeAuto {
		t.Fatalf("new MCP connection did not install the usage guide in auto mode: %#v, %v", detail, err)
	}
	pool, err := s.cloudAgentBuildSkillPool("user", "用这个 MCP 帮我查资料", nil)
	if err != nil {
		t.Fatal(err)
	}
	if pool.Versions[model.MCPUsageGuideSkillID] == "" || !strings.Contains(pool.Hints, model.MCPUsageGuideSkillID) {
		t.Fatalf("installed MCP guide is missing from the next run's guide hints: %v %q", pool.Versions, pool.Hints)
	}
	state := &cloudAgentRuntime{SkillVersions: pool.Versions, Request: CloudAgentRequest{SkillsEnabled: true}}
	result, err := cloudAgentReadTool(nil, "user", state, skillFeedbackCall(model.MCPUsageGuideSkillID, "SKILL.md"), s)
	if err != nil || !strings.Contains(result.(map[string]any)["content"].(string), "mcp_list_tools") {
		t.Fatalf("installed MCP guide cannot be read: %#v, %v", result, err)
	}

	if _, err := s.SetSkillAdded("user", model.MCPUsageGuideSkillID, false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveMCPConnection(actor, view.ID, false, MCPConnectionInput{Name: "自动安装规范验收（已更新）", Transport: "streamable_http", ServerURL: remote.url}); err != nil {
		t.Fatal(err)
	}
	detail, err = s.SkillDetail("user", model.MCPUsageGuideSkillID)
	if err != nil || detail.IsAdded {
		t.Fatalf("updating an existing connection must not reinstall a guide the user removed: %#v, %v", detail, err)
	}
	repaired, err := s.UpdateMCPUsageGuide(actor, false)
	if err != nil || repaired.UserCount != 1 || repaired.SkillID != model.MCPUsageGuideSkillID || repaired.SkillName == "" {
		t.Fatalf("explicit usage guide update did not repair a historical connection: %+v, %v", repaired, err)
	}
	detail, err = s.SkillDetail("user", model.MCPUsageGuideSkillID)
	if err != nil || !detail.IsAdded {
		t.Fatalf("explicit update did not restore the guide: %#v, %v", detail, err)
	}
}

func TestNewPlatformMCPConnectionInstallsGuideForGrantedUsers(t *testing.T) {
	remote := newAgentMCPTestServer(t)
	s, db, _, _ := creationTestService(t)
	if err := s.EnsureBuiltinSkills(); err != nil {
		t.Fatal(err)
	}
	skillAdministratorFixture(t, db, "admin")
	if err := db.Create(&model.User{ID: "other", Username: "other", Role: model.UserRoleUser, Status: model.UserStatusActive}).Error; err != nil {
		t.Fatal(err)
	}
	admin := &model.User{ID: "admin", Username: "admin", Role: model.UserRoleAdmin, Status: model.UserStatusActive}
	view, err := s.SaveMCPConnection(admin, "", true, MCPConnectionInput{Name: "平台规范验收", Transport: "streamable_http", ServerURL: remote.url, AllowedUserIDs: []string{"other"}})
	if err != nil {
		t.Fatal(err)
	}
	requireTikHubInstalled(t, s, "other")
	granted, err := s.SkillDetail("other", model.MCPUsageGuideSkillID)
	if err != nil || !granted.IsAdded {
		t.Fatalf("granted user did not receive the MCP guide: %#v, %v", granted, err)
	}
	if _, err := s.SetSkillAdded("other", model.MCPUsageGuideSkillID, false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveMCPConnection(admin, view.ID, true, MCPConnectionInput{Name: "平台规范验收（已更新）", Transport: "streamable_http", ServerURL: remote.url, AllowedUserIDs: []string{"other"}}); err != nil {
		t.Fatal(err)
	}
	granted, err = s.SkillDetail("other", model.MCPUsageGuideSkillID)
	if err != nil || granted.IsAdded {
		t.Fatalf("updating a platform connection must not reinstall a guide the user removed: %#v, %v", granted, err)
	}
	repaired, err := s.UpdateMCPUsageGuide(admin, true)
	if err != nil || repaired.UserCount != 1 || repaired.SkippedCount != 0 {
		t.Fatalf("platform usage guide update did not repair granted users: %+v, %v", repaired, err)
	}
	granted, err = s.SkillDetail("other", model.MCPUsageGuideSkillID)
	if err != nil || !granted.IsAdded {
		t.Fatalf("platform explicit update did not restore the guide: %#v, %v", granted, err)
	}
}

func TestPlatformGuideManualOptOutAndDisabledBoundary(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	if err := s.EnsureBuiltinSkills(); err != nil {
		t.Fatal(err)
	}
	const guideID = model.DirectorGuideSkillID
	if _, err := s.SetSkillAdded("user", guideID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetSkillAgentMode("user", guideID, model.UserSkillAgentModeManual); err != nil {
		t.Fatal(err)
	}
	pool, err := s.cloudAgentBuildSkillPool("user", "搭一个导演台场景", nil)
	if err != nil {
		t.Fatal(err)
	}
	if pool.Versions[guideID] != "" || strings.Contains(pool.Hints, guideID) {
		t.Fatalf("manual guide still auto-injected: %v %q", pool.Versions, pool.Hints)
	}
	pinned, err := s.cloudAgentBuildSkillPool("user", "@[skill:"+guideID+"] 搭一个导演台场景", nil)
	if err != nil || pinned.Versions[guideID] == "" || len(pinned.Pinned) != 1 {
		t.Fatalf("explicitly pinned guide unavailable: %+v, %v", pinned, err)
	}
	if strings.Contains(buildCloudAgentGuideHints(nil, nil), guideID) {
		t.Fatal("empty guide catalog produced a hint")
	}
	if err := db.Model(&model.Skill{}).Where("id = ?", model.DramaProductionGuideSkillID).Update("status", model.SkillStatusDisabled).Error; err != nil {
		t.Fatal(err)
	}
	afterDisable, err := s.cloudAgentBuildSkillPool("user", "小说做成短剧", nil)
	if err != nil {
		t.Fatal(err)
	}
	if afterDisable.Versions[model.DramaProductionGuideSkillID] != "" || strings.Contains(afterDisable.Hints, model.DramaProductionGuideSkillID) {
		t.Fatalf("disabled guide remained available: %v %q", afterDisable.Versions, afterDisable.Hints)
	}
}
