import { expect, test } from "bun:test";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { applyPrevisMotionPath } from "../src/lib/canvas/previs/previs-motion-path.ts";
import { interpolatePrevisTransform } from "../src/lib/canvas/previs/previs-scene.ts";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { entityPosition } from "../director-desk/src/core/timeline.ts";
import type { PrevisKeyframeEasing } from "../src/types/previs.ts";

test("旧道具位置关键帧保留身份、起点缓动、高度和各戏段独立编辑", () => {
    for (const easing of ["linear", "smooth", "step"] as PrevisKeyframeEasing[]) {
        const scene = createPrevisReproScene(),
            object = scene.objects[0];
        object.keyframes = [0.5, 2, 4].map((time, index) => ({ id: `prop-key-${index}`, time, easing, transform: { position: [index * 3, index + 2, 1], rotation: [0.2, -0.3, 0.4], scale: [2, 0.5, 3] } }));
        scene.shots.push({ ...scene.shots[0], id: "other-shot" });
        const before = JSON.stringify(scene),
            document = migratePrevisDocument(scene);
        const entity = document.scenes[0].state.entities.find((item) => item.id === object.id)!;
        expect(entity.path!.points.map((point) => point.id)).toEqual(object.keyframes.map((key) => key.id));
        for (const time of [0, 0.5, 0.51, 1, 1.999, 2, 2.001, 3, 4, 5]) {
            const expected = interpolatePrevisTransform(object.transform, object.keyframes, time);
            entityPosition(entity, time)
                .toArray()
                .forEach((value, axis) => expect(value).toBeCloseTo(expected.position[axis], 10));
            entity.rotation.forEach((value, axis) => expect(value).toBeCloseTo(expected.rotation[axis], 10));
            expect(entity.scale).toEqual(expected.scale);
        }
        expect(entity.previs!.extra).not.toHaveProperty("keyframes");
        expect(entity.previs!.extra).not.toHaveProperty("motionPath");
        entity.path!.points[0].position[0] = 7;
        expect(document.scenes[1].state.entities.find((item) => item.id === object.id)!.path!.points[0].position[0]).toBe(0);
        const saved = projectPrevisScene(document),
            restored = migratePrevisDocument(saved);
        expect(saved.objects[0].keyframes).toEqual([]);
        expect(restored.scenes[0].state.entities.find((item) => item.id === object.id)!.path!.points[0].position[0]).toBe(7);
        expect(JSON.stringify(scene)).toBe(before);
    }
});

test("旧已展开模型曲线路径直接迁入，保留等待与变速而不二次采样", () => {
    const scene = createPrevisReproScene();
    scene.objects[0] = applyPrevisMotionPath(
        scene.objects[0],
        {
            points: [
                [0, 2, 0],
                [3, 4, 1],
                [6, 2, 2],
            ],
            speed: "walk",
            startDelay: 0.4,
            orientToPath: false,
            duration: 3,
            easing: "smooth",
            curve: true,
            holds: [0.2, 0.3, 0],
            speeds: [0.6, 1.7],
        },
        5,
        false,
    );
    const object = scene.objects[0];
    object.kind = "model";
    object.primitive = undefined;
    object.storageKey = "resource:path-model";
    const document = migratePrevisDocument(scene),
        entity = document.scenes[0].state.entities[0];
    expect(entity.external!.resourceId).toBe("canvas-model:path-model");
    for (let index = 0; index <= 200; index++) {
        const time = index / 40,
            expected = interpolatePrevisTransform(object.transform, object.keyframes, time);
        entityPosition(entity, time)
            .toArray()
            .forEach((value, axis) => expect(value).toBeCloseTo(expected.position[axis], 10));
    }
    expect(entity.path!.points).toHaveLength(object.keyframes.length);
});

test("无效缩放、外部演员、缺少展开及过密旧路径明确拒绝并保留原工程", () => {
    const base = createPrevisReproScene();
    base.objects[0].keyframes = [0, 2].map((time, index) => ({ id: `key-${index}`, time, transform: { ...structuredClone(base.objects[0].transform), position: [index, 1, 0] } }));
    for (const change of [
        (scene: typeof base) => {
            scene.objects[0].keyframes[1].transform.scale[0] = 0;
        },
        (scene: typeof base) => {
            scene.objects[0].kind = "actor";
            scene.objects[0].primitive = "character";
            scene.objects[0].storageKey = "resource:external-actor";
        },
        (scene: typeof base) => {
            scene.objects[0].keyframes[1].time = 0.0005;
        },
        (scene: typeof base) => {
            scene.objects[0].keyframes = [];
            scene.objects[0].motionPath = {
                points: [
                    [0, 0, 0],
                    [1, 0, 0],
                ],
                speed: "walk",
                startDelay: 0,
                orientToPath: false,
            };
        },
    ]) {
        const scene = structuredClone(base);
        change(scene);
        const before = JSON.stringify(scene);
        expect(() => migratePrevisDocument(scene)).toThrow();
        expect(JSON.stringify(scene)).toBe(before);
    }
});
