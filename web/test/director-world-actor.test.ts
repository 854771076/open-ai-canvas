import { beforeAll, afterAll, expect, test } from "bun:test";
import { Group, Euler, Quaternion, Vector3, type Object3D, type SkinnedMesh } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { buildPrevisMannequin } from "../src/lib/canvas/previs/previs-mannequin.ts";
import { PREVIS_ACTOR_ARCHETYPES, createPrevisActor, resolvePrevisActorColor, interpolatePrevisTransform } from "../src/lib/canvas/previs/previs-scene.ts";
import { PREVIS_MANNEQUIN_BONES, PREVIS_MANNEQUIN_POSES, PREVIS_MOTION_IDS, evaluatePrevisActorPose, previsHorizontalSpeed, previsTravelledDistance } from "../src/lib/canvas/previs/previs-motion.ts";
import { WorldActors } from "../director-desk/src/core/world/actors.ts";
import { assertWorldActor, worldActorHeight } from "../director-desk/src/core/world/actor-model.ts";
import { entity, type Entity } from "../director-desk/src/core/model.ts";
import { migratedWorldActor } from "../director-desk/src/integration/previs-world-actor.ts";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { modelConstructionKey } from "../director-desk/src/core/editor/scene-render-cache.ts";
import { inspectorTabsFor } from "../director-desk/src/state/inspector-tabs.ts";
import type { BoneQuaternion } from "../director-desk/src/core/resources/skeletal-animation.ts";
import { worldActorLocomotion, worldActorDistance } from "../director-desk/src/core/world/actor-locomotion.ts";
import { entityPosition, entityYaw } from "../director-desk/src/core/timeline.ts";
import { applyEntityRotation } from "../director-desk/src/core/animation/entity-rotation.ts";
import { actorLiftAt, assertActorLift } from "../director-desk/src/core/world/actor-lift.ts";
import { interpolatePrevisKeyframeLift } from "../src/lib/canvas/previs/previs-scene.ts";
import { applyPrevisActorTravel, PREVIS_TRAVEL_STYLES, evaluatePrevisTravel } from "../src/lib/canvas/previs/previs-travel.ts";
import { worldCameraSubject } from "../director-desk/src/core/world/camera-moves.ts";
import { resolvePrevisSubjectState } from "../src/lib/canvas/previs/previs-camera-moves.ts";
import { worldActorTravel, assertWorldActorTravels } from "../director-desk/src/core/world/actor-travel.ts";

let template: Object3D;
const q = (x: number, y = 0, z = 0) => new Quaternion().setFromEuler(new Euler(x, y, z)).toArray() as BoneQuaternion;
beforeAll(async () => {
    const bytes = await Bun.file(new URL("../public/previs/mannequin.glb", import.meta.url)).arrayBuffer();
    template = (await new GLTFLoader().parseAsync(bytes, "")).scene;
});
afterAll(() => {
    template?.traverse((node) => {
        const mesh = node as SkinnedMesh;
        if (mesh.isMesh) {
            mesh.geometry.dispose();
            for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
        }
        if (mesh.isSkinnedMesh) mesh.skeleton.dispose();
    });
});

const sourceActor = (patch: Partial<ReturnType<typeof createPrevisActor>>) => Object.assign(createPrevisActor(), patch);

