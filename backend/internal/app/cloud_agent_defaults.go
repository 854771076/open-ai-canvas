package app

import (
	"encoding/json"

	"yingce/backend/internal/canvas/contract"
	"yingce/backend/internal/repository"
)

type cloudAgentDefaultsUpdateArgs struct {
	DefaultsHash string                  `json:"defaultsHash" description:"最近读取的 defaultsHash"`
	Mode         string                  `json:"mode" enum:"image,video,audio"`
	Inherit      bool                    `json:"inherit,omitempty" description:"true 清除该模式的画布覆盖，不能同时提供 defaults"`
	Defaults     *contract.MediaDefaults `json:"defaults,omitempty" description:"替换指定模式的完整配置，其他模式保持不变"`
}

func cloudAgentDefaultsFromDocument(doc map[string]any) (*contract.ProductionDefaults, error) {
	raw, err := json.Marshal(doc["productionDefaults"])
	if err != nil {
		return nil, err
	}
	return contract.ParseProductionDefaults(raw)
}

func cloudAgentDefaultsHash(defaults *contract.ProductionDefaults) string {
	return creationHash(map[string]any{"productionDefaults": defaults})
}

// 新创作及尚未选模的占位草稿可补默认值，已有规格由调用方优先合并。
func cloudAgentMediaDefaults(a cloudAgentMediaArgs, state *cloudAgentRuntime, raw string) (*contract.ModelSelection, contract.Options, error) {
	if state == nil || state.ProductionDefaults == nil || a.InheritFromNodeID != "" || a.Operation != "" {
		return nil, contract.Options{}, nil
	}
	defaults := state.ProductionDefaults.ForMode(a.Mode)
	if defaults == nil {
		return nil, contract.Options{}, nil
	}
	selection := defaults.ModelSelection
	if cloudAgentModelSelectionProvided(raw) {
		// 换模型只覆盖模型选择；未点名的默认约束仍须由统一准入校验，不能静默清空。
		selection = nil
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &fields); err != nil {
		return nil, contract.Options{}, err
	}
	encoded, _ := json.Marshal(defaults.Options)
	var options map[string]json.RawMessage
	_ = json.Unmarshal(encoded, &options)
	for arg, option := range map[string]string{"size": "size", "quality": "quality", "imageResolution": "imageResolution", "imageParameters": "imageParameters", "durationSeconds": "durationSeconds", "videoGenerateAudio": "generateAudio", "videoWatermark": "watermark", "videoArkPrivateAssetUpload": "arkPrivateAssetUpload", "audioMode": "audioMode", "audioInstructions": "audioInstructions", "musicTitle": "musicTitle", "musicTags": "musicTags", "musicLyrics": "musicLyrics", "musicInstrumental": "musicInstrumental"} {
		if _, explicit := fields[arg]; explicit {
			delete(options, option)
			if arg == "quality" && a.Mode == "video" {
				delete(options, "resolution")
			}
		}
	}
	encoded, _ = json.Marshal(options)
	var resolved contract.Options
	if err := json.Unmarshal(encoded, &resolved); err != nil {
		return nil, resolved, err
	}
	return selection, resolved, nil
}

func cloudAgentHandleDefaultsRead(repo *repository.Repository, userID string, state *cloudAgentRuntime, call cloudAgentCall, _ ...*Service) (any, error) {
	if err := decodeCloudAgentJSONObject(call.Function.Arguments, &struct{}{}); err != nil {
		return nil, cloudAgentJSONArgumentError(err)
	}
	project, err := repo.CanvasProjectForUser(userID, state.Request.CanvasID)
	if err != nil {
		return nil, err
	}
	doc, err := creationDocument(project.PayloadJSON)
	if err != nil {
		return nil, err
	}
	defaults, err := cloudAgentDefaultsFromDocument(doc)
	if err != nil {
		return nil, err
	}
	return map[string]any{"defaults": defaults, "defaultsHash": cloudAgentDefaultsHash(defaults), "runDefaults": state.ProductionDefaults, "scope": "canvas", "affects": "future_runs_and_new_nodes"}, nil
}

func applyCloudAgentDefaults(repo *repository.Repository, userID, canvasID string, call cloudAgentCall, policy RuntimePolicySetting, recorder ...cloudAgentMutationRecorder) (any, error) {
	var args cloudAgentDefaultsUpdateArgs
	if err := decodeCloudAgentJSONObject(call.Function.Arguments, &args); err != nil {
		return nil, cloudAgentJSONArgumentError(err)
	}
	if args.Mode != "image" && args.Mode != "video" && args.Mode != "audio" {
		return nil, BadAuthRequest("默认配置模式必须是 image、video 或 audio")
	}
	if args.Inherit == (args.Defaults != nil) {
		return nil, BadAuthRequest("提供 defaults 或 inherit=true，不能同时指定或同时省略")
	}
	project, err := repo.CanvasProjectForUser(userID, canvasID)
	if err != nil {
		return nil, err
	}
	doc, err := creationDocument(project.PayloadJSON)
	if err != nil {
		return nil, err
	}
	before, err := cloudAgentDefaultsFromDocument(doc)
	if err != nil {
		return nil, err
	}
	if args.DefaultsHash == "" || args.DefaultsHash != cloudAgentDefaultsHash(before) {
		return nil, cloudAgentFieldError("defaultsHash", "stale_snapshot", "画布默认配置已变化，请重新读取后合并修改")
	}
	next := contract.ProductionDefaults{}
	if before != nil {
		next = *before
	}
	switch args.Mode {
	case "image":
		next.Image = args.Defaults
	case "video":
		next.Video = args.Defaults
	case "audio":
		next.Audio = args.Defaults
	}
	if err := next.Validate(); err != nil {
		return nil, BadAuthRequest(err.Error())
	}
	beforeJSON, beforeHash := project.PayloadJSON, cloudAgentCanvasHash(doc)
	doc["productionDefaults"] = next
	if err := saveCloudAgentDocument(repo, project, doc, policy); err != nil {
		return nil, err
	}
	afterHash := cloudAgentCanvasHash(doc)
	if len(recorder) > 0 && recorder[0] != nil {
		if err := recorder[0](repo, cloudAgentMutationInput{UserID: userID, CanvasID: canvasID, StepID: call.ID, Operation: call.Function.Name, BeforeJSON: beforeJSON, BeforeSnapshotHash: beforeHash, AfterSnapshotHash: afterHash}); err != nil {
			return nil, err
		}
	}
	return map[string]any{"canvasId": canvasID, "committed": true, "snapshotHash": afterHash, "before": before, "defaults": next, "defaultsHash": cloudAgentDefaultsHash(&next), "affects": "future_runs_and_new_nodes"}, nil
}
