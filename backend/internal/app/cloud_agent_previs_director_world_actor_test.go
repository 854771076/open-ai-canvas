package app

import (
	"fmt"
	"math"
	"testing"
)

func directorWorldActorFixture(t *testing.T) (map[string]any, map[string]any, map[string]any) {
	t.Helper()
	scene := directorAgentFixture(t)
	_, state, err := cloudAgentPrevisDirectorContext(scene)
	if err != nil {
		t.Fatal(err)
	}
	entity := cloudAgentPrevisFindByID(creationMaps(state["entities"]), "repro-box-1")
	entity["asset"], entity["kind"], entity["height"] = "world:actor", "actor", 1.83
	delete(entity, "worldAsset")
	tracks := []any{}
	for _, bone := range directorWorldActorBones {
		tracks = append(tracks, map[string]any{"id": bone, "name": bone, "keys": []any{}})
	}
	entity["worldActor"] = map[string]any{"archetype": "adult", "pose": "stand", "profile": directorWorldActorProfile("adult"), "skeletalAnimation": map[string]any{"tracks": tracks}}
	object := cloudAgentPrevisFindByID(creationMaps(scene["objects"]), "repro-box-1")
	object["kind"], object["primitive"] = "actor", "character"
	delete(object, "propId")
	delete(object, "params")
	delete(object, "variant")
	return scene, state, entity
}

func TestCloudAgentDirectorWorldActorReadAndEdit(t *testing.T) {
	for _, archetype := range []string{"adult", "child", "elderly", "man", "woman", "monster"} {
		scene, _, entity := directorWorldActorFixture(t)
		operation := cloudAgentPrevisPatchOperation{Type: "world_actor_update", ID: "repro-box-1", Archetype: archetype, Pose: "kneel_double", Params: map[string]any{"headRatio": 1.3}}
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err != nil {
			t.Fatal(err)
		}
		actor := previsMapSafe(entity["worldActor"])
		profile := previsMapSafe(actor["profile"])
		preset := directorWorldActorProfile(archetype)
		if actor["archetype"] != archetype || actor["pose"] != "kneel_double" || profile["headRatio"] != 1.3 || profile["height"] != preset["height"] || profile["accessory"] != preset["accessory"] {
			t.Fatal("世界人偶预设或局部参数丢失")
		}
		height := 1.83 * numberValue(preset["height"], 1)
		if preset["accessory"] == "horns" {
			height *= 1.06
		}
		if math.Abs(numberValue(entity["height"], 0)-height) > 1e-12 {
			t.Fatal("世界人偶高度与体型不一致")
		}
		timeline, err := cloudAgentPrevisDirectorTimeline(scene, map[string]bool{"repro-box-1": true})
		if err != nil {
			t.Fatal(err)
		}
		track := creationMaps(timeline["entities"])[0]
		if previsMapSafe(track["worldActor"])["archetype"] != archetype || len(creationMaps(previsMapSafe(track["skeletalAnimation"])["tracks"])) != 19 {
			t.Fatal("正式读取缺少原体型或规范骨架")
		}
		angles := []float64{.2, -.1, .4}
		operation = cloudAgentPrevisPatchOperation{Type: "director_bone_keyframe_upsert", ID: "repro-box-1", Bone: "leftShoulder", KeyframeID: previsStringPtr("world-shoulder"), Time: float64Ptr(.5), Rotation: &angles, Easing: "smooth"}
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err != nil {
			t.Fatal(err)
		}
		if len(creationMaps(cloudAgentPrevisFindByID(creationMaps(previsMapSafe(previsMapSafe(entity["worldActor"])["skeletalAnimation"])["tracks"]), "leftShoulder")["keys"])) != 1 {
			t.Fatal("规范肩关节未写入真实轨道")
		}
	}
}

func TestCloudAgentDirectorWorldActorRejectsUnmappedAndInvalid(t *testing.T) {
	for _, operation := range []cloudAgentPrevisPatchOperation{
		{Type: "world_actor_update", Params: map[string]any{"headRatio": 2.0}},
		{Type: "world_actor_update", Params: map[string]any{"accessory": "unknown"}},
		{Type: "world_actor_update", Params: map[string]any{"height": 1.1, "private": "never-echo"}},
		{Type: "world_actor_update", Archetype: "unknown"},
		{Type: "world_actor_update", Pose: "unknown"},
		{Type: "director_clip_add", Action: "walk"},
		{Type: "actor_motion_add", Motion: "wave", Duration: float64Ptr(3600)},
	} {
		scene, _, _ := directorWorldActorFixture(t)
		operation.ID = "repro-box-1"
		before := creationHash(scene)
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, operation, 0); err == nil {
			t.Fatalf("无效或未适配操作应拒绝：%+v", operation)
		}
		if creationHash(scene) != before {
			t.Fatal("失败操作修改了世界人偶")
		}
	}
	scene, _, entity := directorWorldActorFixture(t)
	entity["locked"] = true
	before := creationHash(scene)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "world_actor_update", ID: "repro-box-1", Pose: "wave"}, 0); err == nil {
		t.Fatal("锁定世界人偶不可编辑")
	}
	if creationHash(scene) != before {
		t.Fatal("锁定失败修改了工程")
	}
}