test("八种旧位移保持实际蒙皮、离地与镜头主体，御剑几何按原权重出现且跳播不重建", async () => {
    for (const style of PREVIS_TRAVEL_STYLES) {
        const initial = sourceActor({ archetype: "child", motions: [{ id: "wave-layer", motion: "wave", start: 0.5, duration: 2, intensity: 0.7 }], boneOverrides: { head: q(0.15) } });
        initial.transform.scale = [1.1, 0.8, 1.2];
        const source = applyPrevisActorTravel(initial, { to: [5, 0, 7], start: 0.25, duration: 2.5, style: style.value });
        source.keyframes.forEach((key, index) => (key.lift = index * 0.6));
        const scene = createPrevisReproScene();
        scene.objects = [source];
        const before = JSON.stringify(source);
        const document = migratePrevisDocument(scene),
            project = document.scenes[0].state;
        const actor = project.entities.find((item) => item.id === source.id)!;
        expect(actor.worldActor!.travels).toEqual(source.travels);
        expect(actor.previs!.extra.travels).toBeUndefined();
        const key = modelConstructionKey(actor);
        const library = new WorldActors(async () => template);
        await library.prepare(project);
        const root = library.create(actor);
        const reference = buildPrevisMannequin({ template, archetype: actor.worldActor!.archetype, profile: actor.worldActor!.profile, color: actor.color, castShadow: true, receiveShadow: true });
        const outer = new Group();
        outer.add(reference.root);
        try {
            for (const time of [0, 0.249, 0.25, 0.26, 0.4, 0.875, 1.2, 1.5, 2.499, 2.749, 2.75, 2.751, 3.2, 1.2, 0]) {
                const original = interpolatePrevisTransform(source.transform, source.keyframes, time);
                root.position.copy(entityPosition(actor, time));
                root.rotation.set(actor.rotation[0], entityYaw(actor, time, project), actor.rotation[2]);
                root.scale.fromArray(actor.scale);
                applyEntityRotation(root, actor, time);
                library.sample(actor, false, time);
                root.updateMatrixWorld(true);
                outer.position.fromArray(original.position);
                outer.rotation.set(...original.rotation);
                outer.scale.fromArray(original.scale);
                const pose = evaluatePrevisActorPose(source, time);
                reference.applyPose(pose);
                outer.updateMatrixWorld(true);
                for (const bone of PREVIS_MANNEQUIN_BONES) {
                    const actual = root.getObjectByName(reference.joints[bone].name)!;
                    expect(actual.getWorldPosition(new Vector3()).distanceTo(reference.joints[bone].getWorldPosition(new Vector3()))).toBeLessThan(1e-8);
                    expect(Math.abs(actual.getWorldQuaternion(new Quaternion()).normalize().dot(reference.joints[bone].getWorldQuaternion(new Quaternion()).normalize()))).toBeCloseTo(1, 8);
                }
                const travel = evaluatePrevisTravel(source, time);
                const sword = root.getObjectByName("previs-flying-sword");
                const visible = travel?.style === "sword_fly" && travel.weight > 0.05;
                expect(Boolean(sword?.visible)).toBe(Boolean(visible));
                if (visible) expect(sword!.position.y).toBeCloseTo(Math.max(0, pose.lift) * actor.worldActor!.profile.height + Math.max(0, pose.worldLift) - 0.02, 10);
                const actualCamera = worldCameraSubject(project, actor.id, time)!;
                const expectedCamera = resolvePrevisSubjectState(source, time);
                expect(actualCamera.root).toEqual(expectedCamera.root);
                expect(actualCamera.height).toBeCloseTo(expectedCamera.height, 10);
            }
            actor.worldActor!.travels![0].height = 2;
            expect(modelConstructionKey(actor)).toBe(key);
            expect(JSON.stringify(source)).toBe(before);
            expect(projectPrevisScene(document).directorDocument).toBeTruthy();
        } finally {
            library.dispose();
            reference.dispose();
        }
    }
});
test("特殊位移跟随分割路径源时钟，御剑资源在重复跳播后只释放一次", async () => {
    const scene = createPrevisReproScene();
    const source = applyPrevisActorTravel(sourceActor({}), { to: [0, 0, 8], start: 0.25, duration: 2.5, style: "sword_fly" });
    scene.objects = [source];
    const actor = migratePrevisDocument(scene).scenes[0].state.entities[0];
    actor.path!.sections = [{ id: "retimed", start: 1, end: 6, from: 0.25, to: 2.75 }];
    expect(worldActorTravel(actor, 3.5)).toEqual(evaluatePrevisTravel(source, 1.5));
    const actors = new WorldActors(async () => template);
    await actors.prepare({ entities: [actor] });
    const root = actors.create(actor);
    actors.sample(actor, false, 3.5);
    const sword = root.getObjectByName("previs-flying-sword")!;
    const geometries = new Set(),
        materials = new Set();
    sword.traverse((node) => {
        const mesh = node as import("three").Mesh;
        if (!mesh.isMesh) return;
        geometries.add(mesh.geometry);
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material);
    });
    let geometryDisposals = 0,
        materialDisposals = 0;
    for (const geometry of geometries as Set<import("three").BufferGeometry>) geometry.addEventListener("dispose", () => geometryDisposals++);
    for (const material of materials as Set<import("three").Material>) material.addEventListener("dispose", () => materialDisposals++);
    for (let i = 0; i < 50; i++) actors.sample(actor, false, i % 2 ? 3.5 : 0);
    expect(root.getObjectByName("previs-flying-sword")).toBe(sword);
    actors.remove(actor.id);
    actors.dispose();
    expect(geometryDisposals).toBe(4);
    expect(materialDisposals).toBe(2);
    for (const invalid of [null, [null], [{ ...source.travels![0], height: -1 }], [{ ...source.travels![0], style: "unknown" }], [source.travels![0], source.travels![0]]]) expect(() => assertWorldActorTravels(invalid)).toThrow();
});
function nativeActor(source: ReturnType<typeof createPrevisActor>): Entity {
    const actor = entity("actor", "world:actor", source.name, [...source.transform.position]);
    actor.worldActor = migratedWorldActor(source)!;
    actor.height = worldActorHeight(actor.worldActor);
    actor.rotation = [...source.transform.rotation];
    actor.scale = [...source.transform.scale];
    actor.color = resolvePrevisActorColor(source.color);
    actor.face = "fixed";
    return actor;
}

