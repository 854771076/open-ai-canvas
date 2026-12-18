package app

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
)

func TestCloudAgentDirectorNativeMotionSummary(t *testing.T) {
	data := map[string]any{"name": "Actual animation", "loop": true, "delay": .7, "loopDuration": 1.3, "completion": "reset", "includeEnd": true, "private": "never-echo"}
	summary, err := cloudAgentDirectorNativeMotionSummary(data)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(summary)
	if strings.Contains(string(raw), "never-echo") || summary["name"] != "Actual animation" || summary["delay"] != .7 {
		t.Fatal("文件动画摘要泄露未知字段或丢失时钟")
	}
	for _, change := range []func(map[string]any){func(d map[string]any) { d["index"] = 0.0 }, func(d map[string]any) { d["delay"] = math.NaN() }, func(d map[string]any) { d["loopDuration"] = 0.0 }, func(d map[string]any) { d["loop"] = false }, func(d map[string]any) { d["includeEnd"] = false }} {
		copy := map[string]any{}
		for k, v := range data {
			copy[k] = v
		}
		change(copy)
		if _, err := cloudAgentDirectorNativeMotionSummary(copy); err == nil {
			t.Fatal("无效来源或时钟应拒绝")
		}
	}
	scene := directorAgentFixture(t)
	_, state, _ := cloudAgentPrevisDirectorContext(scene)
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	entity["clips"] = []any{map[string]any{"id": "file-motion", "name": "文件动画", "action": "native", "start": 0.0, "end": 4.0, "speed": 1.4, "native": data, "blendIn": 0.0}}
	before := creationHash(scene)
	timeline, err := cloudAgentPrevisDirectorTimeline(scene, map[string]bool{"repro-box-1": true})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ = json.Marshal(timeline)
	if !strings.Contains(string(raw), "Actual animation") || strings.Contains(string(raw), "never-echo") {
		t.Fatal("正式轨道读取未返回白名单来源")
	}
	if creationHash(scene) != before {
		t.Fatal("读取不能修改工程")
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "director_clip_split", ID: "repro-box-1", KeyframeID: previsStringPtr("file-motion"), NewKeyframeID: previsStringPtr("right-motion"), Time: float64Ptr(1.5)}, 0); err != nil {
		t.Fatal(err)
	}
	for _, clip := range creationMaps(entity["clips"]) {
		if creationHash(clip["native"]) != creationHash(data) {
			t.Fatal("正式分割丢失原生动画时钟")
		}
	}
}

func TestCloudAgentDirectorNativeMotionSpeedPreservesWaitAndPhase(t *testing.T) {
	for _, sample := range []struct{ offset, expected float64 }{{0, 1.4}, {.35, 1.05}, {2.1, .7}} {
		scene := directorAgentFixture(t)
		_, state, _ := cloudAgentPrevisDirectorContext(scene)
		entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
		clip := map[string]any{"id": "file", "action": "native", "start": 0.0, "end": 4.0, "speed": 1.4, "offset": sample.offset, "native": map[string]any{"index": 0.0, "loop": true, "delay": .7}}
		entity["clips"] = []any{clip}
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "director_clip_update", ID: "repro-box-1", KeyframeID: previsStringPtr("file"), Speed: float64Ptr(2.8)}, 0); err != nil {
			t.Fatal(err)
		}
		if math.Abs(numberValue(previsMapSafe(clip["native"])["delay"], 0)-sample.expected) > 1e-12 || numberValue(clip["offset"], 0) != sample.offset {
			t.Fatalf("变速没有保留分割后的等待或源起点：%v", clip)
		}
	}
}

func TestCloudAgentDirectorSplitThenSpeedDoesNotChangeSiblingWait(t *testing.T) {
	for _, changedID := range []string{"file", "right"} {
		t.Run(changedID, func(t *testing.T) {
			scene := directorAgentFixture(t)
			_, state, _ := cloudAgentPrevisDirectorContext(scene)
			entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
			entity["clips"] = []any{map[string]any{"id": "file", "action": "native", "start": 0.0, "end": 4.0, "speed": 1.0, "native": map[string]any{"index": 0.0, "loop": true, "delay": 1.5}}}
			// 连续操作复用同一份工程，覆盖一次 Agent 批次中没有 JSON 往返隔离的情况。
			if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "director_clip_split", ID: "repro-box-1", KeyframeID: previsStringPtr("file"), NewKeyframeID: previsStringPtr("right"), Time: float64Ptr(.25)}, 0); err != nil {
				t.Fatal(err)
			}
			if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "director_clip_update", ID: "repro-box-1", KeyframeID: previsStringPtr(changedID), Speed: float64Ptr(2)}, 0); err != nil {
				t.Fatal(err)
			}
			for _, clip := range creationMaps(entity["clips"]) {
				if clip["id"] != changedID && numberValue(previsMapSafe(clip["native"])["delay"], 0) != 1.5 {
					t.Fatalf("修改 %s 串改另一片段等待时间：%v", changedID, clip)
				}
			}
		})
	}
}
