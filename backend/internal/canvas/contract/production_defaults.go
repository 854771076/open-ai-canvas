package contract

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"unicode/utf8"
)

// MediaDefaults only carries public generation choices, never channel secrets,
// prices or execution grants.
type MediaDefaults struct {
	ModelSelection *ModelSelection `json:"modelSelection,omitempty"`
	Options        Options         `json:"options"`
}

// TextDefaults 只选择文本节点的默认模型，文本提示词、思考强度等仍由节点或用户配置决定。
type TextDefaults struct {
	ModelSelection *ModelSelection `json:"modelSelection,omitempty"`
}

// StyleDefaults 是画布默认画风的公开快照，复用现有风格档案字段，不保存供应商或资产密钥。
type StyleDefaults struct {
	PresetId       string   `json:"presetId"`
	Title          string   `json:"title"`
	Description    string   `json:"description,omitempty"`
	Tags           []string `json:"tags,omitempty"`
	Prompt         string   `json:"prompt"`
	NegativePrompt string   `json:"negativePrompt,omitempty"`
}

func (s StyleDefaults) Validate() error {
	if strings.TrimSpace(s.PresetId) == "" || utf8.RuneCountInString(s.PresetId) > 160 {
		return fmt.Errorf("预设 ID 不能为空且不能超过 160 字符")
	}
	if strings.TrimSpace(s.Title) == "" || utf8.RuneCountInString(s.Title) > 120 {
		return fmt.Errorf("画风名称不能为空且不能超过 120 字符")
	}
	if strings.TrimSpace(s.Prompt) == "" || utf8.RuneCountInString(strings.TrimSpace(s.Prompt)) > 12000 {
		return fmt.Errorf("画风提示词不能为空且不能超过 12000 字符")
	}
	if utf8.RuneCountInString(s.Description) > 2000 || utf8.RuneCountInString(s.NegativePrompt) > 8000 {
		return fmt.Errorf("画风说明或负面提示词超过长度上限")
	}
	if len(s.Tags) > 20 {
		return fmt.Errorf("画风标签最多 20 个")
	}
	for _, tag := range s.Tags {
		if utf8.RuneCountInString(tag) > 40 {
			return fmt.Errorf("画风标签不能超过 40 字符")
		}
	}
	return nil
}

type ProductionDefaults struct {
	Image *MediaDefaults `json:"image,omitempty"`
	Video *MediaDefaults `json:"video,omitempty"`
	Audio *MediaDefaults `json:"audio,omitempty"`
	Text  *TextDefaults  `json:"text,omitempty"`
	Style *StyleDefaults `json:"style,omitempty"`
}

func (d ProductionDefaults) ForMode(mode string) *MediaDefaults {
	switch mode {
	case "image":
		return d.Image
	case "video":
		return d.Video
	case "audio":
		return d.Audio
	}
	return nil
}

func (d ProductionDefaults) Validate() error {
	for _, mode := range []string{"image", "video", "audio"} {
		defaults := d.ForMode(mode)
		if defaults == nil {
			continue
		}
		spec := GenerationSpec{Version: GenerationVersion, Mode: mode, ModelSelection: defaults.ModelSelection, Options: defaults.Options, TextInputMode: "prompt-only"}
		if err := spec.Validate(); err != nil {
			return fmt.Errorf("画布 %s 默认配置无效：%w", mode, err)
		}
	}
	if d.Text != nil && d.Text.ModelSelection != nil {
		if err := d.Text.ModelSelection.Validate(); err != nil {
			return fmt.Errorf("画布 text 默认配置无效：%w", err)
		}
	}
	if d.Style != nil {
		if err := d.Style.Validate(); err != nil {
			return fmt.Errorf("画布默认画风无效：%w", err)
		}
	}
	return nil
}

// ParseProductionDefaults is the shared write boundary for editors and Agent:
// unknown fields are rejected so credentials or permission claims cannot slip in.
func ParseProductionDefaults(raw []byte) (*ProductionDefaults, error) {
	if len(bytes.TrimSpace(raw)) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil, nil
	}
	if len(raw) > 64*1024 {
		return nil, fmt.Errorf("画布默认配置超过大小上限")
	}
	var d ProductionDefaults
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&d); err != nil {
		return nil, fmt.Errorf("画布默认配置格式无效：%w", err)
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return nil, fmt.Errorf("画布默认配置必须是单个 JSON 对象")
	}
	if err := d.Validate(); err != nil {
		return nil, err
	}
	return &d, nil
}
