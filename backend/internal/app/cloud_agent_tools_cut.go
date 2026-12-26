package app

import (
	"fmt"

	agenttool "yingce/backend/internal/agent/tool"
	"yingce/backend/internal/model"
	"yingce/backend/internal/repository"
)

type cloudAgentCutEditArgs struct {
	NodeID           string   `json:"nodeId"`
	NodeSnapshotHash string   `json:"nodeSnapshotHash"`
	Action           string   `json:"action"`
	SourceIDs        []string `json:"sourceIds,omitempty"`
	ClipID           string   `json:"clipId,omitempty"`
	NewID            string   `json:"newId,omitempty"`
	OffsetMs         *int64   `json:"offsetMs,omitempty"`
	InMs             *int64   `json:"inMs,omitempty"`
	OutMs            *int64   `json:"outMs,omitempty"`
	ToIndex          *int     `json:"toIndex,omitempty"`
	Speed            *float64 `json:"speed,omitempty"`
	Volume           *float64 `json:"volume,omitempty"`
	Text             *string  `json:"text,omitempty"`
}

func cloudAgentHandleCanvasCutRead(repo *repository.Repository, userID string, state *cloudAgentRuntime, call cloudAgentCall, _ ...*Service) (any, error) {
	var args struct {
		NodeID string `json:"nodeId"`
	}
	if err := decodeCloudAgentJSONObject(call.Function.Arguments, &args); err != nil {
		return nil, cloudAgentJSONArgumentError(err)
	}
	if err := validateCloudAgentID(args.NodeID, "剪辑节点 ID", 80); err != nil {
		return nil, err
	}
	canvas, err := cloudAgentCanvas(repo, userID, state.Request.CanvasID)
	if err != nil {
		return nil, err
	}
	doc, err := creationDocument(canvas.PayloadJSON)
	if err != nil {
		return nil, err
	}
	node := cloudAgentNodeByID(creationMaps(doc["nodes"]), args.NodeID)
	if node == nil {
		return nil, cloudAgentFieldError("nodeId", "not_found", "剪辑节点不存在，请先读取画布并使用真实 nodeId")
	}
	if stringValue(node["type"]) != "cut" {
		return nil, cloudAgentFieldError("nodeId", "invalid_value", "nodeId 必须是 type=cut 的剪辑节点")
	}
	metadata, _ := node["metadata"].(map[string]any)
	cut, ok := metadata["cut"].(map[string]any)
	if !ok {
		return nil, BadAuthRequest("剪辑节点缺少有效的剪辑稿")
	}
	cutBody, err := cloudAgentCutBody(cut)
	if err != nil {
		return nil, err
	}
	return map[string]any{"nodeId": args.NodeID, "nodeTitle": stringValue(node["title"]), "nodeSnapshotHash": cloudAgentNodeHash(doc, args.NodeID), "sources": cut["sources"], "clips": cutBody["clips"], "music": cutBody["music"], "captions": cutBody["captions"], "cut": cut, "guidance": "用 sources.id 选择素材，用 clips.id 选择片段。写入后重新读取。"}, nil
}

type cloudAgentCutEditPlan struct {
	Canvas                 *model.CanvasProject
	Document               map[string]any
	BeforeJSON, BeforeHash string
	Args                   cloudAgentCutEditArgs
	Preview                cloudAgentApprovalPreview
}

func cloudAgentPreviewCutEdit(repo *repository.Repository, userID, canvasID string, call cloudAgentCall) (cloudAgentApprovalPreview, error) {
	plan, err := prepareCloudAgentCutEdit(repo, userID, canvasID, call)
	if err != nil {
		return cloudAgentApprovalPreview{}, err
	}
	return plan.Preview, nil
}

func prepareCloudAgentCutEdit(repo *repository.Repository, userID, canvasID string, call cloudAgentCall) (*cloudAgentCutEditPlan, error) {
	var args cloudAgentCutEditArgs
	if err := decodeCloudAgentJSONObject(call.Function.Arguments, &args); err != nil {
		return nil, cloudAgentJSONArgumentError(err)
	}
	if args.NodeSnapshotHash == "" {
		return nil, cloudAgentFieldError("nodeSnapshotHash", "required", "请先调用 canvas_cut_read")
	}
	if err := validateCloudAgentID(args.NodeID, "剪辑节点 ID", 80); err != nil {
		return nil, err
	}
	canvas, err := cloudAgentCanvas(repo, userID, canvasID)
	if err != nil {
		return nil, err
	}
	doc, err := creationDocument(canvas.PayloadJSON)
	if err != nil {
		return nil, err
	}
	if !cloudAgentNodeSnapshotMatches(doc, args.NodeID, args.NodeSnapshotHash) {
		return nil, cloudAgentFieldError("nodeSnapshotHash", "stale_snapshot", "剪辑节点已变化，请重新调用 canvas_cut_read")
	}
	node := cloudAgentNodeByID(creationMaps(doc["nodes"]), args.NodeID)
	if node == nil || stringValue(node["type"]) != "cut" {
		return nil, cloudAgentFieldError("nodeId", "not_found", "剪辑节点不存在")
	}
	metadata, _ := node["metadata"].(map[string]any)
	if metadata["locked"] == true {
		return nil, BadAuthRequest("不能修改锁定的剪辑节点")
	}
	cut, ok := metadata["cut"].(map[string]any)
	if !ok {
		return nil, BadAuthRequest("剪辑节点缺少有效的剪辑稿")
	}
	beforeHash := cloudAgentNodeHash(doc, args.NodeID)
	if err := applyCloudAgentCutAction(cut, args); err != nil {
		return nil, err
	}
	preview := cloudAgentApprovalPreview{Kind: agenttool.CanvasCutEdit, Status: "ready", Title: "修改剪辑时间线", Description: fmt.Sprintf("对剪辑节点《%s》执行 %s", stringValue(node["title"]), args.Action), Items: []cloudAgentApprovalPreviewItem{{Operation: args.Action, NodeID: args.NodeID, NodeTitle: stringValue(node["title"]), Summary: fmt.Sprintf("剪辑节点执行 %s", args.Action)}}}
	return &cloudAgentCutEditPlan{Canvas: canvas, Document: doc, BeforeJSON: canvas.PayloadJSON, BeforeHash: beforeHash, Args: args, Preview: preview}, nil
}