test("六种世界人偶保留原始体型、配件及19个规范骨骼，保存后不恢复旧骨骼主数据", () => {
    for (const { value } of PREVIS_ACTOR_ARCHETYPES) {
        const scene = createPrevisReproScene(),
            source = sourceActor({ archetype: value, pose: "sit", actorProfile: { height: 0.9, headRatio: 1.2, shoulderWidth: 1.3, torsoRatio: 0.8, accessory: "crown" } });
        source.rig = { status: "ready", boneMap: Object.fromEntries(PREVIS_MANNEQUIN_BONES.map((bone) => [bone, bone])), animationNames: [] };
        source.boneOverrides = { head: q(0.3) };
        source.motions = [{ id: "source-wave", motion: "wave", start: 0.25, duration: 2, intensity: 0.8 }];
        source.boneTracks = [
            {
                bone: "leftUpperArm",
                keyframes: [
                    { id: "bone-a", time: 0, rotation: q(0, 0, 2.8), easing: "smooth" },
                    { id: "bone-b", time: 2, rotation: q(0, 0, -2.8) },
                ],
            },
        ];
        scene.objects = [source];
        const before = JSON.stringify(scene),
            document = migratePrevisDocument(scene),
            actor = document.scenes[0].state.entities[0];
        expect(actor.asset).toBe("world:actor");
        expect(actor.worldActor!.archetype).toBe(value);
        expect(actor.worldActor!.profile).toEqual(source.actorProfile!);
        expect(actor.worldActor!.skeletalAnimation.tracks).toHaveLength(19);
        expect(actor.worldActor!.pose).toBe("sit");
        expect(actor.worldActor!.motions).toEqual(source.motions);
        expect(actor.previs!.extra.motions).toBeUndefined();
        expect(inspectorTabsFor(actor)).toContain("pose");
        expect(actor.previs!.extra.actorProfile).toBeUndefined();
        expect(actor.previs!.extra.rig).toBeUndefined();
        expect(actor.previs!.extra.boneTracks).toBeUndefined();
        expect(migratePrevisDocument(projectPrevisScene(document)).scenes[0].state.entities[0].worldActor).toEqual(actor.worldActor);
        expect(JSON.stringify(scene)).toBe(before);
        const construction = modelConstructionKey(actor);
        actor.worldActor!.motions![0].intensity = 1.5;
        expect(source.motions[0].intensity).toBe(0.8);
        actor.worldActor!.pose = "wave";
        actor.worldActor!.skeletalAnimation.tracks.find((track) => track.id === "head")!.override = q(0.7);
        expect(modelConstructionKey(actor)).toBe(construction);
        actor.scale[1] *= 1.2;
        expect(modelConstructionKey(actor)).toBe(construction);
        actor.worldActor!.profile.headRatio = 1.4;
        expect(modelConstructionKey(actor)).not.toBe(construction);
    }
});

