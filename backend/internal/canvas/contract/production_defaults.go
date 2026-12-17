package contract

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
)

// MediaDefaults 只保存公开生成选项，不包含渠道密钥、报价或执行授权。
type MediaDefaults struct {
	ModelSelection *ModelSelection `json:"modelSelection,omitempty"`
	Options        Options         `json:"options"`
}

type ProductionDefaults struct {
	Image *MediaDefaults `json:"image,omitempty"`
	Video *MediaDefaults `json:"video,omitempty"`
	Audio *MediaDefaults `json:"audio,omitempty"`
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
	return nil
}

// ParseProductionDefaults 用于编辑器和 Agent 的共同写入边界，拒绝未知字段以免混入凭据或权限。
func ParseProductionDefaults(raw []byte) (*ProductionDefaults, error) {
	if len(bytes.TrimSpace(raw)) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil, nil
	}
	if len(raw) > 16*1024 {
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
