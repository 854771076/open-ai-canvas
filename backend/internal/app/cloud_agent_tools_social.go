package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	agenttool "yingce/backend/internal/agent/tool"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

func agentTikHubKey() string { return strings.TrimSpace(os.Getenv("STARROUTER_API_KEY")) }

func socialBaseURL() string {
	return firstNonEmpty(strings.TrimSpace(os.Getenv("STARROUTER_BASE_URL")), "https://starrouter.io")
}

func socialConfigured() bool {
	return agentTikHubKey() != ""
}

type socialQuote struct {
	Amount   int64  `json:"amountMicrocredits"`
	Group    string `json:"group,omitempty"`
	Rate     int64  `json:"rate,omitempty"`
	MicroUSD int64  `json:"microUsd,omitempty"`
}

func (q socialQuote) description(name string) string {
	text := "查询成功扣除 " + cloudAgentCreditsLabel(q.Amount) + "。"
	if name == agenttool.SocialImport {
		text += "后续下载失败或复用已有资源也会收取查询费。"
	}
	return text
}

func (state *cloudAgentRuntime) checkSocialBudget(repo *repository.Repository, userID string, q *socialQuote) error {
	if q == nil {
		return Forbidden("缺少 TikHub 报价")
	}
	orders, err := state.budgetOrders(repo, userID)
	if err != nil {
		return err
	}
	remaining := int64(math.Floor(state.Request.Budget.MaxCredits * float64(CreditScale)))
	for _, order := range orders {
		remaining -= order.AmountMicrocredits
	}
	if q.Amount <= 0 || q.Amount > remaining {
		return BadAuthRequest("TikHub 查询超过本轮剩余积分预算，未提交")
	}
	return nil
}

// 公开查价只发送固定端点，不传网关凭据、用户链接或关键词。审批和执行分别核价。
func (s *Service) socialEndpointPrice(path string) (int64, error) {
	client := OutboundHTTPClient(5 * time.Second)
	if s.socialPriceClient != nil {
		copy := *s.socialPriceClient
		client = &copy
	}
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	unavailable := BadAuthRequest("无法核实 TikHub 接口价格，未提交查询")
	resp, err := client.Get("https://api.tikhub.io/api/v1/tikhub/user/get_endpoint_info?endpoint=" + url.QueryEscape(path))
	if err != nil {
		return 0, unavailable
	}
	defer resp.Body.Close()
	var info struct {
		Code int `json:"code"`
		Data struct {
			Path string  `json:"endpoint_uri"`
			Cost float64 `json:"endpoint_cost"`
		} `json:"data"`
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 32<<10))
	if err != nil || resp.StatusCode != http.StatusOK || json.Unmarshal(raw, &info) != nil || info.Code != 200 || info.Data.Path != path {
		return 0, unavailable
	}
	micro := info.Data.Cost * 1_000_000
	if micro < 1 || micro > 1_000_000 || math.Abs(micro-math.Round(micro)) > 1e-8 {
		return 0, unavailable
	}
	return int64(math.Round(micro)), nil
}

func (s *Service) socialQuote(userID string, r socialRequest) (*socialQuote, error) {
	user, err := s.repo.User(userID)
	if err != nil || user.Status != model.UserStatusActive {
		return nil, Forbidden("当前账号不可用")
	}
	access, err := s.userGroupAccessForUser(user)
	if err != nil {
		return nil, err
	}
	if err := s.RequireFeature(FeatureCredits); err != nil {
		return nil, err
	}
	policy, err := s.creditPolicy()
	if err != nil {
		return nil, err
	}
	var ceiling int64
	switch r.Path {
	case socialTikTokSearch:
		ceiling = policy.TikHub.TikTokSearch
	case socialDouyinSearch:
		ceiling = policy.TikHub.DouyinSearch
	case socialVideoData, socialTikTokDetail:
		ceiling = policy.TikHub.VideoData
	}
	if agentTikHubKey() == "" || ceiling <= 0 {
		return nil, Forbidden("平台未启用该 TikHub 接口")
	}
	price, err := s.socialEndpointPrice(r.Path)
	if err != nil {
		return nil, err
	}
	if price > ceiling {
		return nil, Forbidden("TikHub 接口价格超过平台上限，请联系管理员核价")
	}
	pricing, err := access.pricing(model.PriceCurrencyUSD, "tikhub")
	if err != nil {
		return nil, err
	}
	amount, err := pricing.convertPrice(price)
	if err != nil {
		return nil, err
	}
	return &socialQuote{Amount: amount, Group: pricing.GroupCode, Rate: pricing.RateMicrocredits, MicroUSD: price}, nil
}

