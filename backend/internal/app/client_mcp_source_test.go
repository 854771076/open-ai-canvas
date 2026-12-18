package app

import (
	"encoding/json"
	"testing"
	"time"
	"yingce/backend/internal/model"
)

func TestClientMCPSourceAcceptsConversationDecisionBeforeQuote(t *testing.T) {
	t.Setenv("CANVAS_PUBLIC_BASE_URL", "https://canvas.example.test")
	s, db, _ := agentMediaFixture(t)
	seedAgentMediaVersion(t, s, db)
	if err := db.Model(&model.User{}).Where("id = ?", "user").Update("status", model.UserStatusActive).Error; err != nil {
		t.Fatal(err)
	}
	grant := ProductionTokenRequest{Name: "来源确认验收", Days: 1, Scopes: []string{"canvas:read", "canvas:write", "canvas:generate"}, Workspaces: []ClientMCPWorkspaceRequest{{WorkspaceID: "personal", Read: true, Write: true, Generate: true, ProductionLimits: ProductionLimits{BudgetMicrocredits: 100000000, MaxTasks: 5, MaxVideoSeconds: 60}}}}
	out, err := s.CreateProductionToken("user", grant)
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.AuthenticateProduction(out["token"].(string))
	if err != nil {
		t.Fatal(err)
	}
	preview := func(principal *ProductionPrincipal, args map[string]any) (map[string]any, error) {
		body, _ := json.Marshal(args)
		raw, _ := json.Marshal(clientMCPRequest{WorkspaceID: "personal", CanvasID: "agent-canvas", Arguments: body})
		result, err := s.CallProduction(principal, "canvas_media_preview", raw)
		if err != nil {
			return nil, err
		}
		return result.(map[string]any), nil
	}
	args := map[string]any{"mode": "video", "prompt": "清晨，独立新建一个车站镜头。", "nodeId": "independent", "channelId": "channel", "channelModelKey": "seedance-test", "durationSeconds": 6, "size": "9:16", "referenceNodeIds": []string{}}
	pending, err := preview(p, args)
	if err != nil {
		t.Fatal("来源保护不应返回 500", err)
	}
	id := pending["sourceConfirmationId"].(string)
	if pending["requiresSourceConfirmation"] != true || pending["previewId"] != nil {
		t.Fatal("未确认就产生了报价", pending)
	}
	if pending["confirmationUrl"] != nil {
		t.Fatal("单次来源选择不应引导用户打开浏览器")
	}
	again, err := preview(p, args)
	if err != nil || again["sourceConfirmationId"] != id {
		t.Fatal("重复预检没有复用待确认请求", err)
	}
	args["sourceConfirmationId"] = id
	if _, err = preview(p, args); err != nil {
		t.Fatal(err)
	}
	for entity, want := range map[any]int64{&model.Task{}: 1, &model.BillingOrder{}: 0, &model.ClientMCPMediaPreview{}: 0, &model.ClientMCPMediaSource{}: 1} {
		var count int64
		if err = db.Model(entity).Count(&count).Error; err != nil || count != want {
			t.Fatalf("确认前写入了非预期记录 %T: %d %v", entity, count, err)
		}
	}
	if _, err = s.ClientMCPMediaSourceConsent("other", id); err == nil {
		t.Fatal("其他账号读取了确认请求")
	}
	if _, err = s.ConfirmClientMCPMediaSource("user", id, nil, true); err == nil {
		t.Fatal("未选择来源时默认同意了独立创作")
	}
	invalid := "missing"
	if _, err = s.ConfirmClientMCPMediaSource("user", id, &invalid, true); err == nil {
		t.Fatal("接受了列表外来源")
	}
	otherToken, err := s.CreateProductionToken("user", grant)
	if err != nil {
		t.Fatal(err)
	}
	otherPrincipal, _ := s.AuthenticateProduction(otherToken["token"].(string))
	args["sourceDecision"] = map[string]any{"approve": true, "nodeId": ""}
	if _, err = preview(otherPrincipal, args); err == nil {
		t.Fatal("确认请求被另一个凭据使用")
	}
	args["sourceDecision"] = map[string]any{"nodeId": ""}
	if _, err = preview(p, args); err == nil {
		t.Fatal("缺少明确决定时批准了来源")
	}
	args["sourceDecision"] = map[string]any{"approve": true}
	if _, err = preview(p, args); err == nil {
		t.Fatal("缺少节点选择时默认独立创作")
	}
	args["sourceDecision"] = map[string]any{"approve": true, "nodeId": "missing"}
	if _, err = preview(p, args); err == nil {
		t.Fatal("MCP 接受了候选列表外的来源")
	}
	independent := ""
	for i := 0; i < 2; i++ {
		args["sourceDecision"] = map[string]any{"approve": true, "nodeId": independent}
		if result, err := preview(p, args); err != nil || result["previewId"] == nil {
			t.Fatal("对话选择未通过 MCP 完成报价", err)
		}
	}
	delete(args, "sourceDecision")
	original := "original"
	if _, err = s.ConfirmClientMCPMediaSource("user", id, &original, true); err == nil {
		t.Fatal("已确认来源被改写")
	}
	args["prompt"] = "修改后的新意图"
	if _, err = preview(p, args); err == nil {
		t.Fatal("来源确认被用于不同提示词")
	}
	args["prompt"] = "清晨，独立新建一个车站镜头。"
	quoted, err := preview(p, args)
	if err != nil || quoted["previewId"] == nil {
		t.Fatalf("确认后未进入独立报价: %+v %v", quoted, err)
	}
	saved, err := s.repo.ClientMCPPreview(p.CredentialID, quoted["previewId"].(string))
	if err != nil {
		t.Fatal(err)
	}
	var plan clientMCPMediaPlan
	if err = json.Unmarshal([]byte(saved.PlanJSON), &plan); err != nil {
		t.Fatal(err)
	}
	if plan.Plan.Args.InheritFromNodeID != "" {
		t.Fatal("独立创作意外继承了旧版本")
	}
	var taskCount int64
	db.Model(&model.Task{}).Count(&taskCount)
	if taskCount != 1 {
		t.Fatal("报价提交了生成任务")
	}
	limits, _ := s.repo.ClientMCPGrant(p.CredentialID, "personal")
	if limits.TasksUsed != 0 || limits.CommittedMicrocredits != 0 {
		t.Fatal("来源确认或报价消耗了委托额度")
	}

	// 沿用已有版本同样绑定原任务，确认后仍只报价。
	delete(args, "sourceConfirmationId")
	args["nodeId"] = "inherited"
	next, err := preview(p, args)
	if err != nil {
		t.Fatal(err)
	}
	nextID := next["sourceConfirmationId"].(string)
	args["sourceConfirmationId"] = nextID
	args["sourceDecision"] = map[string]any{"approve": true, "nodeId": original}
	quoted, err = preview(p, args)
	delete(args, "sourceDecision")
	if err != nil {
		t.Fatal("已有版本无法报价", err)
	}
	saved, _ = s.repo.ClientMCPPreview(p.CredentialID, quoted["previewId"].(string))
	json.Unmarshal([]byte(saved.PlanJSON), &plan)
	confirmed, err := s.repo.ClientMCPSource(nextID, false)
	if err != nil || plan.Plan.Args.InheritFromNodeID != "original" || confirmed.SelectedTaskID != "original-task" {
		t.Fatal("未绑定实际选择的生成版本")
	}

	delete(args, "sourceConfirmationId")
	args["nodeId"] = "rejected"
	reject, err := preview(p, args)
	if err != nil {
		t.Fatal(err)
	}
	rejectedID := reject["sourceConfirmationId"].(string)
	args["sourceConfirmationId"] = rejectedID
	args["sourceDecision"] = map[string]any{"approve": false}
	if _, err = preview(p, args); err == nil {
		t.Fatal("拒绝后继续报价")
	}
	delete(args, "sourceDecision")
	rejectedRow, err := s.repo.ClientMCPSource(rejectedID, false)
	if err != nil || rejectedRow.Status != "rejected" {
		t.Fatal("对话拒绝未持久化", err)
	}
	if _, err = s.ConfirmClientMCPMediaSource("user", rejectedID, &independent, true); err == nil {
		t.Fatal("拒绝后重新批准了原请求")
	}
	delete(args, "sourceConfirmationId")
	if _, err = preview(p, args); err == nil {
		t.Fatal("省略确认 ID 绕过了用户拒绝")
	}

	delete(args, "sourceConfirmationId")
	args["nodeId"] = "changed-canvas"
	stale, err := preview(p, args)
	if err != nil {
		t.Fatal(err)
	}
	canvas, err := s.repo.CanvasProjectForUser("user", "agent-canvas")
	if err != nil {
		t.Fatal(err)
	}
	doc, err := creationDocument(canvas.PayloadJSON)
	if err != nil {
		t.Fatal(err)
	}
	doc["title"] = "确认期间画布已编辑"
	changed, _ := json.Marshal(doc)
	if err = db.Model(canvas).Update("payload_json", string(changed)).Error; err != nil {
		t.Fatal(err)
	}
	if _, err = s.ConfirmClientMCPMediaSource("user", stale["sourceConfirmationId"].(string), &independent, true); err == nil {
		t.Fatal("画布变化后仍可确认旧来源")
	}
	fresh, err := preview(p, args)
	if err != nil || fresh["sourceConfirmationId"] == stale["sourceConfirmationId"] {
		t.Fatal("新快照复用了已失效的来源确认", err)
	}
	args["nodeId"] = "expired"
	expired, err := preview(p, args)
	if err != nil {
		t.Fatal(err)
	}
	expiredID := expired["sourceConfirmationId"].(string)
	db.Model(&model.ClientMCPMediaSource{}).Where("id = ?", expiredID).Update("expires_at", time.Now().UTC().Add(-time.Minute))
	if _, err = s.ConfirmClientMCPMediaSource("user", expiredID, &independent, true); err == nil {
		t.Fatal("过期确认仍可批准")
	}
	if err = s.RevokeProductionToken("user", p.CredentialID); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ClientMCPMediaSourceConsent("user", nextID); err == nil {
		t.Fatal("撤销凭据后仍可使用来源确认")
	}
}
