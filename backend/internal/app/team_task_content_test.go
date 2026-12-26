package app

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"yingce/backend/internal/model"
)

const teamMediaInput = `{"mode":"image","workspace":{"actorId":"worker","teamId":"team","membershipId":"worker-member","billingSource":"team"}}`

func TestTeamTaskContentOwnerValidation(t *testing.T) {
	for _, actor := range []string{"worker", "t:team"} {
		task := &model.Task{UserID: actor, InputJSON: teamMediaInput}
		if owner, err := taskContentOwner(task); err != nil || owner != model.TeamContentKey("team") {
			t.Fatalf("owner=%s err=%v", owner, err)
		}
		task.InputJSON = completedTaskInputJSON(task.InputJSON)
		if owner, err := taskContentOwner(task); err != nil || owner != model.TeamContentKey("team") {
			t.Fatalf("完成任务丢失团队归属：owner=%s err=%v input=%s", owner, err, task.InputJSON)
		}
	}
	for _, raw := range []string{`{"workspace":null}`, `{"workspace":{}}`, teamMediaInput} {
		if _, err := taskContentOwner(&model.Task{UserID: "stranger", InputJSON: raw}); err == nil {
			t.Fatalf("非法归属被接受：%s", raw)
		}
	}
}

func TestTeamResourceReferencesIncludePrivateAgentTasksWithoutConversationTitle(t *testing.T) {
	s, db := newTeamTextTestService(t)
	if err := db.Create(&model.Resource{ID: "team-source", UserID: model.TeamContentKey("team"), Kind: "image", Status: model.ResourceStatusReady}).Error; err != nil {
		t.Fatal(err)
	}
	input := `{"workspace":{"actorId":"worker","teamId":"team","membershipId":"worker-member","billingSource":"team"},"referenceImages":[{"storageKey":"resource:team-source"}]}`
	if err := db.Create(&model.Task{ID: "private-agent-child", UserID: "worker", Type: "canvas_image", Prompt: "私有会话内容", InputJSON: input, Status: model.TaskStatusRunning}).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.repo.UpsertCloudAgentResourceLeases("worker", "private-run", "private-approval", []string{"team-source"}, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	snapshot, err := s.repo.ResourceReferenceSnapshotExcludingAssets(model.TeamContentKey("team"), nil, []string{"team-source"})
	if err != nil {
		t.Fatal(err)
	}
	taskFound, leaseFound := false, false
	for _, doc := range snapshot.Documents {
		if doc.ID == "private-agent-child" {
			taskFound = true
			if doc.Title != "团队 Agent 任务" {
				t.Fatal("团队资源引用泄漏了私有会话正文")
			}
		}
	}
	for _, ref := range snapshot.Direct {
		if ref.Kind == "Agent 待执行引用" && ref.ResourceID == "team-source" {
			leaseFound = true
		}
	}
	if !taskFound || !leaseFound {
		t.Fatal("团队删除检查遗漏了成员的 Agent 引用")
	}
}

func TestTeamAudioReviewUsesOriginalMemberAccount(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("需要 FFmpeg 核验原音频")
	}
	s, db := newMediaRecoveryTestService(t)
	path := filepath.Join(t.TempDir(), "original.wav")
	if out, err := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono", "-t", "1", path).CombinedOutput(); err != nil {
		t.Fatalf("fixture: %s %v", out, err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	result, err := s.persistGeneratedMediaResult(model.TeamContentKey("team"), map[string]any{"audio": map[string]any{"dataUrl": dataURL("audio/wav", data)}})
	if err != nil {
		t.Fatal(err)
	}
	order := model.BillingOrder{ID: "team-audio-order", TaskID: "team-audio-task", UserID: "worker", TeamID: "team", MembershipID: "worker-member", BillingAccountID: model.TeamMemberCreditAccountID("worker-member"), IdempotencyKey: "team-audio", Status: model.BillingStatusUncertain, Capability: "audio", BillingMode: "per_second", UnitPriceMicrocredits: 100, Quantity: 1, MultiplierBasisPoints: 10000, AmountMicrocredits: 100, ReservedAmountMicrocredits: 100}
	task := model.Task{ID: order.TaskID, UserID: "worker", Type: "canvas_audio", BillingOrderID: order.ID, InputJSON: teamMediaInput, ResultJSON: mustJSON(result), Status: model.TaskStatusSucceeded}
	for _, row := range []any{&model.User{ID: "worker", Username: "worker", Status: model.UserStatusActive}, &model.Team{ID: "team", Name: "音频团队", OwnerUserID: "worker", Status: model.TeamActive}, &model.TeamMembership{ID: "worker-member", TeamID: "team", UserID: "worker", Role: model.TeamOwner, Status: model.TeamActive}, &order, &task, &model.CreditAccount{Kind: model.CreditAccountTeamMember, TeamID: "team", MembershipID: "worker-member", ReservedMicrocredits: 100}} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	admin := &model.User{ID: "admin", Role: model.UserRoleAdmin}
	forged := order
	forged.MembershipID = "other-member"
	if err := s.settleReviewedAudio(admin, &forged, "核对"); err == nil {
		t.Fatal("接受了不同成员的原订单")
	}
	if err := s.settleReviewedAudio(admin, &order, "核对团队原音频"); err != nil {
		t.Fatal(err)
	}
	saved, err := s.repo.BillingOrder(order.ID)
	if err != nil || saved.Status != model.BillingStatusSettled || saved.ActualAmountMicrocredits != 100 {
		t.Fatalf("团队原账户未正确结算：%+v %v", saved, err)
	}
}

func TestTeamGeneratedMediaOwnedAndRetainedByTeam(t *testing.T) {
	s, db := newTeamTextTestService(t)
	s.dataDir = t.TempDir()
	for _, actor := range []string{"worker", model.TeamContentKey("team")} {
		task := &model.Task{ID: newID(), UserID: actor, Type: "canvas_image", InputJSON: teamMediaInput, Status: model.TaskStatusRunning}
		path := filepath.Join(t.TempDir(), "result.png")
		if err := os.WriteFile(path, mediaTestPNG(t), 0600); err != nil {
			t.Fatal(err)
		}
		resource, _, err := s.storeTaskMediaFile(task, 0, path, "image/png", "image", nil)
		if err != nil {
			t.Fatal(err)
		}
		if resource.UserID != model.TeamContentKey("team") {
			t.Fatalf("资源落入个人空间：%+v", resource)
		}
		if err := db.Create(task).Error; err != nil {
			t.Fatal(err)
		}
		checkpoint := &mediaCheckpoint{Mode: "image", StartedAt: time.Now(), Items: []mediaCheckpointItem{{ResourceID: resource.ID, MIMEType: "image/png"}}}
		if err := s.saveMediaCheckpoint(task, checkpoint, "register"); err != nil {
			t.Fatal(err)
		}
		if err := s.registerRecoveredMediaAssets(*task); err != nil {
			t.Fatal(err)
		}
		asset, err := s.repo.AssetForUser(model.TeamContentKey("team"), generationMediaAssetID(task.ID, 0))
		if err != nil || asset.UserID != resource.UserID {
			t.Fatalf("素材未归团队：%+v %v", asset, err)
		}
		if _, err := cloudAgentResource(s.repo, "worker", resource.ID); err != nil {
			t.Fatal(err)
		}
		input := canvasGenerationInput{Mode: "image", ReferenceImages: []providerMedia{{StorageKey: "resource:" + resource.ID}}}
		if err := s.hydrateGenerationMedia(resource.UserID, &input, providerMediaHydrationPolicy{}); err != nil || input.ReferenceImages[0].DataURL == "" {
			t.Fatalf("团队参考图片未受权水合：%v", err)
		}
		if err := s.hydrateGenerationMedia("worker", &input, providerMediaHydrationPolicy{}); err == nil {
			t.Fatal("个人生成入口不应绕过团队内容归属")
		}
		doc, _ := json.Marshal(map[string]any{"nodes": []any{map[string]any{"id": "image-node", "type": "image", "metadata": map[string]any{"taskId": task.ID}}}, "connections": []any{}})
		canvas := &model.CanvasProject{ID: newID(), UserID: resource.UserID, PayloadJSON: string(doc)}
		if err := db.Create(canvas).Error; err != nil {
			t.Fatal(err)
		}
		task.Status = model.TaskStatusSucceeded
		task.ResultJSON = `{"storageKey":"resource:` + resource.ID + `"}`
		policy, err := s.RuntimePolicy()
		if err != nil {
			t.Fatal(err)
		}
		if _, err := completeCloudAgentMediaNode(s.repo, "worker", canvas.ID, "image-node", task, policy); err != nil {
			t.Fatal(err)
		}
		written, err := s.repo.CanvasProjectForUser(resource.UserID, canvas.ID)
		if err != nil {
			t.Fatal(err)
		}
		writtenDoc, _ := creationDocument(written.PayloadJSON)
		meta := creationMaps(writtenDoc["nodes"])[0]["metadata"].(map[string]any)
		if meta["status"] != "success" || meta["assetId"] != asset.ID {
			t.Fatalf("团队产物未写回共享画布：%v", meta)
		}
		if err := db.Model(&model.TeamMembership{}).Where("id = ?", "worker-member").Update("status", "removed").Error; err != nil {
			t.Fatal(err)
		}
		if _, err := cloudAgentResource(s.repo, "worker", resource.ID); err == nil {
			t.Fatal("离队成员仍可读取团队资源")
		}
		if _, err := cloudAgentResource(s.repo, "user", resource.ID); err != nil {
			t.Fatalf("成员离队破坏团队作品：%v", err)
		}
		if err := db.Model(&model.TeamMembership{}).Where("id = ?", "worker-member").Update("status", model.TeamActive).Error; err != nil {
			t.Fatal(err)
		}
	}
}
