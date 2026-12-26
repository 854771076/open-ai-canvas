package contract

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
)

// MediaDefaults only carries public generation choices, never channel secrets,
// prices or execution grants.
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

// ParseProductionDefaults is the shared write boundary for editors and Agent:
// unknown fields are rejected so credentials or permission claims cannot slip in.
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