test("实际蒙皮在全部21种姿势与动作、重叠动作层、骨骼覆盖和往返跳播中保持原表演", async () => {
    const library = new WorldActors(async () => template);
    try {
        for (const [index, pose] of (Object.keys(PREVIS_MANNEQUIN_POSES) as Array<keyof typeof PREVIS_MANNEQUIN_POSES>).entries()) {
            const source = sourceActor({ archetype: "woman", pose });
            source.motions = [
                { id: "primary", motion: PREVIS_MOTION_IDS[index], start: 0.25, duration: 2.25, intensity: 1.3 },
                { id: "upper", motion: "talk", start: 0.5, duration: 1.5, intensity: 0.7 },
            ];
            source.transform = { position: [2, 1, -3], rotation: [0.1, 0.4, 0.2], scale: [1.1, 0.9, 0.8] };
            source.boneOverrides = { head: q(0.2, -0.1, 0.3) };
            source.boneTracks = [
                {
                    bone: "leftUpperArm",
                    keyframes: [
                        { id: "a", time: 0, rotation: q(0, 0, 2.8), easing: "smooth" },
                        { id: "b", time: 2, rotation: q(0, 0, -2.8) },
                    ],
                },
            ];
            const actor = nativeActor(source);
            await library.prepare({ entities: [actor] });
            const root = library.create(actor);
            root.position.fromArray(actor.position);
            root.rotation.set(...actor.rotation);
            const reference = buildPrevisMannequin({ template, archetype: "woman", profile: actor.worldActor!.profile, color: actor.color, castShadow: true, receiveShadow: true }),
                outer = new Group();
            outer.add(reference.root);
            outer.position.fromArray(actor.position);
            outer.rotation.set(...actor.rotation);
            outer.scale.fromArray(actor.scale);
            try {
                for (const time of [0, 0.25, 0.26, 0.5, 0.63, 1, 1.9, 2.49, 2.5, 3, 0.25]) {
                    library.sample(actor, false, time);
                    root.updateMatrixWorld(true);
                    reference.applyPose(evaluatePrevisActorPose(source, time));
                    outer.updateMatrixWorld(true);
                    for (const bone of PREVIS_MANNEQUIN_BONES) {
                        const actual = root.getObjectByName(reference.joints[bone].name)!;
                        expect(actual.getWorldPosition(new Vector3()).distanceTo(reference.joints[bone].getWorldPosition(new Vector3()))).toBeLessThan(1e-8);
                        expect(Math.abs(actual.getWorldQuaternion(new Quaternion()).normalize().dot(reference.joints[bone].getWorldQuaternion(new Quaternion()).normalize()))).toBeCloseTo(1, 8);
                    }
                    expect(root.getObjectByName("previs-mannequin")!.position.y).toBeCloseTo(reference.root.position.y, 10);
                }
                const hand = library.handFrame(actor.id, "right");
                expect(hand.position.distanceTo(reference.joints.rightHand.getWorldPosition(new Vector3()))).toBeLessThan(1e-8);
            } finally {
                reference.dispose();
                library.remove(actor.id);
            }
        }
    } finally {
        library.dispose();
    }
});

test("删除和修改体型释放每个实例自己的骨骼贴图，保留模板几何及另一演员", async () => {
    const library = new WorldActors(async () => template),
        a = nativeActor(sourceActor({ archetype: "child" })),
        b = nativeActor(sourceActor({ archetype: "monster" }));
    await library.prepare({ entities: [a, b] });
    const rootA = library.create(a),
        rootB = library.create(b),
        scene = new Group();
    scene.add(rootA, rootB);
    let textures = 0,
        geometries = 0;
    const skeletons = new Set<SkinnedMesh["skeleton"]>();
    rootA.traverse((node) => {
        const mesh = node as SkinnedMesh;
        if (mesh.isSkinnedMesh) skeletons.add(mesh.skeleton);
        if (mesh.isMesh) mesh.geometry.addEventListener("dispose", () => geometries++);
    });
    for (const skeleton of skeletons) {
        skeleton.computeBoneTexture();
        skeleton.boneTexture!.addEventListener("dispose", () => textures++);
    }
    library.remove(a.id);
    expect(textures).toBe(skeletons.size);
    expect(geometries).toBe(0);
    expect(scene.children).toEqual([rootB]);
    library.sample(b, false, 1);
    expect(rootB.getObjectByName("DEF-head")).toBeDefined();
    library.dispose();
    expect(scene.children).toHaveLength(0);
});