func applyCloudAgentCutEdit(repo *repository.Repository, userID, canvasID string, call cloudAgentCall, policy RuntimePolicySetting, recorder ...cloudAgentMutationRecorder) (any, error) {
	plan, err := prepareCloudAgentCutEdit(repo, userID, canvasID, call)
	if err != nil {
		return nil, err
	}
	if err := saveCloudAgentDocument(repo, plan.Canvas, plan.Document, policy); err != nil {
		return nil, err
	}
	if len(recorder) > 0 && recorder[0] != nil {
		preview := plan.Preview
		if err := recorder[0](repo, cloudAgentMutationInput{UserID: userID, CanvasID: canvasID, StepID: call.ID, Operation: agenttool.CanvasCutEdit, BeforeSnapshotHash: plan.BeforeHash, AfterSnapshotHash: cloudAgentNodeHash(plan.Document, plan.Args.NodeID), BeforeJSON: plan.BeforeJSON, Preview: &preview}); err != nil {
			return nil, err
		}
	}
	return map[string]any{"canvasId": canvasID, "nodeId": plan.Args.NodeID, "nodeSnapshotHash": cloudAgentNodeHash(plan.Document, plan.Args.NodeID), "committed": true, "action": plan.Args.Action, "guidance": "剪辑修改已写入。继续修改前重新调用 canvas_cut_read。"}, nil
}

func applyCloudAgentCutAction(cut map[string]any, args cloudAgentCutEditArgs) error {
	cutBody, err := cloudAgentCutBody(cut)
	if err != nil {
		return err
	}
	if args.Action == "compose" {
		return composeCloudAgentCut(cut, args.SourceIDs)
	}
	clips := creationMaps(cutBody["clips"])
	index := -1
	for i, clip := range clips {
		if stringValue(clip["id"]) == args.ClipID {
			index = i
			break
		}
	}
	if args.ClipID == "" {
		return cloudAgentFieldError("clipId", "required", "该动作需要 clipId")
	}
	if index < 0 {
		return cloudAgentFieldError("clipId", "not_found", "clipId 不存在，请使用 canvas_cut_read 返回的真实 ID")
	}
	clip := clips[index]
	switch args.Action {
	case "remove":
		clips = append(clips[:index], clips[index+1:]...)
	case "trim":
		if args.InMs == nil || args.OutMs == nil || *args.InMs < 0 || *args.OutMs-*args.InMs < 100 {
			return cloudAgentFieldError("inMs,outMs", "invalid_value", "trim 需要有效的入出点，时长至少100毫秒")
		}
		asset, ok := clip["asset"].(map[string]any)
		if !ok || *args.OutMs > int64(numberValue(asset["durationMs"], 0)) {
			return cloudAgentFieldError("outMs", "invalid_value", "outMs 不能超过素材时长")
		}
		clip["inMs"], clip["outMs"] = float64(*args.InMs), float64(*args.OutMs)
	case "split":
		if args.OffsetMs == nil || *args.OffsetMs < 100 || args.NewID == "" {
			return cloudAgentFieldError("offsetMs,newId", "required", "split 需要 offsetMs 和唯一 newId")
		}
		if float64(*args.OffsetMs) > numberValue(clip["outMs"], 0)-numberValue(clip["inMs"], 0)-100 {
			return cloudAgentFieldError("offsetMs", "invalid_value", "split 两侧至少保留100毫秒")
		}
		for _, existing := range clips {
			if stringValue(existing["id"]) == args.NewID {
				return cloudAgentFieldError("newId", "duplicate", "newId 已存在")
			}
		}
		right := cloneCutMap(clip)
		right["id"] = args.NewID
		point := numberValue(clip["inMs"], 0) + float64(*args.OffsetMs)
		clip["outMs"], right["inMs"] = point, point
		clips = append(clips[:index+1], append([]map[string]any{right}, clips[index+1:]...)...)
	case "move":
		if args.ToIndex == nil || *args.ToIndex < 0 || *args.ToIndex >= len(clips) {
			return cloudAgentFieldError("toIndex", "invalid_value", "toIndex 必须是当前片段序号")
		}
		item := clips[index]
		clips = append(clips[:index], clips[index+1:]...)
		at := *args.ToIndex
		if at > len(clips) {
			at = len(clips)
		}
		clips = append(clips[:at], append([]map[string]any{item}, clips[at:]...)...)
	case "speed":
		if args.Speed == nil || !containsCutFloat([]float64{0.5, 0.75, 1, 1.25, 1.5, 2}, *args.Speed) {
			return cloudAgentFieldError("speed", "invalid_value", "speed 必须是支持的档位")
		}
		clip["speed"] = *args.Speed
	case "volume":
		if args.Volume == nil || *args.Volume < 0 || *args.Volume > 1 {
			return cloudAgentFieldError("volume", "invalid_value", "volume 必须在0到1之间")
		}
		clip["volume"] = *args.Volume
	case "caption":
		if args.Text == nil {
			return cloudAgentFieldError("text", "required", "caption 需要 text")
		}
		clip["caption"] = *args.Text
	default:
		return cloudAgentFieldError("action", "invalid_value", "不支持的剪辑动作")
	}
	cutBody["clips"] = mapsAsAny(clips)
	return nil
}

