import { expect, test } from "bun:test";
import { AnimationClip, Bone, BoxGeometry, Group, Mesh, MeshStandardMaterial, QuaternionKeyframeTrack, Quaternion, Euler } from "three";
import { adoptModel } from "../director-desk/src/core/resources/model-runtime.ts";
import { SkeletalRuntime, assertSkeletalAnimation, skeletalKeyAt, type BoneQuaternion, type SkeletalTrack } from "../director-desk/src/core/resources/skeletal-animation.ts";
import { migratedSkeletalAnimation } from "../director-desk/src/integration/previs-skeletal-animation.ts";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { interpolatePrevisBoneRotation, previsPoseBoneDeltas } from "../src/lib/canvas/previs/previs-scene.ts";
import { modelConstructionKey } from "../director-desk/src/core/editor/scene-render-cache.ts";
import { inspectorTabsFor } from "../director-desk/src/state/inspector-tabs.ts";
import { directorAnimatedModelBytes } from "./fixtures/director-animated-model.ts";
import { loadModelPackage } from "../director-desk/src/core/resources/model-loader.ts";
import { packModelFiles } from "../director-desk/src/core/resources/model-package.ts";

const q = (x: number, y = 0, z = 0) => new Quaternion().setFromEuler(new Euler(x, y, z)).toArray() as BoneQuaternion;
const near = (actual: Quaternion, expected: readonly number[]) => expect(Math.abs(actual.dot(new Quaternion().fromArray(expected)))).toBeCloseTo(1, 10);

