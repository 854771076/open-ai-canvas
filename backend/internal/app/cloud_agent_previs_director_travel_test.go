package app

import (
	"strings"
	"testing"
)

func TestCloudAgentDirectorTravelPoseEditingPreservesNativePath(t *testing.T) {
	scene, state, entity := directorWorldActorFixture(t)
	entity["path"] = map[string]any{"smooth": false, "points": []any{
		map[string]any{"time": .25, "position": []any{0, 0, 0}},
		map[string]any{"time": 2.75, "position": []any{0, 0, 6}},
	}, "sections": []any{map[string]any{"start": 0.0, "end": 5.0, "from": .25, "to": 2.75}}}
	beforePath, beforeBones, beforeScale := creationHash(entity["path"]), creationHash(previsMapSafe(entity["worldActor"])["skeletalAnimation"]), creationHash(entity["scale"])
	id := "人工位移/🎬"
	add := cloudAgentPrevisPatchOperation{Type: "director_travel_add", ID: "repro-box-1", KeyframeID: &id, Time: float64Ptr(.25), Duration: float64Ptr(2.5), TravelStyle: "sword_fly", TravelHeight: float64Ptr(4)}
	preview, err := cloudAgentPrevisApplyDirectorPatch(scene, add, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(preview.Summary, "路径源 0.250–2.750 秒") || !strings.Contains(preview.Summary, "离地 4.000 米") {
		t.Fatal("审批摘要未提供可核对的时间和高度")
	}
	travel := creationMaps(previsMapSafe(entity["worldActor"])["travels"])[0]
	if travel["id"] != id || travel["style"] != "sword_fly" || travel["height"] != 4.0 {
		t.Fatalf("未写入位移主数据:%v", travel)
	}
	update := cloudAgentPrevisPatchOperation{Type: "director_travel_update", ID: "repro-box-1", KeyframeID: &id, TravelHeight: float64Ptr(6)}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, update, 0); err != nil {
		t.Fatal(err)
	}
	travel = creationMaps(previsMapSafe(entity["worldActor"])["travels"])[0]
	if travel["height"] != 6.0 || travel["start"] != .25 || travel["duration"] != 2.5 {
		t.Fatal("局部高度修改覆盖其他位移参数")
	}
	for _, invalid := range []cloudAgentPrevisPatchOperation{
		{Type: "director_travel_add", ID: "repro-box-1", Time: float64Ptr(1), Duration: float64Ptr(1), TravelStyle: "fly"},
		{Type: "director_travel_update", ID: "repro-box-1", KeyframeID: &id, Time: float64Ptr(2)},
		{Type: "director_travel_update", ID: "repro-box-1", KeyframeID: &id, TravelHeight: float64Ptr(-1)},
		{Type: "director_travel_update", ID: "repro-box-1", KeyframeID: &id, Height: float64Ptr(3)},
		{Type: "director_travel_update", ID: "repro-box-1", KeyframeID: &id},
		{Type: "director_travel_remove", ID: "repro-box-1", KeyframeID: stringPtr("missing")},
	} {
		before := creationHash(scene)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, invalid, 0); err == nil {
			t.Fatalf("接受无效编辑:%v", invalid)
		}
		if creationHash(scene) != before {
			t.Fatal("无效位移编辑留下部分写入")
		}
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "director_travel_remove", ID: "repro-box-1", KeyframeID: &id}, 0); err != nil {
		t.Fatal(err)
	}
	if len(creationMaps(previsMapSafe(entity["worldActor"])["travels"])) != 0 {
		t.Fatal("删除未生效")
	}
	if creationHash(entity["path"]) != beforePath || creationHash(previsMapSafe(entity["worldActor"])["skeletalAnimation"]) != beforeBones || creationHash(entity["scale"]) != beforeScale {
		t.Fatal("位移姿态编辑破坏其他轨道")
	}
	if state["entities"] == nil {
		t.Fatal("丢失原生场景")
	}
}

func TestCloudAgentDirectorTravelPoseAllStylesAndLockedTarget(t *testing.T) {
	for _, style := range cloudAgentPrevisTravelStyles {
		scene, _, entity := directorWorldActorFixture(t)
		add := cloudAgentPrevisPatchOperation{Type: "director_travel_add", ID: "repro-box-1", Time: float64Ptr(.25), Duration: float64Ptr(2.5), TravelStyle: style}
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, add, 0); err != nil {
			t.Fatal(err)
		}
		travel := creationMaps(previsMapSafe(entity["worldActor"])["travels"])[0]
		id := stringValue(travel["id"])
		if id == "" || travel["style"] != style {
			t.Fatal("方式或自动身份丢失")
		}
		update := cloudAgentPrevisPatchOperation{Type: "director_travel_update", ID: "repro-box-1", KeyframeID: &id, TravelHeight: float64Ptr(1000)}
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, update, 0); err != nil {
			t.Fatal(err)
		}
		if creationMaps(previsMapSafe(entity["worldActor"])["travels"])[0]["height"] != 1000.0 {
			t.Fatal("位移高度使用了旧路径50米上限")
		}
		entity["locked"] = true
		before := creationHash(scene)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, update, 0); err == nil {
			t.Fatal("允许编辑锁定人偶")
		}
		if creationHash(scene) != before {
			t.Fatal("锁定拒绝留下部分写入")
		}
	}
}

func TestCloudAgentDirectorTravelReadPreservesIdentityAndOtherEdits(t *testing.T) {
	scene, _, entity := directorWorldActorFixture(t)
	actor := previsMapSafe(entity["worldActor"])
	for _, style := range cloudAgentPrevisTravelStyles {
		actor["travels"] = []map[string]any{{"id": "位移/🎬", "style": style, "start": .25, "duration": 2.5, "height": 3.0}}
		before := creationHash(actor["travels"])
		summary, err := cloudAgentDirectorWorldActorSummary(entity)
		if err != nil {
			t.Fatal(err)
		}
		if creationHash(summary["travels"]) != before {
			t.Fatal("位移读取丢失身份或原参数")
		}
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "world_actor_update", ID: "repro-box-1", Pose: "sit"}, 0); err != nil {
			t.Fatal(err)
		}
		if creationHash(previsMapSafe(entity["worldActor"])["travels"]) != before {
			t.Fatal("修改姿势覆盖原始位移")
		}
		actor = previsMapSafe(entity["worldActor"])
	}
}

func TestCloudAgentDirectorTravelRejectsInvalidStoredData(t *testing.T) {
	for _, value := range []any{
		nil,
		[]any{nil},
		[]map[string]any{{"id": "a", "style": "fly", "start": 0, "duration": 1, "height": -1}},
		[]map[string]any{{"id": "a", "style": "unknown", "start": 0, "duration": 1}},
		[]map[string]any{{"id": "a", "style": "fly", "start": 0, "duration": 1, "secret": "not allowed"}},
		[]map[string]any{{"id": "a", "style": "fly", "start": 0, "duration": 1}, {"id": "a", "style": "run", "start": 2, "duration": 1}},
	} {
		if _, err := cloudAgentDirectorWorldTravels(value); err == nil {
			t.Fatalf("接受了非法位移:%v", value)
		}
	}
}
