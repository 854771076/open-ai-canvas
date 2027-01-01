package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	agenttool "yingce/backend/internal/agent/tool"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func socialTestCall(name, args string) cloudAgentCall {
	call := cloudAgentCall{ID: "social-test"}
	call.Function.Name, call.Function.Arguments = name, args
	return call
}

func TestSocialPermissions(t *testing.T) {
	for _, name := range []string{agenttool.SocialSearch, agenttool.SocialResolve, agenttool.SocialImport} {
		t.Setenv("STARROUTER_API_KEY", "")
		req := CloudAgentRequest{PermissionMode: "auto"}
		if cloudAgentToolAllowed(req, name) {
			t.Fatal("未配置不应暴露工具")
		}
		t.Setenv("STARROUTER_API_KEY", "test")
		if !cloudAgentToolAllowed(req, name) || agenttool.Of(name).ApprovalRequired("auto") || !agenttool.Of(name).ApprovalRequired("request_approval") {
			t.Fatal("TikHub 应遵循会话审批模式")
		}
		req.TeamCanvas = true
		if cloudAgentToolAllowed(req, name) {
			t.Fatal("团队画布不能使用个人导入")
		}
		req.TeamCanvas = false
		req.PermissionMode = "read_only"
		if cloudAgentToolAllowed(req, name) {
			t.Fatal("只读模式不允许收费操作")
		}
	}
}

func TestSocialInvalidRequests(t *testing.T) {
	for _, call := range []cloudAgentCall{
		socialTestCall(agenttool.SocialSearch, `{"platform":"tiktok","keyword":"x","limit":11}`),
		socialTestCall(agenttool.SocialSearch, `{"platform":"douyin","keyword":"x","region":"US"}`),
		socialTestCall(agenttool.SocialImport, `{"url":"https://www.tiktok.com.evil.example/@a/video/123"}`),
		socialTestCall(agenttool.SocialResolve, `{"url":"https://v.douyin.com/abc/?token=secret"}`),
		socialTestCall(agenttool.SocialResolve, `{"url":"https://v.douyin.com/abc/","tikhub_path":"/api/v1/other"}`),
	} {
		if _, err := prepareSocialRequest(call); err == nil {
			t.Fatal("应拒绝", call)
		}
	}
}

type socialTransport func(*http.Request) (*http.Response, error)