test("模型在新帧前恢复骨骼覆盖，删除覆盖与切换文件动作不回退旧姿态", () => {
    const root = new Group(),
        bone = new Bone();
    bone.name = "ArmActual";
    root.add(bone, new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
    const source = adoptModel({ scene: root, scenes: [root], cameras: [], animations: [new AnimationClip("转动", 2, [new QuaternionKeyframeTrack("ArmActual.quaternion", [0, 2], [...q(0), ...q(0, 0, 1)])])] }, "", []);
    const instance = source.instantiate();
    const node = instance.root.getObjectByName(bone.name)!;
    try {
        instance.sampleAnimation(0, 0.5, false);
        instance.applySkeletalAnimation({ tracks: [{ id: "arm", name: bone.name, override: q(0, 0, 1.8), keys: [] }] }, 0.5, true);
        near(node.quaternion, q(0, 0, 1.8));
        instance.restoreNodeEdits();
        instance.sampleAnimation(0, 1, false);
        instance.applySkeletalAnimation(undefined, 1, true);
        expect(Math.abs(node.quaternion.dot(new Quaternion(...q(0, 0, 0.5))))).toBeCloseTo(1, 7);
        instance.restoreNodeEdits();
        instance.applySkeletalAnimation({ tracks: [{ id: "arm", name: bone.name, delta: q(0, 0, 1.2), keys: [] }] }, 1, false);
        near(node.quaternion, q(0, 0, 1.2));
        instance.restoreNodeEdits();
        instance.sampleAnimation(0, 1.5, false);
        instance.applySkeletalAnimation({ tracks: [{ id: "arm", name: bone.name, delta: q(0, 0, 1.2), keys: [] }] }, 1.5, true);
        expect(Math.abs(node.quaternion.dot(new Quaternion(...q(0, 0, 0.75))))).toBeCloseTo(1, 7);
    } finally {
        instance.dispose();
        source.dispose();
    }
});

test("亚毫秒骨骼帧按真实时间插值，接近终点时保持连续", () => {
    const keys = [
        { id: "a", time: 0, rotation: q(0) },
        { id: "b", time: 0.0005, rotation: q(1) },
    ];
    assertSkeletalAnimation({ tracks: [{ id: "arm", name: "ArmActual", keys }] });
    near(new Quaternion(...skeletalKeyAt(keys, 0.00025)!), q(0.5));
    near(new Quaternion(...skeletalKeyAt(keys, 0.0005 - 1e-9)!), q(1 - 2e-6));
    near(new Quaternion(...skeletalKeyAt(keys, 0.0005)!), q(1));
});

test("真实蒙皮GLB的原始骨骼帧叠在文件动作上，往返跳播不累积旋转", async () => {
    const source = await loadModelPackage(packModelFiles("skin.glb", [{ path: "skin.glb", bytes: directorAnimatedModelBytes(true) }]));
    const instance = source.instantiate();
    try {
        expect(source.inspection.bones.some((bone) => bone.name === "ArmActual")).toBe(true);
        const node = instance.root.getObjectByName("ArmActual")!;
        expect((node as Bone).isBone).toBe(true);
        const animation = {
            tracks: [
                {
                    id: "leftUpperArm",
                    name: "ArmActual",
                    keys: [
                        { id: "a", time: 0, rotation: q(0, 0, 0.1) },
                        { id: "b", time: 2, rotation: q(0, 0, 1.1) },
                    ],
                },
            ],
        };
        for (const time of [0, 0.5, 1, 2, 1, 0.25]) {
            instance.restoreNodeEdits();
            instance.sampleAnimation(1, time, false);
            instance.applySkeletalAnimation(animation, time, true);
            near(node.quaternion, q(0, 0, 0.1 + time * 0.5));
            expect(node.position.x).toBeCloseTo(time, 8);
            let deformed = false;
            instance.root.traverse((child) => {
                if ((child as import("three").SkinnedMesh).isSkinnedMesh) {
                    const mesh = child as import("three").SkinnedMesh;
                    mesh.skeleton.update();
                    deformed = mesh.skeleton.bones.includes(node as Bone);
                }
            });
            expect(deformed).toBe(true);
        }
        instance.restoreNodeEdits();
        near(node.quaternion, q(0));
    } finally {
        instance.dispose();
        source.dispose();
    }
});

test("原始骨骼按真实名称绑定，保留四元数轨道身份、起点缓动和独立覆盖", () => {
    const scene = createPrevisReproScene(),
        object = scene.objects[0];
    Object.assign(object, {
        kind: "model",
        storageKey: "resource:skeleton-model",
        rig: { status: "ready", boneMap: { leftUpperArm: "ArmActual", head: "HeadActual" }, animationNames: [] },
        pose: "sit",
        boneOverrides: { head: q(0.3) },
        boneTracks: [
            {
                bone: "leftUpperArm",
                keyframes: [
                    { id: "a", time: 0.5, rotation: q(0, 0, 2.8), easing: "smooth" },
                    { id: "b", time: 2, rotation: q(0, 0, -2.8) },
                ],
            },
        ],
    });
    const before = JSON.stringify(scene),
        animation = migratedSkeletalAnimation(object)!;
    expect(animation.tracks[0].name).toBe("ArmActual");
    expect(animation.tracks[0].keys[0].id).toBe("a");
    expect(animation.tracks[0].delta).toEqual(previsPoseBoneDeltas("sit").leftUpperArm!);
    expect(animation.tracks[1].override).toEqual(q(0.3));
    const document = migratePrevisDocument(scene),
        entity = document.scenes[0].state.entities[0];
    expect(entity.external!.skeletalAnimation).toEqual(animation);
    expect(inspectorTabsFor(entity)).toContain("pose");
    expect(entity.previs!.extra.boneTracks).toBeUndefined();
    expect(entity.previs!.extra.boneOverrides).toBeUndefined();
    expect(entity.previs!.extra.rig).toBeUndefined();
    const construction = modelConstructionKey(entity);
    entity.external!.skeletalAnimation!.tracks[0].keys[0].rotation = q(1);
    expect(modelConstructionKey(entity)).toBe(construction);
    expect(migratePrevisDocument(projectPrevisScene(document)).scenes[0].state.entities[0].external!.skeletalAnimation).toEqual(entity.external!.skeletalAnimation);
    expect(JSON.stringify(scene)).toBe(before);
});

test("真实骨骼随机跳播与旧短弧求值一致，文件动作、覆盖、关键帧逐层生效", () => {
    const root = new Group(),
        bone = new Bone();
    bone.name = "ArmActual";
    bone.quaternion.fromArray(q(0.2));
    root.add(bone);
    const runtime = new SkeletalRuntime(root),
        track: SkeletalTrack = { id: "leftUpperArm", name: bone.name, delta: q(0.4), override: q(0.7), keys: [] };
    const animation = { tracks: [track] };
    runtime.assertBindings(animation);
    runtime.apply(animation, 0, false);
    near(bone.quaternion, q(0.7));
    runtime.restore();
    near(bone.quaternion, q(0.2));
    delete track.override;
    runtime.apply(animation, 0, false);
    near(bone.quaternion, q(0.6));
    runtime.restore();
    bone.quaternion.fromArray(q(1));
    runtime.apply(animation, 0, true);
    near(bone.quaternion, q(1));
    track.keys = [
        { id: "a", time: 0.5, rotation: q(0, 0, 2.8), easing: "smooth" },
        { id: "b", time: 2, rotation: q(0, 0, -2.8) },
    ];
    for (const time of [0, 0.5, 0.6, 1.1, 1.8, 2, 3, 0.7]) {
        runtime.restore();
        bone.quaternion.fromArray(q(1));
        runtime.apply(animation, time, true);
        near(
            bone.quaternion,
            interpolatePrevisBoneRotation(
                q(1),
                track.keys.map((key) => ({ ...key, easing: key.easing as "smooth" })),
                time,
            ),
        );
    }
    runtime.restore();
    near(bone.quaternion, q(1));
    track.keys[0].easing = "hold";
    expect(skeletalKeyAt(track.keys, 1)).toEqual(track.keys[0].rotation);
    track.keys[0].easing = { bezier: [0.42, 0, 1, 1] };
    expect(skeletalKeyAt(track.keys, 1)).not.toEqual(skeletalKeyAt([{ ...track.keys[0], easing: "linear" }, track.keys[1]], 1));
    expect(() => runtime.assertBindings({ tracks: [{ ...track, name: "missing" }] })).toThrow("不存在");
});

test("骨骼迁移缺失绑定、重复轨道和非法四元数拒绝，不修改原工程", () => {
    const object = createPrevisReproScene().objects[0];
    Object.assign(object, { kind: "model", storageKey: "resource:model", boneOverrides: { head: q(0.3) } });
    const before = JSON.stringify(object);
    expect(() => migratedSkeletalAnimation(object)).toThrow("缺少文件绑定");
    expect(JSON.stringify(object)).toBe(before);
    const track: SkeletalTrack = { id: "head", name: "Head", keys: [{ id: "a", time: 0, rotation: q(0.3) }] };
    for (const tracks of [[track, track], [{ ...track, override: [0, 0, 0, 0] }], [{ ...track, keys: [...track.keys, ...track.keys] }]]) expect(() => assertSkeletalAnimation({ tracks })).toThrow();
});

test("延迟构建骨骼运行时使用文件静置快照，不能把已播放姿态缓存为基座", () => {
    const root = new Group(),
        bone = new Bone();
    bone.name = "Head";
    bone.quaternion.fromArray(q(1));
    root.add(bone);
    const runtime = new SkeletalRuntime(root, new Map([[bone, new Quaternion().fromArray(q(0.2))]]));
    runtime.apply({ tracks: [{ id: "head", name: "Head", delta: q(0.4), keys: [] }] }, 0, false);
    near(bone.quaternion, q(0.6));
    runtime.restore();
    near(bone.quaternion, q(1));
});
