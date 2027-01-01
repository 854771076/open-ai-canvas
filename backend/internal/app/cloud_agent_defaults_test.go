package app

import (
	"encoding/json"
	"strings"
	"testing"

	agenttool "yingce/backend/internal/agent/tool"
	"yingce/backend/internal/canvas"
	"yingce/backend/internal/canvas/contract"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func defaultsCall(name string, args any) cloudAgentCall {
	var call cloudAgentCall
	call.ID, call.Function.Name = "defaults-call", name
	raw, _ := json.Marshal(args)
	call.Function.Arguments = string(raw)
	return call
}

func TestCloudAgentDefaultsAccountFallback(t *testing.T) {
	s, db, _ := agentMediaFixture(t)
	if err := db.Model(&model.CanvasProject{}).Where("id = ?", "agent-canvas").Update("payload_json", `{"nodes":[],"connections":[],"productionDefaults":{"video":{"options":{"generateAudio":false,"size":"9:16"}},"image":{"modelSelection":{"kind":"logical","logicalModelId":"canvas-image"},"options":{}}}}`).Error; err != nil {
		t.Fatal(err)
	}
	req := agentTestRequest()
	req.PermissionMode = "auto"
	if err := json.Unmarshal([]byte(`{"video":{"modelSelection":{"kind":"channel","channelId":"channel","modelKey":"seedance-test"},"options":{"generateAudio":true,"durationSeconds":6,"size":"16:9"}},"image":{"modelSelection":{"kind":"logical","logicalModelId":"account-image"},"options":{"size":"1:1"}}}`), &req.AccountDefaults); err != nil {
		t.Fatal(err)
	}
	root, err := s.CreateCloudAgentRun("user", req, "")
	if err != nil {
		t.Fatal(err)
	}
	run, err := s.repo.CloudAgent("user", root.ID)
	if err != nil {
		t.Fatal(err)
	}
	state, err := cloudAgentDecode(run)
	if err != nil {
		t.Fatal(err)
	}
	d := state.ProductionDefaults
	if d.Image.ModelSelection.LogicalModelID != "canvas-image" || *d.Image.Options.Size != "1:1" || *d.Video.Options.Size != "9:16" || *d.Video.Options.GenerateAudio || *d.Video.Options.DurationSeconds != 6 || d.Video.ModelSelection.ModelKey != "seedance-test" {
		t.Fatalf("画布与账号配置合并错误：%+v", d)
	}
	req.PermissionMode = "request_approval"
	if validateCloudAgentRequest(&req) == nil {
		t.Fatal("非自动模式不应接受账号快照")
	}
	req.PermissionMode = "auto"
	count := 2
	req.AccountDefaults.Image.Options.Count = &count
	if validateCloudAgentRequest(&req) == nil {
		t.Fatal("账号偏好不能扩大生成数量")
	}
}

func TestCloudAgentAskUserAutoSpecs(t *testing.T) {
	d, err := contract.ParseProductionDefaults([]byte(`{"image":{"modelSelection":{"kind":"logical","logicalModelId":"configured"},"options":{"size":"9:16"}}}`))
	if err != nil {
		t.Fatal(err)
	}
	form := `{"question":"定妆图的图片模型、画幅和景别，按下面默认值出可以吗？","fields":[{"id":"model","type":"model_picker","title":"图片模型"},{"id":"aspectRatio","type":"segmented","title":"画幅"},{"id":"shot","type":"segmented","title":"景别"},{"id":"tier","type":"segmented","title":"清晰度（仅 Nano Banana 3 生效）"},{"id":"notes","type":"textarea","title":"补充说明"}]}`
	for _, tc := range []struct{ mode, prompt, args, phase string }{
		{"auto", "生成定妆图", form, "defaulted"},
		{"auto", "生成定妆图", `{"question":"图片画幅选哪个？","options":[{"label":"横屏"},{"label":"竖屏"}]}`, "defaulted"},
		{"request_approval", "生成定妆图", form, "question"},
		{"auto", "先问我再生成定妆图", form, "question"},
		{"auto", "生成定妆图", strings.Replace(form, "补充说明", "参考图选择", 1), "question"},
		{"auto", "生成视频", `{"question":"视频模型选哪个？","options":[{"label":"A"},{"label":"B"}]}`, "question"},
	} {
		state := &cloudAgentRuntime{Request: CloudAgentRequest{PermissionMode: tc.mode, CanvasID: "canvas", ContextScope: []string{"canvas"}, Prompt: tc.prompt}, ProductionDefaults: d}
		result, err := cloudAgentAskUser(defaultsCall("ask_user", json.RawMessage(tc.args)), state)
		if err != nil || result.(map[string]any)["phase"] != tc.phase {
			t.Fatalf("%+v: %v, %v", tc, result, err)
		}
		if tc.phase == "defaulted" && (state.ConfirmationRounds != 0 || state.PendingConfirmationFingerprint != "") {
			t.Fatal("自动沿用规格不能占用确认轮次")
		}
	}
}

func TestCloudAgentDefaultsEditorAndAgentShareDurableConfiguration(t *testing.T) {
	s, db, _ := agentMediaFixture(t)
	if err := db.AutoMigrate(&model.OfficialAsset{}); err != nil {
		t.Fatal(err)
	}
	// 本场景验收编辑器配置写入，不携带媒体 fixture 中故意构造的未入库引用。
	if err := db.Model(&model.CanvasProject{}).Where("id = ?", "agent-canvas").Update("payload_json", `{"nodes":[],"connections":[]}`).Error; err != nil {
		t.Fatal(err)
	}
	initial := json.RawMessage(`{"video":{"modelSelection":{"kind":"channel","channelId":"channel","modelKey":"seedance-test"},"options":{"size":"9:16","durationSeconds":6,"generateAudio":false}}}`)
	_, err := canvas.New(s.repo, nil).ApplyUserCanvasOperations("user", "agent-canvas", canvas.CanvasOperationsRequest{
		MutationID: "editor-defaults", Operations: []canvas.CanvasOperation{{Type: "set_field", Field: "productionDefaults", BeforeValue: json.RawMessage("null"), Value: initial}},
	})
	if err != nil {
		t.Fatal(err)
	}
	state := &cloudAgentRuntime{Request: CloudAgentRequest{CanvasID: "agent-canvas", PermissionMode: "request_approval", ContextScope: []string{"canvas"}}}
	read := defaultsCall(agenttool.CanvasDefaultsRead, map[string]any{})
	result, err := cloudAgentReadTool(s.repo, "user", state, read, s)
	if err != nil {
		t.Fatal(err)
	}
	before := result.(map[string]any)
	state.ProductionDefaults = before["defaults"].(*contract.ProductionDefaults)
	updated := json.RawMessage(`{"modelSelection":{"kind":"channel","channelId":"channel","modelKey":"seedance-test"},"options":{"size":"16:9","durationSeconds":6,"generateAudio":false}}`)
	call := defaultsCall(agenttool.CanvasDefaultsUpdate, map[string]any{"defaultsHash": before["defaultsHash"], "mode": "video", "defaults": updated})
	if !cloudAgentToolAllowed(state.Request, call.Function.Name) || agenttool.Of(call.Function.Name).ApprovalRequired(state.Request.PermissionMode) {
		t.Fatal("允许写入的会话应直接修改普通默认配置，不重复审批")
	}
	if _, err := applyCloudAgentDefaults(s.repo, "user", state.Request.CanvasID, call, mustRuntimePolicy(t, s)); err != nil {
		t.Fatal(err)
	}
	stored, err := s.repo.CanvasProjectForUser("user", "agent-canvas")
	if err != nil {
		t.Fatal(err)
	}
	doc, _ := creationDocument(stored.PayloadJSON)
	defaults, err := cloudAgentDefaultsFromDocument(doc)
	if err != nil || defaults.Video == nil || *defaults.Video.Options.Size != "16:9" {
		t.Fatalf("Agent 修改没有进入编辑器共用文档：%v, %v", defaults, err)
	}
	if *state.ProductionDefaults.Video.Options.Size != "9:16" {
		t.Fatal("修改默认值不应追改本轮冻结快照")
	}
	if _, err := applyCloudAgentDefaults(s.repo, "user", state.Request.CanvasID, call, mustRuntimePolicy(t, s)); err == nil {
		t.Fatal("旧配置哈希不得覆盖新版本")
	}
	if _, err := cloudAgentReadTool(s.repo, "other", state, read, s); err == nil {
		t.Fatal("不得读取他人画布默认配置")
	}
	state.Request.PermissionMode = "read_only"
	if cloudAgentToolAllowed(state.Request, call.Function.Name) {
		t.Fatal("只读会话不得获得默认配置修改工具")
	}
	var count int64
	if err := db.Model(&model.Task{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("修改配置不应创建生成任务：%d, %v", count, err)
	}
}

func TestCloudAgentDefaultsFreezeAtRunCreationAndPreserveOverrides(t *testing.T) {
	s, db, a := agentMediaFixture(t)
	project, _ := s.repo.CanvasProjectForUser("user", "agent-canvas")
	doc, _ := creationDocument(project.PayloadJSON)
	doc["productionDefaults"] = map[string]any{"video": map[string]any{"modelSelection": map[string]any{"kind": "channel", "channelId": "channel", "modelKey": "seedance-test"}, "options": map[string]any{"size": "9:16", "durationSeconds": 6, "generateAudio": false}}}
	raw, _ := json.Marshal(doc)
	if err := db.Model(&model.CanvasProject{}).Where("id = ?", project.ID).Update("payload_json", string(raw)).Error; err != nil {
		t.Fatal(err)
	}
	_, state := agentMediaRun(t, s, a, "auto")
	if state.ProductionDefaults == nil || *state.ProductionDefaults.Video.Options.Size != "9:16" {
		t.Fatal("创建运行应持久化服务端默认配置快照")
	}
	for _, tc := range []struct {
		name, raw, wantSize string
		wantDuration        int
	}{
		{"omitted", `{"mode":"video","prompt":"测试"}`, "9:16", 6},
		{"explicit", `{"mode":"video","prompt":"测试","size":"16:9","durationSeconds":8}`, "16:9", 8},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var args cloudAgentMediaArgs
			if err := json.Unmarshal([]byte(tc.raw), &args); err != nil {
				t.Fatal(err)
			}
			if err := s.resolveCloudAgentMediaConfiguration(&args, &state, tc.raw, doc, map[string]any{}); err != nil {
				t.Fatal(err)
			}
			if args.Size != tc.wantSize || args.Duration != tc.wantDuration || args.ChannelModelKey != "seedance-test" {
				t.Fatalf("默认值或本次覆盖错误：%+v", args)
			}
			if args.VideoGenerateAudio == nil || *args.VideoGenerateAudio {
				t.Fatal("显式 false 默认值必须保留")
			}
		})
	}
	call := defaultsCall("generate_media", map[string]any{"mode": "video", "prompt": "生成一个海边日落镜头", "nodeId": "defaults-video"})
	if _, plan, err := s.prepareCloudAgentMedia(&model.CloudAgentExecution{ID: state.RuntimeRunID, UserID: "user"}, &state, call); err != nil {
		t.Fatal(err)
	} else if plan.Args.Size != "9:16" || plan.Args.Duration != 6 || plan.Args.ChannelModelKey != "seedance-test" {
		t.Fatal("真实媒体准入未继承默认配置")
	}
	existing := cloudAgentMediaArgs{Mode: "video", NodeID: "saved", Prompt: "原规格"}
	baseline := map[string]any{"nodes": []any{map[string]any{"id": "saved", "type": "video", "metadata": map[string]any{"size": "1:1", "seconds": 4, "channelId": "channel", "channelModelKey": "seedance-test"}}}, "connections": []any{}}
	if err := s.resolveCloudAgentMediaConfiguration(&existing, &state, `{"mode":"video","nodeId":"saved"}`, baseline, map[string]any{}); err != nil || existing.Size != "1:1" || existing.Duration != 4 {
		t.Fatalf("已有节点不能被画布默认值重置：%+v, %v", existing, err)
	}
}

