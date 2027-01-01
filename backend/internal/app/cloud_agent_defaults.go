package app

import (
	"encoding/json"
	"strings"

	"yingce/backend/internal/canvas/contract"
	"yingce/backend/internal/repository"
)

type cloudAgentDefaultsUpdateArgs struct {
	DefaultsHash string                  `json:"defaultsHash" description:"最近读取的 defaultsHash"`
	Mode         string                  `json:"mode" enum:"image,video,audio,text,style"`
	Inherit      bool                    `json:"inherit,omitempty" description:"true 清除该模式的画布覆盖，不能同时提供任何值"`
	Defaults     *contract.MediaDefaults `json:"defaults,omitempty" description:"替换 image、video、audio 指定模式的完整配置，其他模式保持不变"`
	Text         *contract.TextDefaults  `json:"text,omitempty" description:"仅 mode=text 时提供，替换文本节点默认模型选择"`
	Style        *contract.StyleDefaults `json:"style,omitempty" description:"仅 mode=style 时提供，替换画布默认画风快照"`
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

func cloudAgentApplyStyleDefault(prompt string, state *cloudAgentRuntime, mode string) string {
	if state == nil || state.ProductionDefaults == nil || state.ProductionDefaults.Style == nil || (mode != "image" && mode != "video") {
		return prompt
	}
	stylePrompt := strings.TrimSpace(state.ProductionDefaults.Style.Prompt)
	if stylePrompt == "" || strings.Contains(prompt, stylePrompt) {
		return prompt
	}
	return strings.TrimSpace(prompt) + "\n\n【画布默认画风】\n" + stylePrompt
}

// New creations or empty placeholder drafts can inherit canvas defaults; an
// existing specification is merged by the caller with higher priority.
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
		// Switching only the model must keep the unmentioned canvas defaults for
		// admission to validate, rather than silently clearing them.
		selection = nil
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &fields); err != nil {
		return nil, contract.Options{}, err
	}
	encoded, _ := json.Marshal(defaults.Options)
	var options map[string]json.RawMessage
	_ = json.Unmarshal(encoded, &options)
	for arg, option := range map[string]string{
		"size": "size", "quality": "quality", "imageResolution": "imageResolution", "imageParameters": "imageParameters",
		"durationSeconds": "durationSeconds", "videoGenerateAudio": "generateAudio", "videoWatermark": "watermark",
		"videoArkPrivateAssetUpload": "arkPrivateAssetUpload", "audioMode": "audioMode", "audioInstructions": "audioInstructions",
		"musicTitle": "musicTitle", "musicTags": "musicTags", "musicLyrics": "musicLyrics", "musicInstrumental": "musicInstrumental",
	} {
		if _, explicit := fields[arg]; explicit {
			delete(options, option)
			if arg == "quality" && a.Mode == "video" {
				delete(options, "resolution")
			}
		}
	}
	// A raw `resolution` argument, if sent by a model, is the video quality choice.
	if _, explicit := fields["resolution"]; explicit && a.Mode == "video" {
		delete(options, "resolution")
	}
	encoded, _ = json.Marshal(options)
	var resolved contract.Options
	if err := json.Unmarshal(encoded, &resolved); err != nil {
		return nil, resolved, err
	}
	return selection, resolved, nil
}