func (f socialTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestSocialResponses(t *testing.T) {
	t.Setenv("STARROUTER_BASE_URL", "")
	t.Setenv("STARROUTER_API_KEY", " test ")
	for _, tc := range []struct{ name, args, data string }{
		{agenttool.SocialSearch, `{"platform":"tiktok","keyword":"film","limit":1}`, `{"search_item_list":[{"aweme_info":{"aweme_id":"123","author":{"unique_id":"test"}}}],"aweme_list":[{"aweme_id":"234"}]}`},
		{agenttool.SocialSearch, `{"platform":"douyin","keyword":"电影"}`, `{"business_data":[{"data":{"aweme_info":{"aweme_id":"123"}}}]}`},
		{agenttool.SocialResolve, `{"url":"https://v.douyin.com/abc/"}`, `{"aweme_id":"123","video_data":{"wm_video_url":"https://cdn.example/?secret"}}`},
	} {
		r, err := prepareSocialRequest(socialTestCall(tc.name, tc.args))
		if err != nil {
			t.Fatal(err)
		}
		client := &http.Client{Transport: socialTransport(func(req *http.Request) (*http.Response, error) {
			if req.URL.String() != "https://starrouter.io/tikhub/v1/relay" || req.Header.Get("Authorization") != "Bearer test" {
				t.Fatal("错误出口")
			}
			var body socialRequest
			if json.NewDecoder(req.Body).Decode(&body) != nil || body.Model != "tikhub" || (body.Body != nil) != (r.Platform == "douyin" && r.Limit > 0) {
				t.Fatal("协议错误")
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"code":200,"data":` + tc.data + `}`))}, nil
		})}
		v, err := fetchSocialVideos(client, socialBaseURL(), agentTikHubKey(), r)
		if err != nil || len(v) != 1 || v[0].ID != "123" {
			t.Fatal(err)
		}
		data, _ := json.Marshal(v[0].metadata(r.Platform))
		if strings.Contains(string(data), "secret") {
			t.Fatal("签名地址泄露")
		}
	}
}

func TestSocialTikTokDetail(t *testing.T) {
	short, err := prepareSocialRequest(socialTestCall(agenttool.SocialResolve, `{"url":"https://vm.tiktok.com/abc/"}`))
	if err != nil || short.Path != socialVideoData {
		t.Fatal("短链应保留混合解析")
	}
	r, err := prepareSocialRequest(socialTestCall(agenttool.SocialImport, `{"url":"https://www.tiktok.com/@a/video/123/"}`))
	if err != nil || r.Path != socialTikTokDetail || len(r.Query) != 1 || r.Query["aweme_id"] != "123" {
		t.Fatal("原帖应按作品 ID 查询")
	}
	for _, tc := range []struct {
		id                    string
		allow                 any
		prevent, downloadable bool
	}{
		{"123", true, false, true},
		{"123", true, true, false},
		{"123", false, false, false},
		{"123", nil, false, false},
		{"456", true, false, false},
	} {
		detail := map[string]any{
			"aweme_id":      tc.id,
			"author":        map[string]any{"unique_id": "a", "prevent_download": tc.prevent},
			"video_control": map[string]any{"allow_download": tc.allow},
			"video":         map[string]any{"play_addr": map[string]any{"url_list": []string{"https://cdn.example/video?secret"}}},
		}
		raw, _ := json.Marshal(map[string]any{"code": 200, "data": map[string]any{"aweme_detail": detail}})
		client := &http.Client{Transport: socialTransport(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(raw)))}, nil
		})}
		v, err := fetchSocialVideos(client, "https://example.com", "test", r)
		if tc.id != "123" {
			if err == nil {
				t.Fatal("不应接受其他作品")
			}
			continue
		}
		if err != nil || len(v) != 1 || (len(v[0].Media.Download) > 0) != tc.downloadable {
			t.Fatalf("下载许可判断错误：%+v %v", tc, err)
		}
	}
}

func TestSocialHTTPError(t *testing.T) {
	const id = "00000000-aaaa-bbbb-cccc-123456789012"
	raw := `{"detail":{"code":400,"request_id":"` + id + `","message":"https://cdn.example/?secret"}}`
	msg := socialHTTPError(&http.Response{StatusCode: 400, Body: io.NopCloser(strings.NewReader(raw))}).Error()
	if !strings.Contains(msg, id) || !strings.Contains(msg, "TikHub") || strings.Contains(msg, "secret") || strings.Contains(msg, "IP") {
		t.Fatal("上游 400 诊断错误")
	}
}

func TestSocialStarRouterGateway(t *testing.T) {
	t.Setenv("STARROUTER_BASE_URL", "https://gateway.example.test/router/")
	client := &http.Client{Transport: socialTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.String() != "https://gateway.example.test/router/tikhub/v1/relay" {
			t.Fatal("未保留网关路径前缀")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"code":200,"data":{"aweme_id":"123"}}`))}, nil
	})}
	if _, err := fetchSocialVideos(client, socialBaseURL(), "test", socialRequest{}); err != nil {
		t.Fatal(err)
	}
	t.Setenv("STARROUTER_BASE_URL", "https://gateway.example.test/?token=invalid")
	if _, err := fetchSocialVideos(client, socialBaseURL(), "test", socialRequest{}); err == nil {
		t.Fatal("应拒绝带查询参数的网关地址")
	}
}