func TestCloudAgentDefaultsModelOverridePreservesUnmentionedOptions(t *testing.T) {
	for _, supported := range []bool{true, false} {
		t.Run(map[bool]string{true: "compatible", false: "unsupported_ratio"}[supported], func(t *testing.T) {
			s, db, a := agentMediaFixture(t)
			profile := DefaultModelCapabilityConfigForModel(string(model.ChannelInterfaceVolcengineArkVideo), "seedance-test")
			if !supported {
				profile.Video.Ratios, profile.Video.DefaultRatio = []string{"16:9"}, "16:9"
			}
			for _, row := range []any{
				&model.ChannelModel{ID: "alternate-video", ChannelID: "channel", ModelKey: "alternate", Capability: "video", Protocol: model.ChannelInterfaceVolcengineArkVideo, CapabilityConfigJSON: mustEncodeModelCapabilityConfig(t, profile), BillingMode: "per_second", PriceConfigured: true, Enabled: true},
				&model.ChannelModelPriceTier{ID: "alternate-tier", ChannelModelID: "alternate-video", SelectorKey: "{}", SelectorJSON: "{}", BillingMode: "per_second", UnitPriceMicrocredits: 1, PriceConfigured: true, Enabled: true},
			} {
				if err := db.Create(row).Error; err != nil {
					t.Fatal(err)
				}
			}
			run, state := agentMediaRun(t, s, a, "auto")
			if err := json.Unmarshal([]byte(`{"video":{"modelSelection":{"kind":"channel","channelId":"channel","modelKey":"seedance-test"},"options":{"size":"9:16","durationSeconds":6,"generateAudio":false}}}`), &state.ProductionDefaults); err != nil {
				t.Fatal(err)
			}
			call := defaultsCall("generate_media", map[string]any{"mode": "video", "prompt": "仅更换模型", "nodeId": "new-video", "channelId": "channel", "channelModelKey": "alternate"})
			req, plan, err := s.prepareCloudAgentMedia(run, &state, call)
			if err != nil {
				t.Fatal(err)
			}
			if plan.Args.Size != "9:16" || plan.Args.Duration != 6 || plan.Args.VideoGenerateAudio == nil || *plan.Args.VideoGenerateAudio || plan.Args.ChannelModelKey != "alternate" {
				t.Fatalf("仅覆盖模型不能清除画布默认参数：%+v", plan.Args)
			}
			// 使用真实任务的只预检路径，验证不兼容规格在收费提交前被拒绝。
			_, _, err = s.prepareCloudAgentEditedMedia(s.repo, run, &state, &req, plan)
			if supported && err != nil {
				t.Fatal(err)
			}
			if !supported && err == nil {
				t.Fatal("新模型不支持默认画幅时不能静默降级")
			}
			if *state.ProductionDefaults.Video.Options.Size != "9:16" {
				t.Fatal("本次模型覆盖不能修改运行默认快照")
			}
			var count int64
			if err := db.Model(&model.Task{}).Where("type = ?", "canvas_video").Count(&count).Error; err != nil || count != 0 {
				t.Fatalf("预检不能提交收费任务：%d, %v", count, err)
			}
		})
	}
}