// Batch items are serialized from the full argument struct, so empty fields
// would look explicitly provided. Apply canvas defaults once at the real batch
// call boundary, before per-item arguments are materialized.
func applyCloudAgentMediaDefaultsToBatchArgs(args *cloudAgentMediaBatchArgs, state *cloudAgentRuntime, raw string) error {
	if args == nil || state == nil || state.ProductionDefaults == nil {
		return nil
	}
	selection, options, err := cloudAgentMediaDefaults(cloudAgentMediaArgs{Mode: args.Mode}, state, raw)
	if err != nil {
		return err
	}
	if selection != nil {
		args.LogicalModelID, args.ChannelID, args.ChannelModelKey = selection.LogicalModelID, selection.ChannelID, selection.ModelKey
	}
	if options.Size != nil {
		args.Size = *options.Size
	}
	if options.Quality != nil {
		args.Quality = *options.Quality
	}
	if options.ImageResolution != nil {
		args.ImageResolution = *options.ImageResolution
	}
	if options.ImageParameters != nil {
		args.ImageParameters = *options.ImageParameters
	}
	if options.DurationSeconds != nil {
		if float64(int(*options.DurationSeconds)) != *options.DurationSeconds {
			return BadAuthRequest("画布默认视频时长不是整数秒，无法用于批量生成")
		}
		args.Duration = int(*options.DurationSeconds)
	}
	if options.GenerateAudio != nil {
		args.VideoGenerateAudio = options.GenerateAudio
	}
	if options.Watermark != nil {
		args.VideoWatermark = options.Watermark
	}
	if options.ArkPrivateAssetUpload != nil {
		args.VideoArkPrivateAssetUpload = options.ArkPrivateAssetUpload
	}
	return nil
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
	mediaMode := args.Mode == "image" || args.Mode == "video" || args.Mode == "audio"
	if !mediaMode && args.Mode != "text" && args.Mode != "style" {
		return nil, BadAuthRequest("默认配置模式必须是 image、video、audio、text 或 style")
	}
	switch args.Mode {
	case "text":
		if args.Inherit == (args.Text != nil) || args.Defaults != nil || args.Style != nil {
			return nil, BadAuthRequest("文本默认只提供 text 或 inherit=true，不能同时指定其他字段")
		}
	case "style":
		if args.Inherit == (args.Style != nil) || args.Defaults != nil || args.Text != nil {
			return nil, BadAuthRequest("画风默认只提供 style 或 inherit=true，不能同时指定其他字段")
		}
	default:
		if mediaMode && (args.Inherit == (args.Defaults != nil) || args.Text != nil || args.Style != nil) {
			return nil, BadAuthRequest("提供 defaults 或 inherit=true，不能同时指定或同时省略")
		}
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
	case "text":
		next.Text = args.Text
	case "style":
		next.Style = args.Style
	}
	if err := next.Validate(); err != nil {
		return nil, BadAuthRequest(err.Error())
	}
	beforeJSON, beforeHash := project.PayloadJSON, cloudAgentCanvasHash(doc)
	doc["productionDefaults"] = next
	if next.Image == nil && next.Video == nil && next.Audio == nil && next.Text == nil && next.Style == nil {
		delete(doc, "productionDefaults")
	}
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

func validateAgentAccountDefaults(d *contract.ProductionDefaults) error {
	if d.Text != nil || d.Style != nil {
		return BadAuthRequest("账号偏好只支持图片、视频和音频生成参数")
	}
	if err := d.Validate(); err != nil {
		return BadAuthRequest(err.Error())
	}
	for _, media := range []*contract.MediaDefaults{d.Image, d.Video, d.Audio} {
		if media == nil {
			continue
		}
		if m := media.ModelSelection; m != nil {
			for _, id := range []string{m.LogicalModelID, m.ChannelID, m.ModelKey} {
				if id != "" {
					if err := validateCloudAgentID(id, "账号模型标识", 160); err != nil {
						return err
					}
				}
			}
		}
		for key, value := range media.Options.TaskConfig() {
			switch key {
			case "size", "quality", "imageResolution", "videoSeconds", "vquality", "videoGenerateAudio", "videoWatermark", "audioVoice", "audioFormat", "audioSpeed":
				if text, ok := value.(string); ok && len(text) > 256 {
					return BadAuthRequest("账号生成参数过长")
				}
			default:
				return BadAuthRequest("不支持的账号生成参数")
			}
		}
	}
	return nil
}

// 只合并本轮快照，不修改画布原值或用于并发校验的 defaultsHash。
func cloudAgentRunDefaults(canvas, account *contract.ProductionDefaults) (*contract.ProductionDefaults, error) {
	if account == nil {
		return canvas, nil
	}
	var result contract.ProductionDefaults
	if canvas != nil {
		result = *canvas
	}
	for mode, target := range map[string]**contract.MediaDefaults{"image": &result.Image, "video": &result.Video, "audio": &result.Audio} {
		fallback := account.ForMode(mode)
		if fallback == nil {
			continue
		}
		merged := *fallback
		if current := *target; current != nil {
			if current.ModelSelection != nil {
				merged.ModelSelection = current.ModelSelection
			}
			options := fallback.Options.TaskConfig()
			for key, value := range current.Options.TaskConfig() {
				options[key] = value
			}
			var err error
			merged.Options, err = contract.OptionsFromTaskConfig(mode, options)
			if err != nil {
				return nil, err
			}
		}
		*target = &merged
	}
	return &result, nil
}
