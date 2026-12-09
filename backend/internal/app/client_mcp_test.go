package app

import (
	"encoding/json"
	"strings"
	"testing"
	"yingce/backend/internal/model"
)

func TestClientMCPPreflightWithoutAgentRunUsesRemainingGrant(t *testing.T) {
	s, db, _ := agentMediaFixture(t)
	if err := db.Model(&model.User{}).Where("id = ?", "user").Update("status", model.UserStatusActive).Error; err != nil {
		t.Fatal(err)
	}
	out, err := s.CreateProductionToken("user", ProductionTokenRequest{Name: "外部预检", Days: 1, Scopes: []string{"canvas:read", "canvas:write", "canvas:generate"}, Workspaces: []ClientMCPWorkspaceRequest{{WorkspaceID: "personal", Read: true, Write: true, Generate: true, ProductionLimits: ProductionLimits{BudgetMicrocredits: 1000000, MaxTasks: 1, MaxVideoSeconds: 12}}}})
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.AuthenticateProduction(out["token"].(string))
	if err != nil {
		t.Fatal(err)
	}
	call := func(tool, key string, args any) (any, error) {
		body, _ := json.Marshal(args)
		raw, _ := json.Marshal(clientMCPRequest{WorkspaceID: "personal", CanvasID: "agent-canvas", IdempotencyKey: key, Arguments: body})
		return s.CallProduction(p, tool, raw)
	}
	state, err := call("canvas_get_state", "", map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	_, err = call("canvas_apply_ops", "preflight-placeholder", map[string]any{"snapshotHash": state.(map[string]any)["snapshotHash"], "ops": []any{map[string]any{"type": "add_node", "id": "preflight-video", "nodeType": "video", "content": "晨光照亮车站"}}})
	if err != nil {
		t.Fatal(err)
	}
	args := map[string]any{"mode": "video", "items": []any{map[string]any{"nodeId": "preflight-video"}}, "channelId": "channel", "channelModelKey": "seedance-test", "durationSeconds": 12}
	result, err := call("canvas_preflight", "", args)
	if err != nil || result.(map[string]any)["ok"] != true {
		t.Fatalf("外部预检不应依赖站内运行记录: %+v %v", result, err)
	}
	for _, entity := range []any{&model.CloudAgentExecution{}, &model.Task{}, &model.BillingOrder{}, &model.ClientMCPMediaPreview{}} {
		var count int64
		if err = db.Model(entity).Count(&count).Error; err != nil || count != 0 {
			t.Fatalf("只读预检写入了执行或收费记录 %T: %d %v", entity, count, err)
		}
	}
	if err = db.Model(&model.ClientMCPWorkspaceGrant{}).Where("credential_id = ?", p.CredentialID).Update("tasks_used", 1).Error; err != nil {
		t.Fatal(err)
	}
	result, err = call("canvas_preflight", "", args)
	if err != nil || result.(map[string]any)["ok"] != false {
		t.Fatalf("预检未反映已用完的空间授权: %+v %v", result, err)
	}
}

func TestClientMCPResourceAttachPersistsAssetsInSelectedWorkspace(t *testing.T) {
	s, db := newTeamTextTestService(t)
	out, err := s.CreateProductionToken("worker", ProductionTokenRequest{Name: "绑定素材", Days: 1, Scopes: []string{"canvas:read", "canvas:write"}, Workspaces: []ClientMCPWorkspaceRequest{{WorkspaceID: "personal", Read: true, Write: true}, {WorkspaceID: "team", Read: true, Write: true}}})
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.AuthenticateProduction(out["token"].(string))
	if err != nil {
		t.Fatal(err)
	}
	for _, space := range []string{"personal", "team"} {
		owner := "worker"
		if space == "team" {
			owner = model.TeamContentKey("team")
		}
		call := func(tool, key string, args any) (any, error) {
			body, _ := json.Marshal(args)
			raw, _ := json.Marshal(clientMCPRequest{WorkspaceID: space, CanvasID: "asset-canvas-" + space, IdempotencyKey: key, Arguments: body})
			return s.CallProduction(p, tool, raw)
		}
		if _, err = call("canvas_create", "asset-create-"+space, map[string]any{"title": "绑定资源"}); err != nil {
			t.Fatal(err)
		}
		for _, kind := range []string{"image", "video", "audio"} {
			resourceID := "resource-" + space + "-" + kind
			mime := map[string]string{"image": "image/png", "video": "video/mp4", "audio": "audio/wav"}[kind]
			if err = db.Create(&model.Resource{ID: resourceID, UserID: owner, Kind: kind, MimeType: mime, Status: model.ResourceStatusReady, Width: 640, Height: 360, DurationMs: 3000, Size: 100}).Error; err != nil {
				t.Fatal(err)
			}
			state, e := call("canvas_get_state", "", map[string]any{})
			if e != nil {
				t.Fatal(e)
			}
			args := map[string]any{"resourceId": resourceID, "nodeId": "import-" + kind, "snapshotHash": state.(map[string]any)["snapshotHash"]}
			for repeat := 0; repeat < 2; repeat++ {
				result, e := call("canvas_resource_attach", "asset-attach-"+space+"-"+kind, args)
				if e != nil {
					t.Fatal(space, kind, e)
				}
				asset, e := s.repo.AssetForUser(owner, result.(map[string]any)["assetId"].(string))
				if e != nil || asset.Kind != kind || !strings.Contains(asset.PayloadJSON, resourceID) {
					t.Fatal("素材未按归属保存", e)
				}
			}
		}
		character, e := call("canvas_create_character", "asset-character-"+space, map[string]any{"nodeId": "character", "name": "空间角色", "imageNodeId": "import-image", "audioNodeId": "import-audio"})
		if e != nil {
			t.Fatal("角色卡必须使用当前空间资源", space, e)
		}
		assetID := character.(map[string]any)["characterAssetId"].(string)
		if _, e = s.repo.UserCharacterAsset(owner, assetID); e != nil {
			t.Fatal("角色资产未保存到画布所属空间", space, e)
		}
		cardNode := map[string]any{"metadata": map[string]any{"characterAssetId": assetID}}
		if _, e = cloudAgentResolveCharacter(s.repo, "worker", "", cardNode); e != nil {
			t.Fatal("操作成员无法读取新角色", space, e)
		}
		if _, e = cloudAgentResolveCharacter(s.repo, "outsider", "", cardNode); e == nil {
			t.Fatal("其他用户读取了角色资产", space)
		}
		if space == "team" {
			if _, e = s.repo.UserCharacterAsset("worker", assetID); e == nil {
				t.Fatal("团队角色泄漏到个人库")
			}
			if e = db.Model(&model.TeamMembership{}).Where("id = ?", "worker-member").Update("status", "removed").Error; e != nil {
				t.Fatal(e)
			}
			if _, e = cloudAgentResolveCharacter(s.repo, "worker", "", cardNode); e == nil {
				t.Fatal("离队成员仍可读取团队角色")
			}
			if e = db.Model(&model.TeamMembership{}).Where("id = ?", "worker-member").Update("status", "active").Error; e != nil {
				t.Fatal(e)
			}
		}
		state, e := call("canvas_get_state", "", map[string]any{})
		if e != nil {
			t.Fatal(e)
		}
		foreign := "resource-team-image"
		if space == "team" {
			foreign = "resource-personal-image"
		}
		if _, e = call("canvas_resource_attach", "asset-cross-"+space, map[string]any{"resourceId": foreign, "nodeId": "foreign", "snapshotHash": state.(map[string]any)["snapshotHash"]}); e == nil {
			t.Fatal("允许绑定其他空间的资源")
		}
	}
}

func TestClientMCPPersonalCanvasGrantAndIdempotency(t *testing.T) {
	s, _, user := assistantTestService(t)
	t.Setenv("CANVAS_PRODUCTION_ENABLED", "false")
	out, err := s.CreateProductionToken(user.ID, ProductionTokenRequest{Name: "只编辑个人画布", Days: 1, Scopes: []string{"canvas:read", "canvas:write"}, Workspaces: []ClientMCPWorkspaceRequest{{WorkspaceID: "personal", Read: true, Write: true}}})
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.AuthenticateProduction(out["token"].(string))
	if err != nil {
		t.Fatal(err)
	}
	create := json.RawMessage(`{"workspaceId":"personal","canvasId":"external-canvas","idempotencyKey":"create-once","arguments":{"title":"外部画布"}}`)
	for i := 0; i < 2; i++ {
		if _, err = s.CallProduction(p, "canvas_create", create); err != nil {
			t.Fatal("无法通过外部工具创建画布", err)
		}
	}
	meta, err := s.UserCanvasProjectMetadata(user.ID, "external-canvas")
	if err != nil || meta.Title != "外部画布" || meta.Revision != 1 {
		t.Fatalf("画布未幂等保存: %+v %v", meta, err)
	}
	if _, err = s.CallProduction(p, "canvas_list", json.RawMessage(`{"workspaceId":"another-team"}`)); err == nil {
		t.Fatal("凭据跨空间读取")
	}
	if _, err = s.CallProduction(p, "production_capabilities", nil); err == nil {
		t.Fatal("画布凭据获得生产权限")
	}
	credentials, err := s.ProductionTokens(user.ID)
	if err != nil || len(credentials) != 1 {
		t.Fatal(err)
	}
	if err = s.RevokeProductionToken(user.ID, credentials[0].ID); err != nil {
		t.Fatal(err)
	}
	if _, err = s.CallProduction(p, "canvas_list", json.RawMessage(`{"workspaceId":"personal"}`)); err == nil {
		t.Fatal("已撤销凭据仍可读取")
	}
}

func TestClientMCPTeamScopeReadOnlyAndMemberRevocation(t *testing.T) {
	s, db := newTeamTextTestService(t)
	out, err := s.CreateProductionToken("worker", ProductionTokenRequest{Name: "团队画布编辑", Days: 1, Scopes: []string{"canvas:read", "canvas:write"}, Workspaces: []ClientMCPWorkspaceRequest{{WorkspaceID: "team", Read: true, Write: true}}})
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.AuthenticateProduction(out["token"].(string))
	if err != nil {
		t.Fatal(err)
	}
	call := func(tool, key, arguments string) (any, error) {
		raw, _ := json.Marshal(clientMCPRequest{WorkspaceID: "team", CanvasID: "team-mcp", IdempotencyKey: key, Arguments: json.RawMessage(arguments)})
		return s.CallProduction(p, tool, raw)
	}
	if _, err = call("canvas_create", "create-team", "{\"title\":\"团队外部画布\"}"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.UserCanvasProjectMetadata("worker", "team-mcp"); err == nil {
		t.Fatal("团队内容落入个人空间")
	}
	state, err := call("canvas_get_state", "", "{}")
	if err != nil {
		t.Fatal(err)
	}
	hash := state.(map[string]any)["snapshotHash"].(string)
	args, _ := json.Marshal(map[string]any{"snapshotHash": hash, "ops": []any{map[string]any{"type": "add_node", "id": "text-one", "nodeType": "text", "content": "团队故事"}}})
	if _, err = call("canvas_apply_ops", "edit-team-1", string(args)); err != nil {
		t.Fatal(err)
	}
	if _, err = s.CallProduction(p, "canvas_get_state", json.RawMessage(`{"workspaceId":"personal","canvasId":"team-mcp"}`)); err == nil {
		t.Fatal("空间参数未限制内容")
	}
	readOnly, err := s.CreateProductionToken("worker", ProductionTokenRequest{Name: "只读团队", Days: 1, Scopes: []string{"canvas:read"}, Workspaces: []ClientMCPWorkspaceRequest{{WorkspaceID: "team", Read: true}}})
	if err != nil {
		t.Fatal(err)
	}
	reader, _ := s.AuthenticateProduction(readOnly["token"].(string))
	if _, err = s.CallProduction(reader, "canvas_create", json.RawMessage(`{"workspaceId":"team","canvasId":"forbidden","idempotencyKey":"no-write","arguments":{"title":"越权"}}`)); err == nil {
		t.Fatal("只读授权写入画布")
	}
	if err = db.Model(&model.TeamMembership{}).Where("id = ?", "worker-member").Update("status", "removed").Error; err != nil {
		t.Fatal(err)
	}
	if _, err = call("canvas_get_state", "", "{}"); err == nil {
		t.Fatal("离队成员凭旧授权继续访问")
	}
}

func TestClientMCPMediaPreviewStartReplaysOneTask(t *testing.T) {
	s, db, media := agentMediaFixture(t)
	if err := db.Model(&model.User{}).Where("id = ?", "user").Update("status", model.UserStatusActive).Error; err != nil {
		t.Fatal(err)
	}
	limits := ProductionLimits{BudgetMicrocredits: 1000000, MaxTasks: 1, MaxVideoSeconds: 12}
	out, err := s.CreateProductionToken("user", ProductionTokenRequest{Name: "一次生成", Days: 1, Scopes: []string{"canvas:read", "canvas:write", "canvas:generate"}, Workspaces: []ClientMCPWorkspaceRequest{{WorkspaceID: "personal", Read: true, Write: true, Generate: true, ProductionLimits: limits}}})
	if err != nil {
		t.Fatal(err)
	}
	p, _ := s.AuthenticateProduction(out["token"].(string))
	rawArgs, _ := json.Marshal(media)
	raw, _ := json.Marshal(clientMCPRequest{WorkspaceID: "personal", CanvasID: "agent-canvas", Arguments: rawArgs})
	preview, err := s.CallProduction(p, "canvas_media_preview", raw)
	if err != nil {
		t.Fatal("生成预检失败", err)
	}
	view := preview.(map[string]any)
	startArgs, _ := json.Marshal(map[string]any{"previewId": view["previewId"], "digest": view["digest"]})
	start, _ := json.Marshal(clientMCPRequest{WorkspaceID: "personal", CanvasID: "agent-canvas", IdempotencyKey: "submit-once", Arguments: startArgs})
	var taskID string
	for i := 0; i < 2; i++ {
		result, e := s.CallProduction(p, "canvas_media_start", start)
		if e != nil {
			t.Fatal("提交失败", e)
		}
		id := result.(map[string]any)["taskId"].(string)
		if taskID != "" && taskID != id {
			t.Fatal("重复创建任务")
		}
		taskID = id
	}
	grants, err := s.CallProduction(p, "client_capabilities", nil)
	if err != nil {
		t.Fatal(err)
	}
	workspaces := grants.(map[string]any)["workspaces"].([]map[string]any)
	grant := workspaces[0]["grant"].(model.ClientMCPWorkspaceGrant)
	if grant.TasksUsed != 1 || grant.VideoSecondsUsed != 12 || grant.CommittedMicrocredits <= 0 {
		t.Fatalf("授权未按一次提交累计: %+v", grant)
	}
	get, _ := json.Marshal(clientMCPRequest{WorkspaceID: "personal", CanvasID: "agent-canvas", Arguments: json.RawMessage(`{"taskId":"` + taskID + `"}`)})
	if _, err = s.CallProduction(p, "canvas_task_get", get); err != nil {
		t.Fatal(err)
	}
	task, err := s.repo.TaskForUser("user", taskID)
	if err != nil || !strings.Contains(task.InputJSON, "clientMCPPreviewId") {
		t.Fatal("持久任务丢失完成回写来源", err)
	}
	resource := model.Resource{ID: "mcp-output-video", UserID: "user", Kind: "video", MimeType: "video/mp4", Status: model.ResourceStatusReady, Width: 640, Height: 360, Size: 100}
	if err = db.Create(&resource).Error; err != nil {
		t.Fatal(err)
	}
	var input map[string]any
	if err = json.Unmarshal([]byte(task.InputJSON), &input); err != nil {
		t.Fatal(err)
	}
	delete(input, "clientMCPPreviewId")
	legacyInput, _ := json.Marshal(input)
	if err = db.Model(task).Updates(map[string]any{"status": model.TaskStatusSucceeded, "input_json": string(legacyInput), "result_json": `{"video":{"resourceId":"mcp-output-video","storageKey":"resource:mcp-output-video"}}`}).Error; err != nil {
		t.Fatal(err)
	}
	result, err := s.CallProduction(p, "canvas_task_get", get)
	if err != nil || result.(map[string]any)["writebackError"] != nil {
		t.Fatal("原产物补写失败", result, err)
	}
	canvas, err := s.repo.CanvasProjectForUser("user", "agent-canvas")
	if err != nil || !strings.Contains(canvas.PayloadJSON, "resource:mcp-output-video") {
		t.Fatal("生成结果未回写原节点", err)
	}
	if _, err = s.CallProduction(p, "canvas_task_get", get); err != nil {
		t.Fatal(err)
	}
	again, err := s.repo.CanvasProjectForUser("user", "agent-canvas")
	if err != nil || again.Revision != canvas.Revision {
		t.Fatal("重复查询不能再次改写已完成的媒体节点", err)
	}
	var tasks int64
	if err = db.Model(&model.Task{}).Count(&tasks).Error; err != nil || tasks != 1 {
		t.Fatal("补写不得创建新生成任务", tasks, err)
	}
	invalidReplay, _ := json.Marshal(clientMCPRequest{WorkspaceID: "personal", CanvasID: "agent-canvas", Arguments: startArgs})
	if _, err = s.CallProduction(p, "canvas_media_start", invalidReplay); err == nil {
		t.Fatal("已有任务重放仍必须校验稳定幂等键")
	}
}

func TestClientMCPTeamTextQuotePayerAndWriteback(t *testing.T) {
	s, db := newTeamTextTestService(t)
	if err := db.Create(&model.CanvasProject{ID: "team-mcp-text", UserID: model.TeamContentKey("team"), PayloadJSON: `{"nodes":[],"connections":[]}`}).Error; err != nil {
		t.Fatal(err)
	}
	out, err := s.CreateProductionToken("worker", ProductionTokenRequest{Name: "团队生成", Days: 1, Scopes: []string{"canvas:read", "canvas:write", "canvas:generate"}, Workspaces: []ClientMCPWorkspaceRequest{{WorkspaceID: "team", Read: true, Write: true, Generate: true, ProductionLimits: ProductionLimits{BudgetMicrocredits: 1000000, MaxTasks: 1, MaxVideoSeconds: 0}}}})
	if err != nil {
		t.Fatal(err)
	}
	p, _ := s.AuthenticateProduction(out["token"].(string))
	call := func(tool, key string, args any) (any, error) {
		body, _ := json.Marshal(args)
		raw, _ := json.Marshal(clientMCPRequest{WorkspaceID: "team", CanvasID: "team-mcp-text", IdempotencyKey: key, Arguments: body})
		return s.CallProduction(p, tool, raw)
	}
	state, err := call("canvas_get_state", "", map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	preview, err := call("canvas_text_preview", "", map[string]any{"prompt": "写一段重逢", "title": "重逢", "snapshotHash": state.(map[string]any)["snapshotHash"], "channelId": "channel", "channelModelKey": "text-test", "maxOutputTokens": 128})
	if err != nil {
		t.Fatal("团队文本预检", err)
	}
	view := preview.(map[string]any)
	start := map[string]any{"previewId": view["previewId"], "digest": view["digest"]}
	result, err := call("canvas_media_start", "team-text-start", start)
	if err != nil {
		t.Fatal("团队文本启动", err)
	}
	taskID := result.(map[string]any)["taskId"].(string)
	task, err := s.repo.TaskForUser("worker", taskID)
	if err != nil {
		t.Fatal(err)
	}
	order, err := s.repo.BillingOrder(task.BillingOrderID)
	if err != nil || order.TeamID != "team" || order.BillingAccountID != model.TeamMemberCreditAccountID("worker-member") {
		t.Fatal("团队文本付款账户错误", err)
	}
	if task.UserID != "worker" {
		t.Fatal("任务执行身份不是原成员")
	}
	if err = db.Model(task).Updates(map[string]any{"status": model.TaskStatusSucceeded, "result_json": `{"text":"车站重逢。"}`}).Error; err != nil {
		t.Fatal(err)
	}
	if _, err = call("canvas_task_get", "", map[string]any{"taskId": taskID}); err != nil {
		t.Fatal(err)
	}
	text, err := call("canvas_read_text", "", map[string]any{"nodeId": view["nodeId"]})
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(text)
	if !strings.Contains(string(body), "车站重逢。") {
		t.Fatalf("结果未回写团队画布: %s", body)
	}
	before, err := s.repo.CanvasProjectMetadataForUser(model.TeamContentKey("team"), "team-mcp-text")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = call("canvas_task_get", "", map[string]any{"taskId": taskID}); err != nil {
		t.Fatal(err)
	}
	after, err := s.repo.CanvasProjectMetadataForUser(model.TeamContentKey("team"), "team-mcp-text")
	if err != nil || after.Revision != before.Revision {
		t.Fatal("重复查询不能再次改写已完成的文本节点", err)
	}
	var personal model.CreditAccount
	if err = db.First(&personal, "user_id = ?", "worker").Error; err != nil || personal.AvailableMicrocredits != 1234 || personal.ReservedMicrocredits != 0 {
		t.Fatal("团队生成占用了个人积分", err)
	}
}
