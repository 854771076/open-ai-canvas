package app

import (
	"fmt"
	"testing"
)

func TestCloudAgentDirectorLiftFramesAreAtomicAndPreserveOtherTracks(t *testing.T) {
	scene, _, entity := directorWorldActorFixture(t)
	actor := previsMapSafe(entity["worldActor"])
	actor["lift"] = map[string]any{"value": 0.0, "keys": []map[string]any{{"id": "a", "time": 0.0, "value": 0.0}, {"id": "c", "time": 2.0, "value": 0.0}}}
	beforeProfile, beforeBones := creationHash(actor["profile"]), creationHash(actor["skeletalAnimation"])
	id := "离地[第二帧]/🎬"
	op := cloudAgentPrevisPatchOperation{Type: "actor_lift_keyframe_upsert", ID: "repro-box-1", KeyframeID: &id, Time: float64Ptr(1), Lift: float64Ptr(2.5), Easing: "step"}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
		t.Fatal(err)
	}
	lift := previsMapSafe(actor["lift"])
	keys := creationMaps(lift["keys"])
	if len(keys) != 3 || keys[1]["value"] != 2.5 || keys[1]["easing"] != "hold" {
		t.Fatalf("离地帧未正确写入:%v", lift)
	}
	if creationHash(actor["profile"]) != beforeProfile || creationHash(actor["skeletalAnimation"]) != beforeBones {
		t.Fatal("离地写帧覆盖其他表演")
	}
	for _, bad := range []cloudAgentPrevisPatchOperation{
		{Type: "actor_lift_keyframe_upsert", ID: "repro-box-1", Time: float64Ptr(1), Lift: float64Ptr(-1)},
		{Type: "actor_lift_keyframe_upsert", ID: "repro-box-1", KeyframeID: stringPtr("collision"), Time: float64Ptr(1), Lift: float64Ptr(2)},
		{Type: "actor_lift_keyframe_upsert", ID: "repro-box-1", Time: float64Ptr(100), Lift: float64Ptr(2)},
		{Type: "actor_lift_keyframe_remove", ID: "repro-box-1", KeyframeID: stringPtr("missing")},
	} {
		before := creationHash(scene)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, bad, 0); err == nil {
			t.Fatal("非法写帧成功")
		}
		if creationHash(scene) != before {
			t.Fatal("失败写入污染原工程")
		}
	}
	for _, id := range []string{"a", "c", id} {
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "actor_lift_keyframe_remove", ID: "repro-box-1", KeyframeID: &id}, 0); err != nil {
			t.Fatal(err)
		}
	}
	lift = previsMapSafe(actor["lift"])
	if lift["value"] != 2.5 || len(creationMaps(lift["keys"])) != 0 {
		t.Fatal("删除末帧未冻结离地高度")
	}
	entity["locked"] = true
	before := creationHash(scene)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil {
		t.Fatal("锁定人偶可写")
	}
	if creationHash(scene) != before {
		t.Fatal("锁定失败污染工程")
	}
}

func TestCloudAgentDirectorLiftSummaryIsBounded(t *testing.T) {
	_, _, entity := directorWorldActorFixture(t)
	actor := previsMapSafe(entity["worldActor"])
	keys := []map[string]any{}
	for i := 0; i < 129; i++ {
		keys = append(keys, map[string]any{"id": fmt.Sprintf("lift-%d", i), "time": float64(i) / 10, "value": float64(i % 3)})
	}
	actor["lift"] = map[string]any{"value": 0.0, "keys": keys}
	summary, err := cloudAgentDirectorWorldActorSummary(entity)
	if err != nil {
		t.Fatal(err)
	}
	lift := previsMapSafe(summary["lift"])
	if lift["keyCount"] != 129 || lift["truncated"] != true || len(creationMaps(lift["keys"])) != 128 {
		t.Fatal("离地摘要未限制上下文大小")
	}
	actor["lift"] = nil
	if _, err = cloudAgentDirectorWorldActorSummary(entity); err == nil {
		t.Fatal("null通道未拒绝")
	}
}
