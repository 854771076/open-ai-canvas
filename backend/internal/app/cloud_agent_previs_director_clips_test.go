package app

import (
	"math"
	"testing"
)

func directorClipFixture(t *testing.T) (map[string]any, map[string]any, map[string]any) {
	t.Helper()
	scene := directorAgentFixture(t)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_add", ID: "clip-actor", Kind: "actor"}, 0); err != nil {
		t.Fatal(err)
	}
	_, state, _ := cloudAgentPrevisDirectorContext(scene)
	actor := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "clip-actor")
	return scene, state, actor
}

func TestCloudAgentDirectorClipSplitKeepsSamplingOffsetsAndActor(t *testing.T) {
	scene, state, actor := directorClipFixture(t)
	add := cloudAgentPrevisPatchOperation{Type: "director_clip_add", ID: "clip-actor", Action: "wave", KeyframeID: previsStringPtr("wave-source"), Duration: float64Ptr(4), Speed: float64Ptr(1.5)}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, add, 0); err != nil {
		t.Fatal(err)
	}
	split := cloudAgentPrevisPatchOperation{Type: "director_clip_split", ID: "clip-actor", KeyframeID: previsStringPtr("wave-source"), NewKeyframeID: previsStringPtr("wave-right"), Time: float64Ptr(1)}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, split, 0); err != nil {
		t.Fatal(err)
	}
	clips := creationMaps(actor["clips"])
	if len(clips) != 2 || numberValue(clips[0]["end"], 0) != 1 || numberValue(clips[1]["offset"], 0) != 1.5 || numberValue(clips[1]["progressOffset"], 0) != 1 || numberValue(clips[1]["sourceDuration"], 0) != 4 {
		t.Fatalf("分割不能重置采样相位或动作进度：%#v", clips)
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "director_clip_remove", ID: "clip-actor", KeyframeID: previsStringPtr("wave-right")}, 0); err != nil {
		t.Fatal(err)
	}
	if cloudAgentPrevisFindByID(creationMaps(state["entities"]), "clip-actor") == nil || len(creationMaps(actor["clips"])) != 1 {
		t.Fatal("删除动作片段不能删人物或其他片段")
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "director_clip_remove", ID: "clip-actor", KeyframeID: previsStringPtr("wave-right")}, 0); err == nil {
		t.Fatal("重复删除必须报告片段已不存在，不能降级为实体删除")
	}
}

func TestCloudAgentDirectorClipEditRejectsInvalidRangeOverlapAndLock(t *testing.T) {
	for _, op := range []cloudAgentPrevisPatchOperation{
		{Type: "director_clip_add", Action: "wave", Time: float64Ptr(-1)},
		{Type: "director_clip_add", Action: "wave", Duration: float64Ptr(0)},
		{Type: "director_clip_add", Action: "wave", Duration: float64Ptr(5)},
		{Type: "director_clip_add", Action: "wave", Speed: float64Ptr(0)},
		{Type: "director_clip_add", Action: "unknown"},
		{Type: "actor_motion_add", Motion: "talk"},
		{Type: "actor_motion_add", Motion: "wave", Intensity: float64Ptr(2)},
		{Type: "director_clip_update", KeyframeID: previsStringPtr("missing")},
		{Type: "director_clip_split", KeyframeID: previsStringPtr("base"), Time: float64Ptr(0)},
		{Type: "director_clip_split", KeyframeID: previsStringPtr("base"), Time: float64Ptr(math.Inf(1))},
		{Type: "director_clip_split", KeyframeID: previsStringPtr("base"), Time: float64Ptr(1), NewKeyframeID: previsStringPtr("base")},
	} {
		scene, _, actor := directorClipFixture(t)
		if op.Type != "director_clip_add" && op.Type != "actor_motion_add" {
			actor["clips"] = []any{map[string]any{"id": "base", "action": "idle", "start": 0.0, "end": 4.0, "speed": 1.0}}
		}
		op.ID = "clip-actor"
		before := creationHash(scene)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil || creationHash(scene) != before {
			t.Fatalf("非法片段操作不能改变工程：%+v，错误=%v", op, err)
		}
	}
	scene, _, actor := directorClipFixture(t)
	actor["clips"] = []any{map[string]any{"id": "base", "action": "idle", "start": 0.0, "end": 4.0, "speed": 1.0}}
	before := creationHash(scene)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "director_clip_add", ID: "clip-actor", Action: "wave", Duration: float64Ptr(1)}, 0); err == nil || creationHash(scene) != before {
		t.Fatal("重叠动作不能覆盖已有片段")
	}
	actor["locked"] = true
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "actor_motion_add", ID: "clip-actor", Motion: "wave"}, 0); err == nil {
		t.Fatal("锁定人物的动作轨道不能修改")
	}
}

func TestCloudAgentDirectorClipSupportsLongNativeSceneAt120FPS(t *testing.T) {
	scene, state, actor := directorClipFixture(t)
	state["duration"], state["fps"] = 120.0, 120
	creationMaps(scene["shots"])[0]["duration"], creationMaps(scene["shots"])[0]["fps"] = 120.0, 120
	op := cloudAgentPrevisPatchOperation{Type: "director_clip_add", ID: "clip-actor", Action: "wave", Time: float64Ptr(100), Duration: float64Ptr(1.0 / 120)}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
		t.Fatal(err)
	}
	if len(creationMaps(actor["clips"])) != 1 {
		t.Fatal("原生 120fps 的一帧片段必须可编排")
	}
	if err := cloudAgentPrevisValidateSceneTiming(cloudAgentPrevisDirectorActiveProjection(scene), true); err != nil {
		t.Fatal("V3 不能套用旧镜头的 60 秒／60fps 上限：", err)
	}
	if err := cloudAgentPrevisValidateScene(cloudAgentPrevisDirectorActiveProjection(scene)); err == nil {
		t.Fatal("不能顺便放宽旧世界引擎的时间合同")
	}
}

func TestCloudAgentDirectorClipPlansUseStableIDsAndCompleteApprovalDetails(t *testing.T) {
	clips := []map[string]any{{"id": "actor-clip-1"}, {"id": "actor-clip-3"}}
	first, err := cloudAgentPrevisDirectorNewClipID(nil, "actor", clips)
	if err != nil {
		t.Fatal(err)
	}
	second, err := cloudAgentPrevisDirectorNewClipID(nil, "actor", clips)
	if err != nil || first != second || first != "actor-clip-2" {
		t.Fatal("同一快照反复预览和执行，自动标识必须稳定且不能撞到已有片段")
	}
	details := make([]string, cloudAgentPrevisMaxOperations)
	for i := range details {
		details[i] = "需要用户核对的动作"
	}
	preview := cloudAgentPrevisMutationApprovalPreview("previs_apply_patch", "scene", "导演工程", details)
	if len(preview.Items[0].Details) != cloudAgentPrevisMaxOperations {
		t.Fatal("审批必须保留全部合法操作，不能截去第 13 项以后的修改")
	}
}

func TestCloudAgentDirectorClipRejectsCollapsedFloatingPointRange(t *testing.T) {
	scene, state, _ := directorClipFixture(t)
	state["duration"] = 1e308
	before := creationHash(scene)
	op := cloudAgentPrevisPatchOperation{Type: "director_clip_add", ID: "clip-actor", Action: "wave", Time: float64Ptr(1e300), Duration: float64Ptr(1)}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil || creationHash(scene) != before {
		t.Fatal("浮点精度导致结束等于开始时，不得写入不可加载的零时长片段")
	}
}
