package app

import (
	"math"
	"strings"
	"testing"
)

func TestCloudAgentDirectorActorTravelSourceEdit(t *testing.T) {
	for _, style := range cloudAgentPrevisTravelStyles {
		t.Run(style, func(t *testing.T) {
			scene, state, entity := directorWorldActorFixture(t)
			delete(entity, "rotationAnimation")
			entity["face"] = "fixed"
			entity["path"] = map[string]any{"smooth": true, "interpolation": "continuous", "points": []any{
				map[string]any{"id": "keep-before", "time": 0.0, "position": []any{0, 0, 0}},
				map[string]any{"id": "replace", "time": 2.0, "position": []any{1, 0, 2}},
				map[string]any{"id": "keep-after", "time": 4.0, "position": []any{0, 0, 4}},
				map[string]any{"id": "keep-last", "time": 5.0, "position": []any{0, 0, 5}},
			}, "sections": []any{map[string]any{"start": 0.0, "end": 2.5, "from": 0.0, "to": 5.0}, map[string]any{"start": 2.5, "end": 5.0, "from": 0.0, "to": 5.0}}}
			state["blocking"] = map[string]any{"markers": []any{map[string]any{"id": "from", "label": "A", "position": []any{2, 9, 1}}, map[string]any{"id": "to", "label": "B", "position": []any{8, 7, 6}}}, "paths": []any{}}
			sections := creationHash(previsMapSafe(entity["path"])["sections"])
			bones := creationHash(previsMapSafe(entity["worldActor"])["skeletalAnimation"])
			other := creationHash(creationMaps(previsMapSafe(scene["directorDocument"])["scenes"])[1])
			preview, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "actor_travel", ID: "repro-box-1", FromMarker: stringPtr("a"), ToMarker: stringPtr("B"), TravelStyle: style, Time: float64Ptr(1), Duration: float64Ptr(2)}, 0)
			if err != nil {
				t.Fatal(err)
			}
			path := previsMapSafe(entity["path"])
			points := creationMaps(path["points"])
			if len(points) != 5 || points[0]["id"] != "keep-before" || points[3]["id"] != "keep-after" || points[4]["id"] != "keep-last" || path["interpolation"] != "continuous" || creationHash(path["sections"]) != sections {
				t.Fatal("区间编辑破坏其他源点、连贯曲线或分割映射")
			}
			if !strings.Contains(preview.Summary, "路径源 1.000–3.000秒") {
				t.Fatal("审批未明确源时间及替换范围")
			}
			actual, err := cloudAgentDirectorPathPosition(path, 1) // 播放1秒对应源2秒。
			if err != nil {
				t.Fatal(err)
			}
			want := []float64{5, 0, 3.5}
			if style == "teleport" {
				want = []float64{2, 0, 1}
			}
			for axis := range want {
				if math.Abs(actual[axis]-want[axis]) > 1e-8 {
					t.Fatalf("位移应为贴地直线，得到%v，期望%v", actual, want)
				}
			}
			travel := creationMaps(previsMapSafe(entity["worldActor"])["travels"])[0]
			if travel["style"] != style || travel["start"] != 1.0 || travel["duration"] != 2.0 || creationHash(previsMapSafe(entity["worldActor"])["skeletalAnimation"]) != bones || creationHash(creationMaps(previsMapSafe(scene["directorDocument"])["scenes"])[1]) != other {
				t.Fatal("位移姿态、骨骼或其他戏段发生错误写入")
			}
		})
	}
}