func TestCloudAgentDefaultsRuntimeWritesAndUndoesWithoutApproval(t *testing.T) {
	for _, permission := range []string{"request_approval", "read_only"} {
		t.Run(permission, func(t *testing.T) {
			s, _, _ := agentMediaFixture(t)
			request := agentTestRequest()
			request.PermissionMode = permission
			request.Budget.MaxGenerationTasks, request.Budget.MaxVideoSeconds = 0, 0
			root, err := s.CreateCloudAgentRun("user", request, "")
			if err != nil {
				t.Fatal(err)
			}
			run, err := s.repo.CloudAgent("user", root.ID)
			if err != nil {
				t.Fatal(err)
			}
			state, err := cloudAgentDecode(run)
			if err != nil {
				t.Fatal(err)
			}
			state.ActiveTaskID = ""
			state.Calls = []cloudAgentCall{defaultsCall(agenttool.CanvasDefaultsUpdate, map[string]any{"defaultsHash": cloudAgentDefaultsHash(nil), "mode": "video", "defaults": map[string]any{"options": map[string]any{"size": "16:9"}}})}
			if err := s.advanceCloudAgentTool(run, &state); err != nil {
				t.Fatal(err)
			}
			project, err := s.repo.CanvasProjectForUser("user", "agent-canvas")
			if err != nil {
				t.Fatal(err)
			}
			doc, _ := creationDocument(project.PayloadJSON)
			defaults, _ := cloudAgentDefaultsFromDocument(doc)
			if permission == "read_only" {
				if defaults != nil {
					t.Fatal("只读运行不得通过真实执行器修改配置")
				}
				return
			}
			if defaults == nil || defaults.Video == nil || *defaults.Video.Options.Size != "16:9" || state.Approval != nil {
				t.Fatal("请求审批模式下，普通默认配置应在事务中直接保存")
			}
			found := false
			for _, event := range state.Events {
				if event.Type == "canvas_updated" && event.Payload["requiresRefresh"] == true {
					found = true
				}
			}
			if !found {
				t.Fatal("配置修改须通知前端重新读取完整配置")
			}
			if _, err := s.UndoCloudAgentCanvas("user", run.ID, "defaults-call", cloudAgentCanvasHash(doc), "恢复旧配置"); err != nil {
				t.Fatal(err)
			}
			project, _ = s.repo.CanvasProjectForUser("user", "agent-canvas")
			doc, _ = creationDocument(project.PayloadJSON)
			if doc["productionDefaults"] != nil {
				t.Fatal("撤销应恢复原配置")
			}
		})
	}
}

