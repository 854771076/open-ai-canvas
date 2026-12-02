package app

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
)

func TestCloudAgentDirectorQuaternionRotationReadAndProtection(t *testing.T) {
	scene := directorAgentFixture(t)
	document, state, _ := cloudAgentPrevisDirectorContext(scene)
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	entity["rotationAnimation"] = map[string]any{"interpolation": "quaternion", "pivot": []any{0, 0, 0}, "private": "do-not-echo", "keys": []any{
		map[string]any{"id": "turn-start", "time": 0.0, "degrees": []any{0, 0, 170}, "easing": map[string]any{"bezier": []any{0.2, 0.3, 0.8, 0.7}, "private": "do-not-echo"}, "private": "do-not-echo"},
		map[string]any{"id": "turn-end", "time": 4.0, "degrees": []any{0, 0, -170}},
	}}
	before, other := creationHash(scene), creationHash(creationMaps(document["scenes"])[1])
	timeline, err := cloudAgentPrevisDirectorTimeline(scene, map[string]bool{"repro-box-1": true})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(timeline)
	if strings.Contains(string(raw), "do-not-echo") || !strings.Contains(string(raw), "turn-start") || !strings.Contains(string(raw), "quaternion") {
		t.Fatal("旋转摘要缺少权威帧或泄漏未知字段")
	}
	if creationHash(scene) != before {
		t.Fatal("读取旋转不能改写权威文档")
	}
	s, canvas := previsMutationFixture(t)
	payload, _ := json.Marshal(map[string]any{"nodes": []any{}, "connections": []any{}, "previsScenes": []any{scene}})
	canvas.PayloadJSON = string(payload)
	if err := s.repo.Save(canvas); err != nil {
		t.Fatal(err)
	}
	read, err := cloudAgentPrevisSceneRead(s.repo, "user", canvas.ID, previsMutationCall(t, "read-rotation", "previs_scene_read", map[string]any{"sceneId": scene["id"], "objectIds": []any{"repro-box-1"}}))
	if err != nil {
		t.Fatal(err)
	}
	readJSON, _ := json.Marshal(read)
	if strings.Contains(string(readJSON), "do-not-echo") || !strings.Contains(string(readJSON), "turn-start") {
		t.Fatal("正式读取工具未返回安全旋转轨道")
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_update", ID: "repro-box-1", Rotation: &[]float64{0, 0, 1}}, 0); err == nil {
		t.Fatal("静态旋转不能冒充短弧动画编辑")
	}
	if creationHash(scene) != before {
		t.Fatal("拒绝静态旋转时不能改变工程")
	}
	rotation := creationHash(entity["rotationAnimation"])
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_update", ID: "repro-box-1", Color: previsStringPtr("#112233")}, 0); err != nil {
		t.Fatal(err)
	}
	if creationHash(entity["rotationAnimation"]) != rotation || creationHash(creationMaps(document["scenes"])[1]) != other {
		t.Fatal("普通编辑不能改写旋转轨道或其他戏段")
	}
}

func TestCloudAgentDirectorRotationSummaryBoundaries(t *testing.T) {
	makeTrack := func() map[string]any {
		return map[string]any{"interpolation": "quaternion", "pivot": []any{0, 0, 0}, "keys": []any{map[string]any{"id": "turn", "time": 0.0, "degrees": []any{0, 0, 30}}}}
	}
	for _, change := range []func(map[string]any){
		func(track map[string]any) { track["pivot"] = []any{0, math.NaN(), 0} },
		func(track map[string]any) { creationMaps(track["keys"])[0]["id"] = "" },
		func(track map[string]any) { creationMaps(track["keys"])[0]["time"] = math.Inf(1) },
		func(track map[string]any) { track["interpolation"] = "unknown" },
		func(track map[string]any) { track["interpolation"] = 1 },
		func(track map[string]any) {
			track["keys"] = append(creationAnyList(track["keys"]), map[string]any{"id": "turn", "time": 1.0, "degrees": []any{0, 0, 40}})
		},
	} {
		track := makeTrack()
		change(track)
		if _, err := cloudAgentDirectorRotationSummary(track); err == nil {
			t.Fatal("应拒绝无效轴心、时间、身份或模式")
		}
	}
	track := makeTrack()
	delete(track, "interpolation")
	keys := []any{}
	for index := 0; index < 4097; index++ {
		keys = append(keys, map[string]any{"time": float64(index), "degrees": []any{0, index, 0}})
	}
	track["keys"] = keys
	summary, err := cloudAgentDirectorRotationSummary(track)
	if err != nil || len(creationMaps(summary["keys"])) != 4096 || summary["truncated"] != true || summary["keyCount"] != 4097 {
		t.Fatal("较大原生逐轴轨道应有界返回并说明截断", err)
	}
}