func mockSocialPrices(t *testing.T, s *Service) map[string]float64 {
	t.Helper()
	prices := map[string]float64{socialTikTokSearch: .001, socialDouyinSearch: .01, socialVideoData: .001, socialTikTokDetail: .001}
	s.socialPriceClient = &http.Client{Transport: socialTransport(func(req *http.Request) (*http.Response, error) {
		path := req.URL.Query().Get("endpoint")
		if req.URL.Host != "api.tikhub.io" || req.Header.Get("Authorization") != "" || len(req.URL.Query()) != 1 || prices[path] == 0 {
			t.Fatal("匿名核价请求不符合预期")
		}
		raw, _ := json.Marshal(map[string]any{"code": 200, "data": map[string]any{"endpoint_uri": path, "endpoint_cost": prices[path]}})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(raw)))}, nil
	})}
	return prices
}

func setSocialPrice(t *testing.T, s *Service, price int64) {
	t.Helper()
	policy := defaultCreditPolicy()
	policy.TikHub.VideoData = price
	raw, err := json.Marshal(policy)
	if err != nil || s.repo.SaveSystemSetting(&model.SystemSetting{Key: creditPolicySettingKey, ValueJSON: string(raw)}) != nil {
		t.Fatal("积分策略写入失败")
	}
}

func TestSocialExistingPolicyAndGroupRate(t *testing.T) {
	t.Setenv("STARROUTER_API_KEY", "shared")
	s, db, _, _ := creationTestService(t)
	mockSocialPrices(t, s)
	if err := s.repo.SaveSystemSetting(&model.SystemSetting{Key: creditPolicySettingKey, ValueJSON: `{"defaultMultiplierBasisPoints":20000,"signupBonusMicrocredits":123}`}); err != nil {
		t.Fatal(err)
	}
	if err := s.EnsureDefaultUserGroup(); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.UserGroup{}).Where("code = ?", model.DefaultUserGroupCode).Update("points_per_usd", 8_000_001).Error; err != nil {
		t.Fatal(err)
	}
	s.invalidateUserGroups()
	q, err := s.socialQuote("user", socialRequest{Path: socialDouyinSearch})
	if err != nil || q.Amount != 80_001 || q.MicroUSD != 10_000 {
		t.Fatalf("应按分组汇率换算并向上取整，不叠加模型倍率：%+v %v", q, err)
	}
}

func TestSocialBilling(t *testing.T) {
	t.Setenv("STARROUTER_API_KEY", "shared")
	t.Setenv("STARROUTER_BASE_URL", "https://shared.example")
	s, db, _, _ := creationTestService(t)
	prices := mockSocialPrices(t, s)
	for path, want := range map[string]int64{socialTikTokSearch: 7000, socialDouyinSearch: 70000, socialVideoData: 7000, socialTikTokDetail: 7000} {
		q, err := s.socialQuote("user", socialRequest{Path: path})
		if err != nil || q.Amount != want {
			t.Fatalf("%s: %+v %v", path, q, err)
		}
	}
	setSocialPrice(t, s, 0)
	if _, err := s.socialQuote("user", socialRequest{Path: socialVideoData}); err == nil {
		t.Fatal("未定价不能调用")
	}
	setSocialPrice(t, s, 100)
	if _, err := s.socialQuote("user", socialRequest{Path: socialVideoData}); err == nil {
		t.Fatal("超过限价仍然报价")
	}
	prices[socialVideoData] = .0001
	call := socialTestCall(agenttool.SocialResolve, `{"url":"https://v.douyin.com/abc/"}`)
	r, _ := prepareSocialRequest(call)
	q, err := s.socialQuote("user", r)
	if err != nil {
		t.Fatal(err)
	}
	calls, status := 0, 200
	client := &http.Client{Transport: socialTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.URL.Host != "shared.example" || req.Header.Get("Authorization") != "Bearer shared" {
			t.Fatal("未使用共享渠道")
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(`{"code":200,"data":{"aweme_id":"123"}}`))}, nil
	})}
	approval := &cloudAgentApproval{Call: call, TikHubQuote: q}
	state := cloudAgentRuntime{}
	state.Request.Budget.MaxCredits = .0021
	for _, tc := range []struct {
		code            int
		state           model.BillingStatus
		available, held int64
	}{
		{200, model.BillingStatusSettled, 9300, 0},
		{403, model.BillingStatusRefunded, 9300, 0},
		{504, model.BillingStatusUncertain, 8600, 700},
	} {
		status, approval.ID = tc.code, newID()
		state.SocialKeys = append(state.SocialKeys, "tikhub:"+approval.ID)
		if _, err := s.querySocial(client, "user", approval, r); (err == nil) != (status == 200) {
			t.Fatal(status, err)
		}
		var order model.BillingOrder
		if err := db.First(&order, "idempotency_key = ?", "tikhub:"+approval.ID).Error; err != nil || order.Status != tc.state {
			t.Fatal(order.Status, err)
		}
		if _, err := s.querySocial(client, "user", approval, r); err == nil {
			t.Fatal("重复执行")
		}
		account, err := s.repo.CreditAccount("user")
		if err != nil || account.AvailableMicrocredits != tc.available || account.ReservedMicrocredits != tc.held {
			t.Fatal(account, err)
		}
	}
	if err := state.checkSocialBudget(s.repo, "user", q); err != nil {
		t.Fatal("退款不应占用预算", err)
	}
	state.Request.Budget.MaxCredits = .002
	if err := state.checkSocialBudget(s.repo, "user", q); err == nil {
		t.Fatal("结算和待核账均应占用预算")
	}
	approval.ID = newID()
	setSocialPrice(t, s, 200)
	prices[socialVideoData] = .00015
	if _, err := s.querySocial(client, "user", approval, r); err == nil {
		t.Fatal("改价未拦截")
	}
	setSocialPrice(t, s, 20000)
	prices[socialVideoData] = .02
	approval.TikHubQuote, err = s.socialQuote("user", r)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.querySocial(client, "user", approval, r); err == nil || calls != 3 {
		t.Fatal("积分不足或重复审批仍外呼", calls)
	}
}

