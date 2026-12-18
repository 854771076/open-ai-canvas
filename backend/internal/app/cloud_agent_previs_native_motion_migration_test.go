package app

import (
	"encoding/json"
	"math"
	"os"
	"testing"
)

// 浏览器先迁入正式文件动画并人工调整，再由真实存储写路径接手变速与分割。
func TestCloudAgentDirectorNativeMotionRoundTrip(t *testing.T) {
	path := os.Getenv("DIRECTOR_NATIVE_MOTION_CONTRACT_PATH")
	if path == "" {
		t.Skip("由真实Chrome提供迁入与人工续改样本")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var scene map[string]any
	if err := json.Unmarshal(raw, &scene); err != nil {
		t.Fatal(err)
	}
	document, state, err := cloudAgentPrevisDirectorContext(scene)
	if err != nil {
		t.Fatal(err)
	}
	other := creationHash(creationMaps(document["scenes"])[1])
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	clip := creationMaps(entity["clips"])[0]
	native := previsMapSafe(clip["native"])
	if stringValue(native["name"]) != "Actual animation" || numberValue(native["loopDuration"], 0) != 2.2 || math.Abs(numberValue(native["delay"], 0)-.35) > 1e-8 {
		t.Fatal("缺少真实文件来源或人工时钟续改")
	}
	s, canvas := previsMutationFixture(t)
	payload, _ := json.Marshal(map[string]any{"nodes": []any{}, "connections": []any{}, "previsScenes": []any{scene}})
	canvas.PayloadJSON = string(payload)
	if err := s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}
	policy, err := s.RuntimePolicy()
	if err != nil {
		t.Fatal(err)
	}
	args := map[string]any{"sceneId": scene["id"], "snapshotHash": creationHash(scene), "operations": []any{
		map[string]any{"type": "director_clip_update", "id": "repro-box-1", "keyframeId": clip["id"], "speed": 1.8},
		map[string]any{"type": "director_clip_split", "id": "repro-box-1", "keyframeId": clip["id"], "time": 1.5, "newKeyframeId": "agent-native-right"},
	}}
	call := previsMutationCall(t, "migrated-native-motion", "previs_apply_patch", args)
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, call, policy); err != nil {
		t.Fatal(err)
	}
	stored, err := s.repo.CanvasProjectForUser("user", canvas.ID)
	if err != nil {
		t.Fatal(err)
	}
	persisted, err := creationDocument(stored.PayloadJSON)
	if err != nil {
		t.Fatal(err)
	}
	saved := creationMaps(persisted["previsScenes"])[0]
	savedDocument, savedState, err := cloudAgentPrevisDirectorContext(saved)
	if err != nil {
		t.Fatal(err)
	}
	if creationHash(creationMaps(savedDocument["scenes"])[1]) != other {
		t.Fatal("文件动画编排修改了其他镜头")
	}
	expectedNative := map[string]any{}
	for key, value := range native {
		expectedNative[key] = value
	}
	expectedNative["delay"] = numberValue(native["delay"], 0) * 1.8 / numberValue(clip["speed"], 1)
	for _, clip := range creationMaps(cloudAgentPrevisFindByID(creationMaps(savedState["entities"]), "repro-box-1")["clips"]) {
		if creationHash(clip["native"]) != creationHash(expectedNative) {
			t.Fatal("变速或分割丢失文件来源和人工时钟")
		}
	}
	timeline, err := cloudAgentPrevisDirectorTimeline(saved, map[string]bool{"repro-box-1": true})
	if err != nil {
		t.Fatal(err)
	}
	if len(creationMaps(timeline["entities"])) != 1 {
		t.Fatal("正式轨道读取失败")
	}
	if _, err := applyCloudAgentPrevisMutation(s.repo, "user", canvas.ID, previsMutationCall(t, "migrated-native-motion-stale", "previs_apply_patch", args), policy); err == nil {
		t.Fatal("过期文件动画写入必须拒绝")
	}
	samples := []any{}
	for _, id := range []string{"repro-box-1", "repro-sphere-1", "repro-cylinder-1"} {
		entity := cloudAgentPrevisFindByID(creationMaps(savedState["entities"]), id)
		clips := creationMaps(entity["clips"])
		for _, time := range []float64{0, .25, .5, 1, 1.5, 1.501, 2, 3, 3.99} {
			var active map[string]any
			for _, clip := range clips {
				if numberValue(clip["start"], 0) <= time && time < numberValue(clip["end"], 0) {
					active = clip
					break
				}
			}
			x := 0.0
			if active != nil {
				data := previsMapSafe(active["native"])
				source := math.Max(0, (time-numberValue(active["start"], 0))*numberValue(active["speed"], 1)+numberValue(active["offset"], 0)-numberValue(data["delay"], 0))
				if boolValue(data["loop"], false) {
					if period := numberValue(data["loopDuration"], 0); period > 0 {
						source = math.Mod(source, period)
					}
					x = math.Mod(source, 2)
				} else if source < 2 {
					x = source
				}
			}
			samples = append(samples, map[string]any{"id": id, "time": time, "x": x})
		}
	}
	output, err := json.Marshal(map[string]any{"scene": saved, "samples": samples})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path+".agent.json", output, 0600); err != nil {
		t.Fatal(err)
	}
}
