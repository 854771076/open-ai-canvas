package app

import (
	"encoding/json"
	"testing"
)

func TestCloudAgentDirectorCatalogPropsHaveEditableParams(t *testing.T) {
	for _, propID := range []string{"building", "car", "street_lamp", "bench", "tree_broadleaf"} {
		t.Run(propID, func(t *testing.T) {
			source, _, err := cloudAgentPrevisAddCatalogObject(cloudAgentPrevisPatchOperation{ID: "catalog-prop", Kind: "prop", PropID: propID}, "", []float64{0, 0, 0}, []float64{0, 0, 0}, []float64{1, 1, 1})
			if err != nil {
				t.Fatal(err)
			}
			if _, ok := source["params"].(map[string]any); !ok {
				t.Fatalf("Agent 读取投影须保留空配方对象，得到 %#v", source["params"])
			}
			entity, err := cloudAgentPrevisNewDirectorEntity(source, "objects")
			if err != nil {
				t.Fatal(err)
			}
			raw, err := json.Marshal(entity)
			if err != nil {
				t.Fatal(err)
			}
			var saved map[string]any
			if err := json.Unmarshal(raw, &saved); err != nil {
				t.Fatal(err)
			}
			world := previsMapSafe(saved["worldAsset"])
			if _, ok := world["params"].(map[string]any); !ok {
				t.Fatalf("导演台要求 params 为对象，Agent 写入了 %#v", world["params"])
			}
		})
	}
}