func approvedSocialState(t *testing.T, s *Service, call cloudAgentCall) *cloudAgentRuntime {
	t.Helper()
	s.legacyCloudAgentRootTask = false
	req := unboundAgentTestRequest("manual-social")
	req.PermissionMode = "request_approval"
	run, err := s.CreateCloudAgentRun("user", req, "")
	if err != nil {
		t.Fatal(err)
	}
	return persistApprovedAgentMCPCall(t, s, run.ID, call)
}

func TestSocialAutoExecution(t *testing.T) {
	t.Setenv("STARROUTER_API_KEY", "test")
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	for _, tc := range []struct {
		budget  float64
		balance int64
	}{{1, 100000}, {.01, 100000}, {1, 10000}} {
		s, db, _, _ := creationTestService(t)
		if err := db.Model(&model.CreditAccount{}).Where("user_id = ?", "user").Update("available_microcredits", tc.balance).Error; err != nil {
			t.Fatal(err)
		}
		s.legacyCloudAgentRootTask = false
		mockSocialPrices(t, s)
		req := unboundAgentTestRequest("auto-social")
		req.PermissionMode, req.Budget.MaxCredits = "auto", tc.budget
		view, err := s.CreateCloudAgentRun("user", req, "")
		if err != nil {
			t.Fatal(err)
		}
		call := socialTestCall(agenttool.SocialSearch, `{"platform":"douyin","keyword":"cosplay"}`)
		run, state := agentInterjectionState(t, s, view.ID)
		state.Calls, state.ActiveTaskID = []cloudAgentCall{call}, ""
		state.Step++
		if err := s.repo.MutateCloudAgent("user", run.ID, run.Revision, func(current *model.CloudAgentExecution, _ *repository.Repository) error {
			current.Status = "running"
			return cloudAgentSave(current, &state)
		}); err != nil {
			t.Fatal(err)
		}
		calls := 0
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls++
			if calls == 1 {
				// 模拟执行器在首个上游响应返回前重放同一调用。
				_, _ = s.executeCloudAgentRuntimeTool(context.Background(), "user", run.ID, call)
			}
			io.WriteString(w, `{"code":200,"data":{"business_data":[{"data":{"aweme_info":{"aweme_id":"123"}}}]}}`)
		}))
		t.Setenv("STARROUTER_BASE_URL", server.URL)
		_, err = s.executeCloudAgentRuntimeTool(context.Background(), "user", run.ID, call)
		server.Close()
		current, fresh := agentInterjectionState(t, s, run.ID)
		if current.Status == "waiting_approval" || fresh.Approval != nil {
			t.Fatal("全权执行不应等待审批")
		}
		if tc.budget < .07 {
			if calls != 0 || len(fresh.SocialKeys) != 0 || !strings.Contains(current.FailureMessage, "预算") {
				t.Fatalf("预算不足时应在外呼前停止：%d %v", calls, err)
			}
			continue
		}
		if tc.balance < 70000 {
			content, ok := cloudAgentToolMessage(&fresh, call.ID)
			if calls != 0 || !ok || !strings.Contains(content, "积分不足") {
				t.Fatalf("余额不足时应在外呼前停止：%d %v", calls, err)
			}
			continue
		}
		if err != nil || calls != 1 || len(fresh.SocialKeys) != 1 {
			t.Fatalf("自动查询应仅执行一次：%d %v", calls, err)
		}
		if _, err := s.executeCloudAgentRuntimeTool(context.Background(), "user", run.ID, call); err != nil {
			t.Fatal(err)
		}
		spent, err := s.CloudAgentRun("user", run.ID)
		if err != nil || spent.SpentCredits != .07 {
			t.Fatalf("查询应只结算一次：%v", err)
		}
	}
}