func TestCloudAgentDefaultsApplyToBatchItems(t *testing.T) {
	s, _ := agentMediaBatchFixture(t)
	args := map[string]any{"mode": "video", "items": []map[string]any{{"nodeId": "v1"}}}
	run, state := agentMediaBatchRun(t, s, args, 4)
	duration := 6.0
	audio := false
	state.ProductionDefaults = &contract.ProductionDefaults{
		Video: &contract.MediaDefaults{
			ModelSelection: &contract.ModelSelection{Kind: "channel", ChannelID: "channel", ModelKey: "seedance-test"},
			Options:        contract.Options{Size: stringPtr("9:16"), DurationSeconds: &duration, GenerateAudio: &audio},
		},
	}
	if err := s.repo.MutateCloudAgent("user", run.ID, run.Revision, func(current *model.CloudAgentExecution, _ *repository.Repository) error {
		return cloudAgentSave(current, &state)
	}); err != nil {
		t.Fatal(err)
	}
	run, state = agentMediaBatchState(t, s, run.ID)
	if err := s.advanceCloudAgentTool(run, &state); err != nil {
		t.Fatal(err)
	}
	run, state = agentMediaBatchState(t, s, run.ID)
	if state.Approval == nil || state.MediaBatch == nil || len(state.MediaBatch.Items) != 1 {
		t.Fatalf("batch defaults did not reach approval: status=%s approval=%+v err=%s", run.Status, state.Approval, run.FailureMessage)
	}
	var resolved cloudAgentMediaArgs
	if err := json.Unmarshal([]byte(state.MediaBatch.Items[0].Arguments), &resolved); err != nil {
		t.Fatal(err)
	}
	if resolved.ChannelID != "channel" || resolved.ChannelModelKey != "seedance-test" || resolved.Size != "9:16" || resolved.Duration != 6 || resolved.VideoGenerateAudio == nil || *resolved.VideoGenerateAudio {
		t.Fatalf("batch item did not inherit canvas defaults or lost explicit false: %+v", resolved)
	}
}

