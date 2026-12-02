package app

import (
	"encoding/json"
	"math"
	"os"
	"testing"
)

func TestCloudAgentDirectorScaleKeyframes(t *testing.T) {
	scene := directorAgentFixture(t)
	_, state, _ := cloudAgentPrevisDirectorContext(scene)
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	entity["rotationAnimation"] = map[string]any{"interpolation": "quaternion", "pivot": []any{1, .5, -.3}, "keys": []any{map[string]any{"id": "rotation", "time": 0.0, "degrees": []any{20, 40, 70}}}}
	apply := func(operation cloudAgentPrevisPatchOperation) {
		t.Helper()
		operation.ID = "repro-box-1"
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err != nil {
			t.Fatal(err)
		}
	}
	before := creationHash(entity["rotationAnimation"])
	apply(cloudAgentPrevisPatchOperation{Type: "object_keyframe_upsert", KeyframeChannel: "scale", KeyframeID: previsStringPtr("a"), Time: float64Ptr(0), Scale: &[]float64{.8, 1.2, 1}, Easing: "smooth"})
	apply(cloudAgentPrevisPatchOperation{Type: "object_keyframe_upsert", KeyframeID: previsStringPtr("b"), Time: float64Ptr(4), Scale: &[]float64{1.5, .5, 2}})
	if creationHash(entity["rotationAnimation"]) != before {
		t.Fatal("缩放写帧不能改写旋转")
	}
	expected, _ := cloudAgentDirectorObjectScaleAt(entity, 1.5)
	apply(cloudAgentPrevisPatchOperation{Type: "object_keyframe_upsert", KeyframeChannel: "scale", KeyframeID: previsStringPtr("sample"), Time: float64Ptr(1.5)})
	sampled, _ := cloudAgentPrevisNumberVec3(cloudAgentPrevisFindByID(creationMaps(previsMapSafe(entity["scaleAnimation"])["keys"]), "sample")["scale"])
	for i := range sampled {
		if math.Abs(sampled[i]-expected[i]) > 1e-12 {
			t.Fatal("未给比例应采样当前轨道")
		}
	}
	position := []float64{7, 8, 9}
	rotation := []float64{.2, .3, 1}
	scale := []float64{2, 3, 4}
	apply(cloudAgentPrevisPatchOperation{Type: "object_keyframe_upsert", KeyframeID: previsStringPtr("combined"), Time: float64Ptr(2), Position: &position, Rotation: &rotation, Scale: &scale})
	actual, q, err := cloudAgentDirectorObjectFrameAt(entity, 2)
	if err != nil {
		t.Fatal(err)
	}
	for i := range actual {
		if math.Abs(actual[i]-position[i]) > 1e-10 {
			t.Fatal("组合比例未进入轴心位置补偿")
		}
	}
	query, _ := cloudAgentDirectorObjectScaleAt(entity, 2)
	for i := range query {
		if query[i] != scale[i] {
			t.Fatal("组合比例未写入")
		}
	}
	expectedQ := cloudAgentDirectorQuaternion(rotation)
	dot := 0.0
	for i := range q {
		dot += q[i] * expectedQ[i]
	}
	if math.Abs(dot) < 1-1e-10 {
		t.Fatal("组合朝向丢失")
	}
	for _, operation := range []cloudAgentPrevisPatchOperation{
		{Type: "object_keyframe_upsert", KeyframeChannel: "scale", KeyframeID: previsStringPtr("a"), Time: float64Ptr(4), Scale: &[]float64{1, 1, 1}},
		{Type: "object_keyframe_upsert", KeyframeChannel: "rotation", Time: float64Ptr(3), Scale: &[]float64{1, 1, 1}},
		{Type: "object_keyframe_upsert", Time: float64Ptr(3), Position: &[]float64{1, 2, 3}, Scale: &[]float64{0, 1, 1}},
		{Type: "object_update", Scale: &[]float64{1, 1, 1}},
	} {
		before := creationHash(scene)
		operation.ID = "repro-box-1"
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err == nil {
			t.Fatal("无效比例、冲突及静态覆盖必须拒绝")
		}
		if creationHash(scene) != before {
			t.Fatal("缩放写入失败污染工程")
		}
	}
	if path := os.Getenv("DIRECTOR_AGENT_CONTRACT_PATH"); path != "" {
		samples := []any{}
		for _, time := range []float64{0, .25, 1, 1.5, 1.75, 2, 3, 4, 5} {
			p, q, err := cloudAgentDirectorObjectFrameAt(entity, time)
			if err != nil {
				t.Fatal(err)
			}
			scale, err := cloudAgentDirectorObjectScaleAt(entity, time)
			if err != nil {
				t.Fatal(err)
			}
			samples = append(samples, map[string]any{"time": time, "position": p, "quaternion": q, "scale": scale})
		}
		raw, err := json.Marshal(map[string]any{"scene": scene, "samples": samples})
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path+".scale-keys.json", raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{"sample", "combined", "b", "a"} {
		apply(cloudAgentPrevisPatchOperation{Type: "object_keyframe_remove", KeyframeChannel: "scale", KeyframeID: &id})
	}
	if entity["scaleAnimation"] != nil {
		t.Fatal("末比例帧删除应冻结")
	}
	actualScale, _ := cloudAgentPrevisNumberVec3(entity["scale"])
	if actualScale[0] != .8 {
		t.Fatal("末比例帧冻结值错误")
	}
}

func TestCloudAgentDirectorScaleSummaryWhitelist(t *testing.T) {
	track := map[string]any{"private": "不能透传", "keys": []any{map[string]any{"id": "a", "time": 0.0, "scale": []any{1, 2, 3}, "private": "不能透传", "easing": map[string]any{"bezier": []any{.2, .3, .7, .8}}}}}
	result, err := cloudAgentDirectorScaleSummary(track)
	if err != nil {
		t.Fatal(err)
	}
	if result["private"] != nil || creationMaps(result["keys"])[0]["private"] != nil {
		t.Fatal("缩放摘要泄露未知字段")
	}
	for _, bad := range []any{0.0, -1.0, math.NaN(), math.Inf(1)} {
		creationMaps(track["keys"])[0]["scale"] = []any{bad, 1, 1}
		if _, err := cloudAgentDirectorScaleSummary(track); err == nil {
			t.Fatal("无效比例必须拒绝")
		}
	}
}