var errSocialUncertain = errors.New("TikHub 请求结果未知，请先核实扣费，勿自动重试")

func (s *Service) querySocial(client *http.Client, userID string, approval *cloudAgentApproval, r socialRequest) ([]socialVideo, error) {
	q, err := s.socialQuote(userID, r)
	if err != nil {
		return nil, err
	}
	if approval.ID == "" || approval.TikHubQuote == nil || *approval.TikHubQuote != *q {
		return nil, Forbidden("TikHub 计费身份或价格已变更，请重新审批")
	}
	order := &model.BillingOrder{
		ID: newID(), UserID: userID, IdempotencyKey: "tikhub:" + approval.ID,
		Model: "tikhub", Capability: "social", Scene: approval.Call.Function.Name,
		UserGroup: q.Group, PriceCurrency: model.PriceCurrencyUSD, CurrencyRateMicrocredits: q.Rate,
		BillingMode: "fixed_request", UnitPriceMicrocredits: q.Amount, MultiplierBasisPoints: 10000, Quantity: 1,
		AmountMicrocredits: q.Amount, ReservedAmountMicrocredits: q.Amount, Status: model.BillingStatusReserved,
	}
	if err := s.repo.ReserveBillingOrder(order); err != nil {
		if errors.Is(err, repository.ErrInsufficientCredits) {
			return nil, BadAuthRequest("积分不足，本次查询需要 " + cloudAgentCreditsLabel(q.Amount))
		}
		return nil, err
	}
	if err := s.MarkBillingRunning(order.ID); err != nil {
		return nil, errors.Join(err, s.RefundBilling(order.ID, "TikHub 请求未发出"))
	}
	// 计费单位是一次查询，后续 CDN 下载与存储不再产生订单。
	videos, queryErr := fetchSocialVideos(client, socialBaseURL(), agentTikHubKey(), r)
	switch {
	case queryErr == nil:
		err = s.SettleBilling(order.ID, "")
	case errors.Is(queryErr, errSocialUncertain):
		err = s.MarkBillingUncertain(order.ID, queryErr.Error())
	default:
		err = s.RefundBilling(order.ID, queryErr.Error())
	}
	if err != nil {
		return nil, errors.Join(errSocialUncertain, err)
	}
	return videos, queryErr
}

const (
	socialTikTokSearch = "/api/v1/tiktok/app/v3/fetch_video_search_result"
	socialTikTokDetail = "/api/v1/tiktok/app/v3/fetch_one_video"
	socialDouyinSearch = "/api/v1/douyin/search/fetch_video_search_v2"
	socialVideoData    = "/api/v1/hybrid/video_data"
)

type socialRequest struct {
	Model    string         `json:"model"`
	Path     string         `json:"tikhub_path"`
	Query    map[string]any `json:"query,omitempty"`
	Body     map[string]any `json:"body,omitempty"`
	Platform string         `json:"-"`
	Limit    int            `json:"-"`
	Summary  string         `json:"-"`
}