func TestCloudAgentDirectorWorldActorMotionLayers(t *testing.T) {
	scene, state, entity := directorWorldActorFixture(t)
	beforeSkeleton := creationHash(previsMapSafe(entity["worldActor"])["skeletalAnimation"])
	for i, motion := range []string{"jump", "talk", "wave"} {
		id := fmt.Sprintf("layer-%d", i)
		op := cloudAgentPrevisPatchOperation{Type: "actor_motion_add", ID: "repro-box-1", Motion: motion, KeyframeID: &id, Time: float64Ptr(.25), Duration: float64Ptr(1), Intensity: float64Ptr(1.4)}
		if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, i); err != nil {
			t.Fatal(err)
		}
	}
	motions := creationMaps(previsMapSafe(entity["worldActor"])["motions"])
	if len(motions) != 3 || motions[0]["motion"] != "jump" || motions[1]["motion"] != "talk" || motions[2]["motion"] != "wave" {
		t.Fatal("重叠动作的顺序或类型丢失")
	}
	if creationHash(previsMapSafe(entity["worldActor"])["skeletalAnimation"]) != beforeSkeleton {
		t.Fatal("动作覆盖了独立骨骼")
	}
	before := creationHash(scene)
	id := "layer-1"
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "actor_motion_add", ID: "repro-box-1", Motion: "talk", KeyframeID: &id}, 0); err == nil {
		t.Fatal("重复身份必须拒绝")
	}
	if creationHash(scene) != before {
		t.Fatal("失败修改了原始动作")
	}
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "actor_motion_remove", ID: "repro-box-1", KeyframeID: &id}, 0); err != nil {
		t.Fatal(err)
	}
	motions = creationMaps(previsMapSafe(entity["worldActor"])["motions"])
	if len(motions) != 2 || motions[0]["motion"] != "jump" || motions[1]["motion"] != "wave" || len(creationMaps(state["entities"])) == 0 {
		t.Fatal("删除动作改变其他表演或演员")
	}
}

func TestCloudAgentDirectorWorldActorPathEditingPreservesPerformance(t *testing.T) {
	scene, _, actor := directorWorldActorFixture(t)
	beforeActor := creationHash(actor["worldActor"])
	rotation := map[string]any{"interpolation": "quaternion", "pivot": []any{0.0, 0.0, 0.0}, "keys": []any{
		map[string]any{"id": "rotation-a", "time": 0.0, "degrees": []any{0.0, 20.0, 0.0}},
		map[string]any{"id": "rotation-b", "time": 3.0, "degrees": []any{0.0, 60.0, 0.0}},
	}}
	actor["rotationAnimation"] = rotation
	op := cloudAgentPrevisPatchOperation{Type: "object_motion_path_set", ID: "repro-box-1", PathPoints: [][]float64{{-1, 0, 0}, {1, 0, 2}}, Duration: float64Ptr(3)}
	before := creationHash(scene)
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err == nil {
		t.Fatal("独立朝向轨道不允许隐式叠加路径转向")
	}
	if creationHash(scene) != before {
		t.Fatal("朝向冲突修改了工程")
	}
	no := false
	op.OrientToPath = &no
	if _, err := cloudAgentPrevisApplyDirectorPatch(scene, op, 0); err != nil {
		t.Fatal(err)
	}
	path := previsMapSafe(actor["path"])
	position, err := cloudAgentDirectorPathPosition(path, 1.5)
	if err != nil {
		t.Fatal(err)
	}
	if math.Abs(position[0]) > 1e-8 || math.Abs(position[2]-1) > 1e-8 {
		t.Fatalf("世界人偶路径未实际生效:%v", position)
	}
	if creationHash(actor["worldActor"]) != beforeActor || creationHash(actor["rotationAnimation"]) != creationHash(rotation) {
		t.Fatal("路径写入覆盖了原表演或独立朝向")
	}
	if _, err = cloudAgentPrevisApplyDirectorPatch(scene, cloudAgentPrevisPatchOperation{Type: "object_motion_path_clear", ID: "repro-box-1", Time: float64Ptr(1.5)}, 0); err != nil {
		t.Fatal(err)
	}
	frozen, _ := cloudAgentPrevisNumberVec3(actor["position"])
	if actor["path"] != nil || math.Abs(frozen[0]) > 1e-8 || math.Abs(frozen[2]-1) > 1e-8 || creationHash(actor["worldActor"]) != beforeActor {
		t.Fatal("冻结路径没有保留当前位置或原表演")
	}
}