func TestSocialApprovalRecovery(t *testing.T) {
	t.Setenv("STARROUTER_API_KEY", "test")
	s, _, _, _ := creationTestService(t)
	mockSocialPrices(t, s)
	call := socialTestCall(agenttool.SocialSearch, `{"platform":"tiktok","keyword":"film"}`)
	state := approvedSocialState(t, s, call)
	if state.Approval.Preview.Kind != "social" || !strings.Contains(state.Approval.Preview.Description, "0.007 积分") || state.Approval.TikHubQuote == nil {
		t.Fatal("缺少社媒审批")
	}
	run, current := agentInterjectionState(t, s, state.RuntimeRunID)
	current.Approval.TikHubStarted = true
	if err := s.advanceCloudAgentTool(run, &current); err != nil {
		t.Fatal(err)
	}
	if current.Approval != nil {
		t.Fatal("不能重放已发出的请求")
	}
}

func TestSocialInterjectionAndBudget(t *testing.T) {
	t.Setenv("STARROUTER_API_KEY", "test")
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	s, _, _, _ := creationTestService(t)
	mockSocialPrices(t, s)
	call := socialTestCall(agenttool.SocialResolve, `{"url":"https://v.douyin.com/abc/"}`)
	state := approvedSocialState(t, s, call)
	run, current := agentInterjectionState(t, s, state.RuntimeRunID)
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if _, err := s.InterjectCloudAgent("user", run.ID, "msg-social", "只要标题"); err != nil {
			t.Error(err)
		}
		io.WriteString(w, `{"code":200,"data":{"aweme_id":"123","desc":"social-result"}}`)
	}))
	defer server.Close()
	t.Setenv("STARROUTER_BASE_URL", server.URL)
	if err := s.advanceCloudAgentTool(run, &current); err != nil {
		t.Fatal(err)
	}
	_, fresh := agentInterjectionState(t, s, run.ID)
	messages := fresh.Canonical.Messages
	if calls != 1 || fresh.Approval != nil || len(fresh.PendingInterjections) != 1 || len(messages) == 0 ||
		messages[len(messages)-1]["tool_call_id"] != call.ID || !strings.Contains(stringValue(messages[len(messages)-1]["content"]), "social-result") {
		t.Fatalf("插话后回执异常：外呼 %d，插话 %d，审批残留 %t", calls, len(fresh.PendingInterjections), fresh.Approval != nil)
	}
	view, err := s.CloudAgentRun("user", run.ID)
	if err != nil || view.SpentCredits != .007 {
		t.Fatal("本轮消费未计入查询", err)
	}
	fresh.Request.Budget.MaxCredits = .01
	if err := fresh.checkSocialBudget(s.repo, "user", state.Approval.TikHubQuote); err == nil {
		t.Fatal("累计预算不足仍允许查询")
	}
}

