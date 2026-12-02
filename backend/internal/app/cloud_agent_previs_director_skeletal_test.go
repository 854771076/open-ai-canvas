package app

import (
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"testing"
)

func directorSkeletalFixture(t *testing.T) (map[string]any, map[string]any, map[string]any) {
	t.Helper()
	scene := directorAgentFixture(t)
	_, state, err := cloudAgentPrevisDirectorContext(scene)
	if err != nil {
		t.Fatal(err)
	}
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	entity["external"] = map[string]any{"resourceId": "file-resource", "skeletalAnimation": map[string]any{"tracks": []any{map[string]any{"id": "leftUpperArm", "name": "ArmActual", "delta": []any{0.0, 0.0, 0.0, 1.0}, "private": "never-echo", "keys": []any{map[string]any{"id": "bone-a", "time": 0.0, "rotation": []any{0.0, 0.0, 0.0, 1.0}, "easing": "smooth"}}}}}}
	return scene, state, entity
}

func TestCloudAgentDirectorSkeletalReadAndEdit(t *testing.T) {
	scene, _, entity := directorSkeletalFixture(t)
	timeline, err := cloudAgentPrevisDirectorTimeline(scene, map[string]bool{"repro-box-1": true})
	if err != nil {
		t.Fatal(err)
	}
	encoded, _ := json.Marshal(timeline)
	if !strings.Contains(string(encoded), "ArmActual") || strings.Contains(string(encoded), "never-echo") {
		t.Fatal("骨骼读取没有使用白名单")
	}
	other := creationHash(creationMaps(previsMapSafe(scene["directorDocument"])["scenes"])[1])
	angles := []float64{.3, .2, -.1}
	id := "bone-b"
	operation := cloudAgentPrevisPatchOperation{Type: "director_bone_keyframe_upsert", ID: "repro-box-1", Bone: "leftUpperArm", KeyframeID: &id, Time: float64Ptr(1), Rotation: &angles, Easing: "step"}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err != nil {
		t.Fatal(err)
	}
	animation := previsMapSafe(previsMapSafe(entity["external"])["skeletalAnimation"])
	track := creationMaps(animation["tracks"])[0]
	keys := creationMaps(track["keys"])
	if len(keys) != 2 || keys[1]["id"] != id || keys[1]["easing"] != "hold" || track["name"] != "ArmActual" {
		t.Fatal("骨骼帧身份、缓动或来源丢失")
	}
	q := cloudAgentDirectorQuaternion(angles)
	actual, _ := cloudAgentSkeletalQuaternion(keys[1]["rotation"])
	for i, v := range actual {
		if math.Abs(v.(float64)-q[i]) > 1e-12 {
			t.Fatal("弧度没有换算为源骨骼局部四元数")
		}
	}
	if creationHash(creationMaps(previsMapSafe(scene["directorDocument"])["scenes"])[1]) != other {
		t.Fatal("骨骼编辑修改了其他戏段")
	}
	before := creationHash(scene)
	operation.Time = float64Ptr(0)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err == nil {
		t.Fatal("碰撞帧不能覆盖另一身份")
	}
	if creationHash(scene) != before {
		t.Fatal("失败污染骨骼数据")
	}
	operation.Type = "director_bone_override"
	operation.KeyframeID = nil
	operation.Time = nil
	operation.Easing = ""
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err == nil {
		t.Fatal("静态覆盖不能伪装编辑有帧骨骼")
	}
	operation = cloudAgentPrevisPatchOperation{Type: "director_bone_keyframe_remove", ID: "repro-box-1", Bone: "leftUpperArm", KeyframeID: &id}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err != nil {
		t.Fatal(err)
	}
	operation.KeyframeID = previsStringPtr("bone-a")
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err != nil {
		t.Fatal(err)
	}
	operation = cloudAgentPrevisPatchOperation{Type: "director_bone_override", ID: "repro-box-1", Bone: "leftUpperArm", Rotation: &angles}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err != nil {
		t.Fatal(err)
	}
	operation.Type = "director_bone_override_remove"
	operation.Rotation = nil
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err != nil {
		t.Fatal(err)
	}
	entity["locked"] = true
	before = creationHash(scene)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err == nil {
		t.Fatal("锁定模型不得修改骨骼")
	}
	if creationHash(scene) != before {
		t.Fatal("锁定失败修改了工程")
	}
}

func TestCloudAgentDirectorSkeletalInvalidQuaternion(t *testing.T) {
	for _, q := range []any{[]any{0.0, 0.0, 0.0, 0.0}, []any{0.0, 0.0, math.NaN(), 1.0}, []any{0.0, 0.0, 0.0, "1"}, []any{0.0, 0.0, 1.0}} {
		if _, err := cloudAgentSkeletalQuaternion(q); err == nil {
			t.Fatal("非法四元数必须拒绝")
		}
	}
}

func TestCloudAgentDirectorSkeletalEaseAliases(t *testing.T) {
	for input, expected := range map[string]string{"ease_in": "ease-in", "ease_out": "ease-out"} {
		scene, _, entity := directorSkeletalFixture(t)
		angles := []float64{0, 0, .3}
		operation := cloudAgentPrevisPatchOperation{Type: "director_bone_keyframe_upsert", ID: "repro-box-1", Bone: "leftUpperArm", KeyframeID: previsStringPtr("bone-a"), Time: float64Ptr(0), Rotation: &angles, Easing: input}
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err != nil {
			t.Fatal(err)
		}
		track := creationMaps(previsMapSafe(previsMapSafe(entity["external"])["skeletalAnimation"])["tracks"])[0]
		if creationMaps(track["keys"])[0]["easing"] != expected {
			t.Fatal("工具曲线没有映射原生缓动")
		}
	}
}

func TestCloudAgentDirectorSkeletalSummaryBounded(t *testing.T) {
	tracks := []any{}
	for index, count := range []int{4096, 1} {
		keys := []any{}
		for frame := 0; frame < count; frame++ {
			keys = append(keys, map[string]any{"id": fmt.Sprintf("key-%d", frame), "time": float64(frame) / 24, "rotation": []any{0.0, 0.0, 0.0, 1.0}, "private": "never-echo"})
		}
		tracks = append(tracks, map[string]any{"id": fmt.Sprintf("bone-%d", index), "name": fmt.Sprintf("Source%d", index), "keys": keys})
	}
	summary, err := cloudAgentDirectorSkeletalSummary(map[string]any{"tracks": tracks})
	if err != nil {
		t.Fatal(err)
	}
	returned := creationMaps(summary["tracks"])
	if summary["keyCount"] != 4097 || summary["truncated"] != true || len(creationAnyList(returned[0]["keys"])) != 4096 || len(creationAnyList(returned[1]["keys"])) != 0 || returned[1]["truncated"] != true {
		t.Fatal("骨骼摘要未限制4096帧或未标明截断")
	}
	raw, _ := json.Marshal(summary)
	if strings.Contains(string(raw), "never-echo") {
		t.Fatal("未知帧正文进入摘要")
	}
}