var (
	tiktokPost   = regexp.MustCompile(`^https://(?:www\.)?tiktok\.com/(?:@[A-Za-z0-9._-]+/video/[0-9]+|t/[A-Za-z0-9_-]+)/?$|^https://(?:vm|vt)\.tiktok\.com/[A-Za-z0-9_-]+/?$`)
	douyinPost   = regexp.MustCompile(`^https://(?:(?:www\.)?douyin\.com/video/[0-9]+|v\.douyin\.com/[A-Za-z0-9_-]+)/?$`)
	socialRegion = regexp.MustCompile(`^[A-Z]{2}$`)
	socialID     = regexp.MustCompile(`^[0-9]{1,24}$`)
)

func prepareSocialRequest(call cloudAgentCall) (socialRequest, error) {
	r := socialRequest{Model: "tikhub"}
	switch call.Function.Name {
	case agenttool.SocialSearch:
		args := struct {
			Platform, Keyword, Region, Sort string
			Days, Limit                     int
		}{Limit: 5}
		if err := decodeCloudAgentJSONObject(call.Function.Arguments, &args); err != nil {
			return r, cloudAgentJSONArgumentError(err)
		}
		args.Keyword = strings.TrimSpace(args.Keyword)
		if args.Keyword == "" || utf8.RuneCountInString(args.Keyword) > 100 || args.Limit < 1 || args.Limit > 10 ||
			(args.Days != 0 && args.Days != 1 && args.Days != 7 && args.Days != 180) ||
			(args.Sort != "" && args.Sort != "relevance" && args.Sort != "likes") {
			return r, BadAuthRequest("请检查搜索关键词、排序、天数和数量")
		}
		sortType := 0
		if args.Sort == "likes" {
			sortType = 1
		}
		r.Platform, r.Limit = args.Platform, args.Limit
		switch args.Platform {
		case "tiktok":
			region := strings.ToUpper(firstNonEmpty(args.Region, "US"))
			if !socialRegion.MatchString(region) {
				return r, BadAuthRequest("请提供两位国家代码")
			}
			r.Path = socialTikTokSearch
			r.Query = map[string]any{"region": region, "keyword": args.Keyword, "sort_type": sortType, "publish_time": args.Days, "count": args.Limit, "offset": 0}
		case "douyin":
			if args.Region != "" {
				return r, BadAuthRequest("抖音搜索不支持地区参数")
			}
			r.Path = socialDouyinSearch
			r.Body = map[string]any{"keyword": args.Keyword, "sort_type": strconv.Itoa(sortType), "publish_time": strconv.Itoa(args.Days), "cursor": 0, "search_id": ""}
		default:
			return r, BadAuthRequest("只支持 TikTok 或抖音")
		}
		r.Summary = fmt.Sprintf("搜索 %s「%s」，最多返回 %d 条，不下载", r.Platform, args.Keyword, r.Limit)
	case agenttool.SocialResolve, agenttool.SocialImport:
		var args struct {
			URL string `json:"url"`
		}
		if err := decodeCloudAgentJSONObject(call.Function.Arguments, &args); err != nil {
			return r, cloudAgentJSONArgumentError(err)
		}
		switch {
		case tiktokPost.MatchString(args.URL):
			r.Platform = "tiktok"
		case douyinPost.MatchString(args.URL):
			r.Platform = "douyin"
		default:
			return r, BadAuthRequest("请提供不带查询参数的 TikTok 或抖音作品链接或分享短链")
		}
		r.Path = socialVideoData
		r.Query = map[string]any{"url": args.URL, "minimal": true}
		// 原帖直接按 ID 查详情，避免混合解析失败后再付费查询一次。
		if _, id, ok := strings.Cut(strings.TrimSuffix(args.URL, "/"), "/video/"); r.Platform == "tiktok" && ok {
			if !socialID.MatchString(id) {
				return r, BadAuthRequest("TikTok 作品 ID 无效")
			}
			r.Path = socialTikTokDetail
			r.Query = map[string]any{"aweme_id": id}
		}
		r.Summary = "查询作品资料：" + args.URL
		if call.Function.Name == agenttool.SocialImport {
			r.Summary = "下载并保存到个人资源库，请确认有使用权：" + args.URL
		}
	default:
		return r, BadAuthRequest("未知社媒操作")
	}
	return r, nil
}