func TestSocialVideoImport(t *testing.T) {
	s, _ := cloudAgentVideoFixture(t)
	video := socialVideo{ID: "123"}
	if err := json.Unmarshal([]byte(`{"video_data":{"wm_video_url":{"url_list":["https://cdn.example/video?secret"]}}}`), &video); err != nil {
		t.Fatal(err)
	}
	downloads := 0
	download := func(link string, limit int64) (remoteResourcePayload, error) {
		downloads++
		if link != "https://cdn.example/video?secret" || limit <= 0 {
			t.Fatal("未使用解析地址或大小限制")
		}
		data, err := os.ReadFile(filepath.Join(s.dataDir, "resources", "observation.mp4"))
		return remoteResourcePayload{data: data}, err
	}
	id, err := s.importSocialVideo("user", "tiktok", video, download)
	if err != nil || id == "" {
		t.Fatalf("导入失败：%v", err)
	}
	again, err := s.importSocialVideo("user", "tiktok", video, download)
	if err != nil || id != again || downloads != 1 {
		t.Fatal("重复导入未复用")
	}
	key := "social:tiktok:123"
	if other, err := s.resourceForUploadKey("other", &key); err != nil || other != nil {
		t.Fatal("跨用户资源泄露")
	}
	video.Author.PreventDownload = true
	if _, err := s.importSocialVideo("user", "tiktok", video, download); err == nil || downloads != 1 {
		t.Fatal("禁止下载时不能继续")
	}
	video.Author.PreventDownload = false
	video.ID = "456"
	if _, err := s.importSocialVideo("user", "tiktok", video, func(string, int64) (remoteResourcePayload, error) {
		return remoteResourcePayload{data: []byte("not video")}, nil
	}); err == nil {
		t.Fatal("不能导入伪装视频")
	}
}

func TestSocialDownloadFallback(t *testing.T) {
	s, _ := cloudAgentVideoFixture(t)
	var v socialVideo
	if err := json.Unmarshal([]byte(`{"aweme_id":"789","video_data":{"wm_video_url":{"url_list":["https://cdn.example/a?secret","https://cdn.example/a?secret","https://cdn.example/b"]},"wm_video_url_HQ":"https://cdn.example/c"}}`), &v); err != nil {
		t.Fatal(err)
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		t.Fatal(err)
	}
	var paths []string
	id, err := s.importSocialVideo("user", "douyin", v, func(link string, limit int64) (remoteResourcePayload, error) {
		if limit != megabytes(policy.Resource.ResourceUploadMB) {
			t.Fatal("未使用后台普通资源限制")
		}
		paths = append(paths, link)
		switch len(paths) {
		case 1:
			return remoteResourcePayload{}, NewAppError(502, "403 secret")
		case 2:
			return remoteResourcePayload{data: []byte("html")}, nil
		default:
			data, err := os.ReadFile(filepath.Join(s.dataDir, "resources", "observation.mp4"))
			return remoteResourcePayload{data: data}, err
		}
	})
	if err != nil || id == "" || strings.Join(paths, ",") != "https://cdn.example/a?secret,https://cdn.example/b,https://cdn.example/c" {
		t.Fatalf("同一作品备用地址导入失败: %v", err)
	}
}