func TestCloudAgentDefaultsTextStyleAndAudioOptions(t *testing.T) {
	s, _, _ := agentMediaFixture(t)
	textCall := defaultsCall(agenttool.CanvasDefaultsUpdate, map[string]any{
		"defaultsHash": cloudAgentDefaultsHash(nil), "mode": "text",
		"text": map[string]any{"modelSelection": map[string]any{"kind": "logical", "logicalModelId": "logical-text"}},
	})
	if _, err := applyCloudAgentDefaults(s.repo, "user", "agent-canvas", textCall, mustRuntimePolicy(t, s)); err != nil {
		t.Fatal(err)
	}
	project, err := s.repo.CanvasProjectForUser("user", "agent-canvas")
	if err != nil {
		t.Fatal(err)
	}
	doc, _ := creationDocument(project.PayloadJSON)
	afterText, err := cloudAgentDefaultsFromDocument(doc)
	if err != nil || afterText.Text == nil || afterText.Text.ModelSelection == nil || afterText.Text.ModelSelection.LogicalModelID != "logical-text" {
		t.Fatalf("text default not stored: %+v, %v", afterText, err)
	}
	styleCall := defaultsCall(agenttool.CanvasDefaultsUpdate, map[string]any{
		"defaultsHash": cloudAgentDefaultsHash(afterText), "mode": "style",
		"style": map[string]any{"presetId": "qa-ink", "title": "QA 水墨", "prompt": "统一使用水墨笔触与留白构图"},
	})
	result, err := applyCloudAgentDefaults(s.repo, "user", "agent-canvas", styleCall, mustRuntimePolicy(t, s))
	if err != nil {
		t.Fatal(err)
	}
	updated := result.(map[string]any)["defaults"].(contract.ProductionDefaults)
	state := &cloudAgentRuntime{ProductionDefaults: &updated}
	if state.ProductionDefaults.Style == nil || state.ProductionDefaults.Style.Prompt == "" || state.ProductionDefaults.Text == nil {
		t.Fatalf("style or text default missing after update: %+v", state.ProductionDefaults)
	}
	styled := cloudAgentApplyStyleDefault("一只猫坐在窗边", state, "image")
	if !strings.Contains(styled, "【画布默认画风】") || !strings.Contains(styled, "水墨笔触") {
		t.Fatalf("agent image prompt did not inherit canvas style: %q", styled)
	}
	if again := cloudAgentApplyStyleDefault(styled, state, "image"); again != styled {
		t.Fatalf("style prompt was appended twice: %q", again)
	}
	if audio := cloudAgentApplyStyleDefault("配音文本", state, "audio"); audio != "配音文本" {
		t.Fatalf("audio prompt was unexpectedly changed: %q", audio)
	}
	audioDefaults, err := contract.ParseProductionDefaults(json.RawMessage(`{"audio":{"options":{"audioEmotionControlMethod":"自定义","audioEmotionHappy":"0.6","audioSpeed":"1.1"}}}`))
	if err != nil || audioDefaults.Audio == nil || audioDefaults.Audio.Options.AudioEmotionHappy == nil || *audioDefaults.Audio.Options.AudioEmotionHappy != "0.6" {
		t.Fatalf("audio emotion default rejected: %+v, %v", audioDefaults, err)
	}
	if _, err := contract.ParseProductionDefaults(json.RawMessage(`{"style":{"presetId":"x","title":"x","prompt":""}}`)); err == nil {
		t.Fatal("empty style prompt must be rejected")
	}
	legacyDoc := map[string]any{"nodes": []map[string]any{{
		"id": "style-1", "type": "text", "title": "项目画风 · 节点旧画风",
		"metadata": map[string]any{"workflowKind": "styleboard", "stylePresetId": "node-old", "prompt": "旧画风节点提示词", "content": "旧画风节点提示词"},
	}}}
	stored, err := cloudAgentDefaultsFromDocument(legacyDoc)
	if err != nil || stored != nil {
		t.Fatalf("an existing styleboard node must not become an explicit default style: %+v, %v", stored, err)
	}
	if got := cloudAgentApplyStyleDefault("一只猫坐在窗边", &cloudAgentRuntime{ProductionDefaults: stored}, "image"); got != "一只猫坐在窗边" {
		t.Fatalf("existing styleboard node unexpectedly injected a default style: %q", got)
	}
}
