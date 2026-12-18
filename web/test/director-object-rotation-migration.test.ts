import { expect, test } from "bun:test";
import { Euler, Object3D, Quaternion } from "three";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { interpolatePrevisTransform } from "../src/lib/canvas/previs/previs-scene.ts";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { applyEntityRotation, freezeEntityRotation, retimeTransformAnimation, rotationDegreesAt } from "../director-desk/src/core/animation/entity-rotation.ts";
import { entityPosition } from "../director-desk/src/core/timeline.ts";
import { assertProject, type RotationAnimation } from "../director-desk/src/core/model.ts";
import { projectForScene } from "../director-desk/src/core/scenes/sequence-project.ts";
import { SceneRenderCache } from "../director-desk/src/core/editor/scene-render-cache.ts";

test("旧道具旋转按四元数短弧迁入，不退化成逐轴旋转；各镜头和位置独立", () => {
    for (const easing of ["linear", "smooth", "step"] as const) {
        const scene = createPrevisReproScene(),
            object = scene.objects[0];
        object.keyframes = [0.5, 2, 4].map((time, index) => ({ id: `turn-${index}`, time, easing, transform: { position: [index, 2, 1], rotation: [0.2 * index, -0.3 * index, ((170 - index * 170) * Math.PI) / 180], scale: [1, 2, 1] } }));
        scene.shots.push({ ...scene.shots[0], id: "independent" });
        const before = JSON.stringify(scene),
            document = migratePrevisDocument(scene);
        const entity = document.scenes[0].state.entities[0];
        expect(entity.rotationAnimation!.interpolation).toBe("quaternion");
        expect(entity.rotationAnimation!.keys.map((key) => key.id)).toEqual(object.keyframes.map((key) => key.id));
        for (const time of [0, 0.5, 0.501, 1, 1.999, 2, 2.001, 3, 4, 5]) {
            const expected = interpolatePrevisTransform(object.transform, object.keyframes, time);
            const actual = new Object3D();
            actual.position.copy(entityPosition(entity, time));
            actual.rotation.set(...entity.rotation);
            actual.scale.set(...entity.scale);
            applyEntityRotation(actual, entity, time);
            expect(Math.abs(actual.quaternion.dot(new Quaternion().setFromEuler(new Euler(...expected.rotation))))).toBeCloseTo(1, 10);
            actual.position.toArray().forEach((value, axis) => expect(value).toBeCloseTo(expected.position[axis], 10));
        }
        const path = JSON.stringify(entity.path);
        entity.rotationAnimation!.keys[0].degrees[2] = 120;
        expect(JSON.stringify(entity.path)).toBe(path);
        expect(document.scenes[1].state.entities[0].rotationAnimation!.keys[0].degrees[2]).toBeCloseTo(170, 10);
        expect(migratePrevisDocument(projectPrevisScene(document)).scenes[0].state.entities[0].rotationAnimation).toEqual(entity.rotationAnimation);
        expect(JSON.stringify(scene)).toBe(before);
    }
});

test("原生逐轴多圈旋转保持原语义；短弧重定时保留帧身份", () => {
    const native: RotationAnimation = {
        pivot: [0, 0, 0],
        keys: [
            { time: 0, degrees: [0, 0, 0] },
            { time: 2, degrees: [0, 720, 0] },
        ],
    };
    expect(rotationDegreesAt(native, 1)).toEqual([0, 360, 0]);
    const quaternion: RotationAnimation = {
        ...native,
        interpolation: "quaternion",
        keys: [
            { id: "start", time: 0, degrees: [0, 0, 170] },
            { id: "end", time: 2, degrees: [0, 0, -170] },
        ],
    };
    const sampled = new Quaternion().setFromEuler(new Euler(...rotationDegreesAt(quaternion, 1).map((value) => (value * Math.PI) / 180)));
    expect(Math.abs(sampled.dot(new Quaternion().setFromEuler(new Euler(0, 0, Math.PI))))).toBeCloseTo(1, 10);
    const retimed = retimeTransformAnimation(quaternion, 0.5, 24);
    expect(retimed.interpolation).toBe("quaternion");
    expect(retimed.keys.map((key) => key.id)).toEqual(["start", "end"]);
    expect(rotationDegreesAt(retimed, 1.5)).toEqual(rotationDegreesAt(quaternion, 1));
});

test("冻结短弧旋转保留当前姿态与非零轴心造成的位置偏移，不丢路径", () => {
    const document = migratePrevisDocument(createPrevisReproScene());
    const entity = document.scenes[0].state.entities[0];
    entity.path = {
        smooth: false,
        points: [
            { time: 0, position: [0, 1, 0] },
            { time: 2, position: [4, 1, 0] },
        ],
    };
    entity.rotation = [0.1, 0.2, 0.3];
    entity.rotationAnimation = {
        interpolation: "quaternion",
        pivot: [1, 0, 0],
        keys: [
            { id: "a", time: 0, degrees: [0, 0, 30] },
            { id: "b", time: 2, degrees: [0, 40, 90] },
        ],
    };
    const actual = new Object3D();
    actual.position.copy(entityPosition(entity, 1));
    actual.rotation.set(...entity.rotation);
    actual.scale.set(...entity.scale);
    applyEntityRotation(actual, entity, 1);
    const ids = entity.path.points.map((point) => point.time);
    freezeEntityRotation(entity, 1);
    expect(entity.rotationAnimation).toBeUndefined();
    expect(Math.abs(new Quaternion().setFromEuler(new Euler(...entity.rotation)).dot(actual.quaternion))).toBeCloseTo(1, 10);
    entityPosition(entity, 1)
        .toArray()
        .forEach((value, axis) => expect(value).toBeCloseTo(actual.position.getComponent(axis), 10));
    expect(entity.path!.points.map((point) => point.time)).toEqual(ids);
    assertProject(projectForScene(document));
});

test("旋转帧与轴心编辑不让场景缓存重建模型", () => {
    const document = migratePrevisDocument(createPrevisReproScene()),
        entities = document.scenes[0].state.entities;
    const prop = entities[0],
        cache = new SceneRenderCache();
    const initial = cache.reconcile(entities, []);
    initial.commit();
    prop.rotationAnimation = { interpolation: "quaternion", pivot: [0, 0, 0], keys: [{ id: "one", time: 0, degrees: [0, 0, 30] }] };
    const next = cache.reconcile(
        entities,
        entities.map((entity) => entity.id),
    );
    expect(next.added).toHaveLength(0);
    expect(next.removed).toHaveLength(0);
    assertProject(projectForScene(document));
    prop.rotationAnimation.keys[0].id = "";
    expect(() => assertProject(projectForScene(document))).toThrow("旋转关键帧标识");
});