func TestSocialDownloadErrors(t *testing.T) {
	s, _ := cloudAgentVideoFixture(t)
	v := socialVideo{ID: "789"}
	v.Media.Download = socialAddress{"https://cdn.example/a?secret", "https://cdn.example/b", "https://cdn.example/c", "https://cdn.example/d"}
	calls := 0
	var expected string
	_, err := s.importSocialVideo("user", "douyin", v, func(_ string, limit int64) (remoteResourcePayload, error) {
		calls++
		expected = "视频文件必须小于 " + formatStorageLimit(limit)
		return remoteResourcePayload{}, WrapAppError(400, "secret", &http.MaxBytesError{Limit: limit})
	})
	if calls != 1 || err == nil || err.Error() != expected {
		t.Fatalf("超限未停止：%v", err)
	}
	calls = 0
	_, err = s.importSocialVideo("user", "douyin", v, func(link string, _ int64) (remoteResourcePayload, error) {
		calls++
		return remoteResourcePayload{}, WrapAppError(504, link, context.DeadlineExceeded)
	})
	if calls != 3 || err == nil || err.Error() != "视频下载超时" {
		t.Fatalf("未限制尝试次数或脱敏：%v", err)
	}
}

func TestSocialVideoCanvas(t *testing.T) {
	video := socialVideo{ID: "123"}
	video.Media.Download = socialAddress{"https://cdn.example/clip?secret"}
	checkSocialVideoCanvas(t, video, false)
}

func TestSocialLiveImportCanvas(t *testing.T) {
	if os.Getenv("TIKHUB_LIVE_IMPORT") != "1" || agentTikHubKey() == "" {
		t.Skip("仅显式开启时付费查询一条已授权的 TikTok 原帖并下载到临时测试库")
	}
	args, _ := json.Marshal(map[string]string{"url": os.Getenv("TIKHUB_TEST_POST")})
	r, err := prepareSocialRequest(socialTestCall(agenttool.SocialImport, string(args)))
	if err != nil || r.Path != socialTikTokDetail {
		t.Fatal("需要 TikTok 原帖")
	}
	v, err := fetchSocialVideos(OutboundHTTPClient(40*time.Second), socialBaseURL(), agentTikHubKey(), r)
	if err != nil || len(v) != 1 {
		t.Fatalf("查询失败：%v", err)
	}
	t.Logf("返回作品 %s，允许下载且有视频地址：%t", v[0].ID, len(v[0].Media.Download) > 0)
	checkSocialVideoCanvas(t, v[0], true)
}