test("未适配表演保留原工程，外部演员文件不能静默变成标准人偶", () => {
    const scene = createPrevisReproScene();
    scene.objects = [sourceActor({ url: "/api/resources/actual-model/file", storageKey: "resource:actual-model" })];
    const before = JSON.stringify(scene);
    expect(() => migratePrevisDocument(scene)).toThrow("角色绑定或体型");
    expect(JSON.stringify(scene)).toBe(before);
    const actor = entity("actor", "world:actor", "标准人偶");
    assertWorldActor(actor);
    actor.worldActor!.profile.height = 1.6;
    expect(() => assertWorldActor(actor)).toThrow("身高");
    actor.height = worldActorHeight(actor.worldActor!);
    assertWorldActor(actor);
    actor.clips.push({ id: "unmapped", action: "walk", start: 0, end: 2, speed: 1 });
    expect(() => assertWorldActor(actor)).toThrow("表演轨道");
});

test("世界人偶位置、朝向、缩放与离地高度同步原步态，往返跳播保持实际蒙皮", async () => {
    const scene = createPrevisReproScene();
    const source = sourceActor({ archetype: "child", pose: "stand", motions: [{ id: "wave", motion: "wave", start: 0.7, duration: 2, intensity: 0.8 }] });
    source.keyframes = [
        { id: "a", time: 0.25, easing: "smooth", transform: { position: [-3, 0.2, -1], rotation: [0.1, 2.9, 0.2], scale: [1, 0.9, 1] } },
        { id: "b", time: 1.5, easing: "step", transform: { position: [-1, 0.4, 2], rotation: [-0.3, -2.8, 0.2], scale: [0.8, 1.1, 1.2] } },
        { id: "c", time: 2.5, easing: "linear", transform: { position: [1, 0.4, 2], rotation: [0.2, -2.4, -0.1], scale: [1, 1, 0.9] } },
        { id: "d", time: 4, easing: "linear", transform: { position: [3, 0.1, -1], rotation: [0.1, 1.2, 0], scale: [1.2, 0.8, 1] } },
    ];
    source.keyframes.forEach((key, index) => {
        key.lift = [0, 0.7, 1.5, 0][index];
    });
    scene.objects = [source];
    const before = JSON.stringify(scene),
        document = migratePrevisDocument(scene),
        project = document.scenes[0].state;
    const actor = project.entities.find((entity) => entity.id === source.id)!;
    expect(inspectorTabsFor(actor)).toContain("path");
    expect(actor.path!.points.map((point) => point.id)).toEqual(["a", "b", "c", "d"]);
    expect(actor.previs!.extra.keyframes).toBeUndefined();
    const library = new WorldActors(async () => template);
    await library.prepare(project);
    const root = library.create(actor);
    const reference = buildPrevisMannequin({ template, archetype: actor.worldActor!.archetype, profile: actor.worldActor!.profile, color: actor.color, castShadow: true, receiveShadow: true });
    const outer = new Group();
    outer.add(reference.root);
    try {
        for (const time of [0, 0.2, 0.25, 0.26, 0.6, 1.1, 1.49, 1.5, 1.55, 2, 2.49, 2.5, 2.51, 3, 4, 5, 0.6]) {
            const original = interpolatePrevisTransform(source.transform, source.keyframes, time),
                movement = worldActorLocomotion(actor.path, time);
            expect(movement.distance).toBeCloseTo(previsTravelledDistance(source.keyframes, time), 10);
            expect(movement.speed).toBeCloseTo(previsHorizontalSpeed(source.keyframes, time), 10);
            expect(actorLiftAt(actor.worldActor!.lift, time)).toBeCloseTo(interpolatePrevisKeyframeLift(source.keyframes, time), 10);
            root.position.copy(entityPosition(actor, time));
            root.rotation.set(actor.rotation[0], entityYaw(actor, time, project), actor.rotation[2]);
            root.scale.fromArray(actor.scale);
            applyEntityRotation(root, actor, time);
            library.sample(actor, false, time);
            root.updateMatrixWorld(true);
            outer.position.fromArray(original.position);
            outer.rotation.set(...original.rotation);
            outer.scale.fromArray(original.scale);
            reference.applyPose(evaluatePrevisActorPose(source, time));
            outer.updateMatrixWorld(true);
            expect(root.position.distanceTo(outer.position)).toBeLessThan(1e-8);
            expect(Math.abs(root.quaternion.dot(outer.quaternion))).toBeCloseTo(1, 9);
            expect(root.scale.distanceTo(outer.scale)).toBeLessThan(1e-8);
            for (const bone of PREVIS_MANNEQUIN_BONES) {
                const actual = root.getObjectByName(reference.joints[bone].name)!;
                expect(actual.getWorldPosition(new Vector3()).distanceTo(reference.joints[bone].getWorldPosition(new Vector3()))).toBeLessThan(1e-8);
                expect(Math.abs(actual.getWorldQuaternion(new Quaternion()).normalize().dot(reference.joints[bone].getWorldQuaternion(new Quaternion()).normalize()))).toBeCloseTo(1, 8);
            }
        }
        expect(JSON.stringify(scene)).toBe(before);
    } finally {
        library.dispose();
        reference.dispose();
    }
});