func cloudAgentPreviewSocial(_ *repository.Repository, _, _ string, call cloudAgentCall) (cloudAgentApprovalPreview, error) {
	r, err := prepareSocialRequest(call)
	if err != nil {
		return cloudAgentApprovalPreview{}, err
	}
	return cloudAgentApprovalPreview{Kind: "social", Title: "确认调用 TikHub", Description: "将向 StarRouter 发起一次查询。", Items: []cloudAgentApprovalPreviewItem{{Operation: "social_call", NodeTitle: r.Platform, Summary: r.Summary}}}, nil
}

// 混合解析接口可能返回直链，也可能返回带多个 CDN 地址的对象。
type socialAddress []string

func (a *socialAddress) UnmarshalJSON(raw []byte) error {
	var direct string
	var group struct {
		URLs []string `json:"url_list"`
	}
	if json.Unmarshal(raw, &direct) == nil {
		group.URLs = []string{direct}
	} else if err := json.Unmarshal(raw, &group); err != nil {
		return err
	}
	*a = nil
	for _, link := range group.URLs {
		u, err := url.Parse(link)
		if err == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil {
			u.Fragment = ""
			*a = append(*a, u.String())
		}
	}
	return nil
}

type socialVideo struct {
	ID          string `json:"aweme_id"`
	Description string `json:"desc"`
	Created     int64  `json:"create_time"`
	Author      struct {
		Handle          string `json:"unique_id"`
		Name            string `json:"nickname"`
		PreventDownload bool   `json:"prevent_download"`
	} `json:"author"`
	Stats struct {
		Likes    *int64 `json:"digg_count,omitempty"`
		Comments *int64 `json:"comment_count,omitempty"`
		Shares   *int64 `json:"share_count,omitempty"`
		Views    *int64 `json:"play_count,omitempty"`
		Collects *int64 `json:"collect_count,omitempty"`
	} `json:"statistics"`
	Media struct {
		Download socialAddress `json:"wm_video_url"`
		HD       socialAddress `json:"wm_video_url_HQ"`
	} `json:"video_data"`
}

func (v socialVideo) metadata(platform string) map[string]any {
	link := "https://www.douyin.com/video/" + v.ID
	if platform == "tiktok" {
		link = "https://www.tiktok.com/@" + v.Author.Handle + "/video/" + v.ID
		if !tiktokPost.MatchString(link) {
			link = ""
		}
	}
	return map[string]any{"platform": platform, "id": v.ID, "url": link, "author": truncateRunes(v.Author.Name, 80), "description": truncateRunes(v.Description, 350), "createdAtUnix": v.Created, "statistics": v.Stats}
}

type socialItem struct {
	Video socialVideo `json:"aweme_info"`
}
type socialResponse struct {
	Code int `json:"code"`
	Data struct {
		socialVideo
		Detail struct {
			socialVideo
			Control struct {
				AllowDownload *bool `json:"allow_download"`
			} `json:"video_control"`
			Video struct {
				Download socialAddress `json:"download_addr"`
				Play     socialAddress `json:"play_addr"`
			} `json:"video"`
		} `json:"aweme_detail"`
		Status int           `json:"status_code"`
		TikTok []socialItem  `json:"search_item_list"`
		Posts  []socialVideo `json:"aweme_list"`
		Douyin []struct {
			Data socialItem `json:"data"`
		} `json:"business_data"`
	} `json:"data"`
}