func composeCloudAgentCut(cut map[string]any, sourceIDs []string) error {
	cutDoc, err := cloudAgentCutBody(cut)
	if err != nil {
		return err
	}
	if len(sourceIDs) == 0 {
		return cloudAgentFieldError("sourceIds", "required", "compose 至少需要一个素材")
	}
	sources := creationMaps(cut["sources"])
	byID := map[string]map[string]any{}
	for _, source := range sources {
		byID[stringValue(source["id"])] = source
	}
	clips := make([]map[string]any, 0, len(sourceIDs))
	seen := make(map[string]struct{}, len(sourceIDs))
	for index, id := range sourceIDs {
		if _, exists := seen[id]; exists {
			return cloudAgentFieldError("sourceIds", "duplicate", "sourceIds 不能重复")
		}
		seen[id] = struct{}{}
		source, ok := byID[id]
		if !ok {
			return cloudAgentFieldError("sourceIds", "not_found", "sourceId 不在剪辑节点素材池中")
		}
		if kind := stringValue(source["kind"]); kind != "" && kind != "video" {
			return cloudAgentFieldError("sourceIds", "invalid_value", "compose 目前只接受视频素材 sourceId")
		}
		if numberValue(source["durationMs"], 0) <= 0 {
			return cloudAgentFieldError("sourceIds", "invalid_value", "视频素材缺少有效时长")
		}
		asset := cloneCutMap(source)
		delete(asset, "connectionId")
		clips = append(clips, map[string]any{"id": fmt.Sprintf("clip-agent-%d", index+1), "asset": asset, "inMs": float64(0), "outMs": numberValue(asset["contentDurationMs"], numberValue(asset["durationMs"], 0)), "volume": float64(1), "caption": ""})
	}
	cutDoc["clips"] = mapsAsAny(clips)
	cut["captions"] = []any{}
	cut["transitions"] = []any{}
	cut["annotations"] = []any{}
	return nil
}

// cloudAgentCutBody 校验剪辑稿的嵌套结构后返回时间线。读写工具共用这份校验，
// 避免把结构损坏的文档交给断言或按字段遍历的代码而 panic。
func cloudAgentCutBody(cut map[string]any) (map[string]any, error) {
	if numberValue(cut["version"], 0) != 1 {
		return nil, cloudAgentFieldError("cut", "invalid_value", "剪辑节点剪辑稿缺少有效的版本")
	}
	if _, err := cloudAgentCutMaps(cut["sources"], "素材列表"); err != nil {
		return nil, err
	}
	body, ok := cut["cut"].(map[string]any)
	if !ok {
		return nil, cloudAgentFieldError("cut", "invalid_value", "剪辑节点剪辑稿缺少有效的时间线")
	}
	if _, err := cloudAgentCutMaps(body["clips"], "片段列表"); err != nil {
		return nil, err
	}
	return body, nil
}

func cloudAgentCutMaps(value any, label string) ([]map[string]any, error) {
	var items []any
	switch typed := value.(type) {
	case []any:
		items = typed
	case []map[string]any:
		items = mapsAsAny(typed)
	default:
		return nil, cloudAgentFieldError("cut", "invalid_value", "剪辑节点剪辑稿的"+label+"结构无效")
	}
	result := make([]map[string]any, 0, len(items))
	for _, item := range items {
		entry, ok := item.(map[string]any)
		if !ok {
			return nil, cloudAgentFieldError("cut", "invalid_value", "剪辑节点剪辑稿的"+label+"包含无效项")
		}
		result = append(result, entry)
	}
	return result, nil
}

func cloneCutMap(input map[string]any) map[string]any {
	output := make(map[string]any, len(input))
	for key, value := range input {
		output[key] = value
	}
	return output
}
func containsCutFloat(values []float64, target float64) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}