test("离地轨道拒绝非法高度、重复身份及无序时间；编辑高度不重建人偶", () => {
    const actor = nativeActor(sourceActor({}));
    const before = modelConstructionKey(actor);
    actor.worldActor!.lift = {
        value: 0,
        keys: [
            { id: "lift-a", time: 0, value: 0 },
            { id: "离地[第二帧]/🎬", time: 1, value: 2, easing: "hold" },
        ],
    };
    assertWorldActor(actor);
    expect(modelConstructionKey(actor)).toBe(before);
    expect(actorLiftAt(actor.worldActor!.lift, 2)).toBe(2);
    for (const value of [
        { value: -1, keys: [] },
        { value: 0, keys: [{ id: "a", time: 0, value: NaN }] },
        { value: 0, keys: [{ id: " a", time: 0, value: 1 }] },
        { value: 0, keys: [{ id: "a\n帧", time: 0, value: 1 }] },
        {
            value: 0,
            keys: [
                { id: "a", time: 1, value: 1 },
                { id: "a", time: 2, value: 2 },
            ],
        },
        {
            value: 0,
            keys: [
                { id: "a", time: 2, value: 1 },
                { id: "b", time: 1, value: 2 },
            ],
        },
    ])
        expect(() => assertActorLift(value)).toThrow();
});

test("世界人偶按分割路径的播放时钟迈步，停留和竖直高度不增加水平步数", () => {
    const path = {
        smooth: false,
        points: [
            { time: 0, position: [0, 0, 0] as [number, number, number] },
            { time: 4, position: [8, 100, 0] as [number, number, number] },
        ],
        sections: [
            { start: 2, end: 4, from: 0, to: 2 },
            { start: 5, end: 9, from: 2, to: 4 },
        ],
    };
    for (const [time, distance] of [
        [0, 0],
        [2, 0],
        [3, 2],
        [4, 4],
        [4.5, 4],
        [5, 4],
        [7, 6],
        [9, 8],
        [10, 8],
        [3, 2],
    ])
        expect(worldActorDistance(path, time)).toBeCloseTo(distance, 10);
    expect(worldActorLocomotion(path, 3).speed).toBeCloseTo(2, 10);
    expect(worldActorLocomotion(path, 4.5).speed).toBe(0);
    expect(worldActorLocomotion(path, 7).speed).toBeCloseTo(1, 10);
});