func TestCloudAgentDirectorActorTravelPreservesIndependentRotation(t *testing.T) {
	scene, _, entity := directorWorldActorFixture(t)
	entity["rotationAnimation"] = map[string]any{"interpolation": "quaternion", "pivot": []any{0, 0, 0}, "keys": []any{map[string]any{"id": "rotation", "time": 0.0, "degrees": []any{0, 90, 0}}}}
	op := cloudAgentPrevisPatchOperation{Type: "actor_travel", ID: "repro-box-1", Time: float64Ptr(1), Duration: float64Ptr(2), PathPoints: [][]float64{{0, 8, 0}, {0, 5, 6}}, TravelStyle: "fly", Height: float64Ptr(4)}
	before := creationHash(scene)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil || creationHash(scene) != before {
		t.Fatal("独立朝向冲突未原子拒绝")
	}
	op.OrientToPath = boolPtr(false)
	rotation := creationHash(entity["rotationAnimation"])
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
		t.Fatal(err)
	}
	if creationHash(entity["rotationAnimation"]) != rotation || creationMaps(previsMapSafe(entity["worldActor"])["travels"])[0]["height"] != 4.0 {
		t.Fatal("覆盖独立朝向或忽略飞行高度")
	}
	for _, invalid := range []cloudAgentPrevisPatchOperation{
		{Type: "actor_travel", ID: "repro-box-1", OrientToPath: boolPtr(false), ToMarker: stringPtr("missing")},
		{Type: "actor_travel", ID: "repro-box-1", OrientToPath: boolPtr(false), PathPoints: [][]float64{{0, 0, 1}}, Time: float64Ptr(4), Duration: float64Ptr(2)},
		{Type: "actor_travel", ID: "repro-box-1", OrientToPath: boolPtr(false), PathPoints: [][]float64{{0, 0, 1}}, Height: float64Ptr(51)},
		{Type: "actor_travel", ID: "repro-box-1", OrientToPath: boolPtr(false), PathPoints: [][]float64{{0, 0, 1}}, Time: float64Ptr(math.NaN())},
	} {
		before := creationHash(scene)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, invalid, 0); err == nil || creationHash(scene) != before {
			t.Fatal("无效位移未原子拒绝")
		}
	}
}

func TestCloudAgentDirectorActorTravelKeepsPreciseSourceSeconds(t *testing.T) {
	scene, _, entity := directorWorldActorFixture(t)
	delete(entity, "rotationAnimation")
	entity["face"] = "fixed"
	entity["path"] = map[string]any{"smooth": false, "points": []any{
		map[string]any{"id": "start", "time": 0.0, "position": []any{0, 0, 0}},
		map[string]any{"id": "near-before", "time": .1231, "position": []any{0, 0, 1}},
		map[string]any{"id": "end", "time": 4.0, "position": []any{0, 0, 4}},
	}}
	start, duration := .123456, 1.234567
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "actor_travel", ID: "repro-box-1", Time: &start, Duration: &duration, PathPoints: [][]float64{{0, 0, 10}}, TravelStyle: "fly"}, 0); err != nil {
		t.Fatal(err)
	}
	points := creationMaps(previsMapSafe(entity["path"])["points"])
	if len(points) != 5 || points[1]["id"] != "near-before" || points[2]["time"] != start || points[3]["time"] != start+duration {
		t.Fatal("源时间被旧毫秒舍入，或删除了区间前的相邻帧")
	}
	travel := creationMaps(previsMapSafe(entity["worldActor"])["travels"])[0]
	if travel["start"] != start || travel["duration"] != duration {
		t.Fatal("源位置与姿态时钟未对齐")
	}
	points[0]["heading"] = nil
	before := creationHash(scene)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "actor_travel", ID: "repro-box-1", Time: &start, Duration: &duration, PathPoints: [][]float64{{0, 0, 3}}}, 0); err == nil || creationHash(scene) != before {
		t.Fatal("不完整的既有朝向轨道必须原子拒绝")
	}
	points[0]["heading"] = 0.0
	points[2]["segmentEasing"] = nil
	before = creationHash(scene)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "actor_travel", ID: "repro-box-1", Time: &start, Duration: &duration, PathPoints: [][]float64{{0, 0, 3}}}, 0); err == nil || creationHash(scene) != before {
		t.Fatal("null直线出段缓动必须原子拒绝")
	}
}