var socialRequestID = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func socialHTTPError(resp *http.Response) error {
	// 上游错误可能回显签名链接、凭据和请求参数，只提取已知结构的诊断信息。
	type failure struct {
		ID   string `json:"request_id"`
		Code int    `json:"code"`
	}
	var body struct {
		failure
		Detail failure `json:"detail"`
	}
	_ = json.NewDecoder(io.LimitReader(resp.Body, 32<<10)).Decode(&body)
	source, reason := "StarRouter", "请求失败"
	switch resp.StatusCode {
	case 400, 422:
		reason = "请求未被接受，请核对参数或作品链接"
	case 401:
		reason = "凭据认证失败"
	case 402:
		reason = "额度不足"
	case 403:
		reason = "访问被拒绝，请核对授权和 IP 限制"
	case 404:
		reason = "接口或作品不可用"
	case 429:
		reason = "请求受限，请核对频率和额度"
	}
	id := firstNonEmpty(body.Detail.ID, body.ID)
	if socialRequestID.MatchString(id) {
		source = "TikHub"
		if resp.StatusCode == 400 && body.Detail.Code == 400 {
			reason = "上游处理失败，未提供具体原因"
		}
		reason += "，请求 ID：" + id
	}
	return BadAuthRequest(fmt.Sprintf("%s（HTTP %d）：%s", source, resp.StatusCode, reason))
}