func checkSocialVideoCanvas(t *testing.T, video socialVideo, live bool) {
	t.Helper()
	s, db := cloudAgentVideoFixture(t)
	download := downloadRemoteResource
	if !live {
		download = func(string, int64) (remoteResourcePayload, error) {
			data, err := os.ReadFile(filepath.Join(s.dataDir, "resources", "observation.mp4"))
			return remoteResourcePayload{data: data}, err
		}
	}
	id, err := s.importSocialVideo("user", "tiktok", video, download)
	if err != nil {
		t.Fatal(err)
	}
	read := func() map[string]any {
		t.Helper()
		canvas, err := cloudAgentCanvas(s.repo, "user", "agent-canvas")
		if err != nil {
			t.Fatal(err)
		}
		doc, err := creationDocument(canvas.PayloadJSON)
		if err != nil {
			t.Fatal(err)
		}
		return doc
	}
	before := cloudAgentCanvasHash(read())
	makeCall := func(hash, node, resource, kind string) cloudAgentCall {
		return cloudAgentStoryboardCall(t, agenttool.CanvasApplyOps, "attach", map[string]any{
			"snapshotHash": hash, "ops": []any{map[string]any{"type": "add_node", "id": node, "nodeType": kind, "resourceId": resource}},
		})
	}
	for _, invalid := range []cloudAgentCall{
		makeCall("stale", "new", id, "video"),
		makeCall(before, "new", "video-source", "video"),
		makeCall(before, "new", id, "image"),
		makeCall(before, "new", "https://cdn.example/video", "video"),
	} {
		if _, err := cloudAgentPreviewCanvas(s.repo, "user", "agent-canvas", invalid); err == nil {
			t.Fatal("无效的资源绑定通过了预览")
		}
	}
	call := makeCall(before, "reference", id, "video")
	preview, err := cloudAgentPreviewCanvas(s.repo, "user", "agent-canvas", call)
	if err != nil || len(preview.Items) != 1 || !strings.Contains(preview.Items[0].Summary, "TikHub") || cloudAgentCanvasHash(read()) != before {
		t.Fatalf("预览错误或提前写入：%+v %v", preview, err)
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		t.Fatal(err)
	}
	for _, change := range []map[string]any{{"user_id": "other"}, {"user_id": "user", "status": "pending"}} {
		if err := db.Model(&model.Resource{}).Where("id = ?", id).Updates(change).Error; err != nil {
			t.Fatal(err)
		}
		if _, err := applyCloudAgentCanvas(s.repo, "user", "agent-canvas", call, policy); err == nil {
			t.Fatal("审批后未重新检查归属和状态")
		}
	}
	if err := db.Model(&model.Resource{}).Where("id = ?", id).Update("status", "ready").Error; err != nil {
		t.Fatal(err)
	}
	run, err := s.CreateCloudAgentRun("user", agentTestRequest(), "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = applyCloudAgentCanvas(s.repo, "user", "agent-canvas", call, policy, cloudAgentMutationRecorderForRun(run.ID)); err != nil {
		t.Fatal(err)
	}
	doc := read()
	after := cloudAgentCanvasHash(doc)
	node := cloudAgentNodeByID(creationMaps(doc["nodes"]), "reference")
	meta, _ := node["metadata"].(map[string]any)
	if meta["content"] != resourceFileURL(id) || meta["storageKey"] != "resource:"+id || meta["status"] != "success" {
		t.Fatal("未绑定已入库的视频")
	}
	if _, err := cloudAgentPreviewCanvas(s.repo, "user", "agent-canvas", makeCall(after, "again", id, "video")); err == nil {
		t.Fatal("重复添加视频")
	}
	state := cloudAgentRuntime{Request: agentTestRequest()}
	state.Request.VisionEnabled = true
	inspect := cloudAgentVideoCall(t, map[string]any{"nodeId": "reference", "purpose": "观察镜头"})
	frames, err := s.prepareCloudAgentVideoInspection(context.Background(), "user", "agent-canvas", &state, inspect)
	if err != nil || len(frames.(cloudAgentImageInspectionBatch).Inspections) == 0 {
		t.Fatalf("视频节点无法抽帧：%v", err)
	}
	if _, err := s.UndoCloudAgentCanvas("user", run.ID, call.ID, after, "撤销添加"); err != nil || cloudAgentCanvasHash(read()) != before {
		t.Fatalf("未恢复原画布：%v", err)
	}
	if _, err := s.repo.ResourceForUser("user", id); err != nil {
		t.Fatal("撤销不应删除资源")
	}
}

func TestSocialLive(t *testing.T) {
	if os.Getenv("TIKHUB_LIVE_TEST") != "1" || agentTikHubKey() == "" {
		t.Skip("仅显式开启时执行三次计费查询")
	}
	link := os.Getenv("TIKHUB_TEST_POST")
	for _, platform := range []string{"tiktok", "douyin", "detail"} {
		t.Run(platform, func(t *testing.T) {
			call := socialTestCall(agenttool.SocialSearch, `{"platform":"`+platform+`","keyword":"cinematography","limit":3,"sort":"likes","days":7}`)
			if platform == "detail" {
				if link == "" {
					t.Skip("无可用原帖")
				}
				call = socialTestCall(agenttool.SocialResolve, `{"url":"`+link+`"}`)
			}
			r, err := prepareSocialRequest(call)
			if err != nil {
				t.Fatal(err)
			}
			v, err := fetchSocialVideos(OutboundHTTPClient(40*time.Second), socialBaseURL(), agentTikHubKey(), r)
			if err != nil || len(v) == 0 {
				t.Fatalf("无查询结果：%v", err)
			}
			if platform == "tiktok" {
				link = v[0].metadata(r.Platform)["url"].(string)
			}
			t.Logf("返回 %d 条，首条含下载地址：%t", len(v), len(v[0].Media.Download) > 0)
		})
	}
}