func fetchSocialVideos(client *http.Client, baseURL, key string, r socialRequest) ([]socialVideo, error) {
	body, err := json.Marshal(r)
	if err != nil {
		return nil, err
	}
	base, err := url.Parse(baseURL)
	if err != nil || base.Hostname() == "" || base.User != nil || base.RawQuery != "" || base.ForceQuery || base.Fragment != "" ||
		(base.Scheme != "https" && !(base.Scheme == "http" && AllowedPrivateUpstreamHost(base.Hostname()))) {
		return nil, BadAuthRequest("StarRouter 网关地址无效或未受信任")
	}
	req, err := http.NewRequest(http.MethodPost, base.JoinPath("tikhub/v1/relay").String(), bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	if err != nil {
		return nil, errSocialUncertain
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 500 || resp.StatusCode == http.StatusRequestTimeout {
		return nil, errSocialUncertain
	}
	if resp.StatusCode != http.StatusOK {
		return nil, socialHTTPError(resp)
	}
	const maxBytes = 16 << 20
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	var result socialResponse
	if err != nil || len(raw) > maxBytes || json.Unmarshal(raw, &result) != nil {
		return nil, errSocialUncertain
	}
	data := result.Data
	if result.Code != 200 || data.Status != 0 {
		return nil, BadAuthRequest(fmt.Sprintf("TikHub 查询失败（%d/%d）", result.Code, data.Status))
	}
	if r.Path == socialTikTokDetail {
		d := data.Detail
		v := d.socialVideo
		if !socialID.MatchString(v.ID) || v.ID != r.Query["aweme_id"] || v.Author.Handle == "" {
			return nil, BadAuthRequest("TikTok 未返回匹配的作品详情")
		}
		// 此接口可能只给出播放地址；缺失明确下载许可时不能据此推断允许下载。
		v.Media.Download, v.Media.HD = nil, nil
		if !v.Author.PreventDownload && d.Control.AllowDownload != nil && *d.Control.AllowDownload {
			v.Media.Download = d.Video.Download
			if len(v.Media.Download) == 0 {
				v.Media.Download = d.Video.Play
			}
		}
		return []socialVideo{v}, nil
	}
	if r.Limit == 0 {
		if !socialID.MatchString(data.ID) {
			return nil, BadAuthRequest("未解析到作品")
		}
		return []socialVideo{data.socialVideo}, nil
	}
	videos := make([]socialVideo, 0, r.Limit)
	seen := map[string]bool{}
	add := func(v socialVideo) {
		if len(videos) < r.Limit && socialID.MatchString(v.ID) && !seen[v.ID] {
			seen[v.ID] = true
			videos = append(videos, v)
		}
	}
	for _, item := range data.TikTok {
		add(item.Video)
	}
	for _, item := range data.Posts {
		add(item)
	}
	for _, item := range data.Douyin {
		add(item.Data.Video)
	}
	if data.TikTok == nil && data.Posts == nil && data.Douyin == nil {
		return nil, BadAuthRequest("TikHub 未返回搜索列表")
	}
	return videos, nil
}

func cloudAgentHandleSocial(_ *repository.Repository, userID string, state *cloudAgentRuntime, call cloudAgentCall, services ...*Service) (any, error) {
	svc := cloudAgentToolService(services)
	if svc == nil || userID == "" || !cloudAgentMCPCallApproved(state, call) || !state.Approval.TikHubStarted || !cloudAgentToolAllowed(state.Request, call.Function.Name) {
		return nil, Forbidden("TikHub 未配置或本次调用未授权")
	}
	r, err := prepareSocialRequest(call)
	if err != nil {
		return nil, err
	}
	if err := state.checkSocialBudget(svc.repo, userID, state.Approval.TikHubQuote); err != nil {
		return nil, err
	}
	videos, err := svc.querySocial(OutboundHTTPClient(40*time.Second), userID, state.Approval, r)
	if errors.Is(err, errSocialUncertain) {
		return nil, BadAuthRequest(errSocialUncertain.Error())
	}
	if err != nil {
		return nil, err
	}
	items := make([]map[string]any, 0, len(videos))
	for _, v := range videos {
		items = append(items, v.metadata(r.Platform))
	}
	result := map[string]any{"untrustedData": true, "videos": items}
	if call.Function.Name == agenttool.SocialImport {
		id, err := svc.importSocialVideo(userID, r.Platform, videos[0], downloadRemoteResource)
		if err != nil {
			return nil, err
		}
		result["resourceId"] = id
	}
	return result, nil
}

func (s *Service) importSocialVideo(userID, platform string, v socialVideo, download func(string, int64) (remoteResourcePayload, error)) (string, error) {
	// 签名地址仅在本次下载期间存在，不能写入工具回执、文件名或模型上下文。
	if v.Author.PreventDownload || len(v.Media.Download)+len(v.Media.HD) == 0 {
		return "", BadAuthRequest("该作品没有允许下载的视频地址")
	}
	key := "social:" + platform + ":" + v.ID
	existing, err := s.resourceForUploadKey(userID, &key)
	if err != nil {
		return "", err
	}
	if existing != nil {
		if existing.Status == model.ResourceStatusReady && existing.Kind == "video" {
			return existing.ID, nil
		}
		if existing.Status == model.ResourceStatusPending {
			return "", resourceUploadInProgress()
		}
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		return "", err
	}
	limit := megabytes(policy.Resource.ResourceUploadMB)
	// 仅切换本次解析返回的同作品下载地址，不重发计费请求，也不重试入库。
	seen := make(map[string]bool)
	var failure error
	for _, link := range append(v.Media.Download, v.Media.HD...) {
		if len(seen) >= 3 {
			break
		}
		if seen[link] {
			continue
		}
		seen[link] = true
		payload, err := download(link, limit)
		if err != nil {
			var appErr *AppError
			var tooLarge *http.MaxBytesError
			switch {
			case errors.As(err, &tooLarge):
				return "", BadAuthRequest("视频文件必须小于 " + formatStorageLimit(limit))
			case errors.As(err, &appErr) && appErr.Status == http.StatusBadRequest:
				failure = BadAuthRequest("视频下载地址未通过安全校验")
			case errors.Is(err, context.DeadlineExceeded):
				failure = BadAuthRequest("视频下载超时")
			default:
				failure = BadAuthRequest("视频下载失败，无法从视频源获取文件")
			}
			continue
		}
		mime, err := detectUploadedMimeType(bytes.NewReader(payload.data))
		if err != nil || uploadedResourceKind(mime) != "video" {
			failure = BadAuthRequest("下载内容不是视频")
			continue
		}
		resource, err := s.storeFetchedResource(userID, existing, &key, platform+"-"+v.ID+"."+extensionFromMimeType(mime), payload.data, 0, 0, 0)
		if err != nil {
			return "", err
		}
		return resource.ID, nil
	}
	return "", failure
}
