import { expect, test } from "bun:test";
import { Object3D } from "three";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { interpolatePrevisTransform } from "../src/lib/canvas/previs/previs-scene.ts";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { assertProject } from "../director-desk/src/core/model.ts";
import { projectForScene } from "../director-desk/src/core/scenes/sequence-project.ts";
import { entityPosition } from "../director-desk/src/core/timeline.ts";
import { applyEntityRotation } from "../director-desk/src/core/animation/entity-rotation.ts";
import { entityScaleAt, freezeEntityScale, setEntityScaleAt } from "../director-desk/src/core/animation/entity-scale.ts";
import { retimeTransformAnimation } from "../director-desk/src/core/animation/entity-rotation.ts";
import { SceneRenderCache } from "../director-desk/src/core/editor/scene-render-cache.ts";
import { applyBatchEdits } from "../director-desk/src/state/batch-edits.ts";

test("旧对象缩放独立迁入，保持起点缓动、夹持、随机跳播和稳定身份", () => {
    for (const easing of ["linear", "smooth", "step"] as const) {
        const scene = createPrevisReproScene(),
            object = scene.objects[0];
        object.keyframes = [0.5, 2, 4].map((time, index) => ({ id: `size-${index}`, time, easing, transform: { position: [index, 2, 1], rotation: [0.2 * index, 0.3, 0.4], scale: [0.4 + index * 0.3, 1 + index * 0.2, 2 - index * 0.4] } }));
        scene.shots.push({ ...scene.shots[0], id: "independent" });
        const original = JSON.stringify(scene),
            document = migratePrevisDocument(scene),
            entity = document.scenes[0].state.entities[0];
        expect(entity.scaleAnimation!.keys.map((key) => key.id)).toEqual(object.keyframes.map((key) => key.id));
        for (const time of [0, 0.5, 0.501, 1, 1.999, 2, 3, 4, 5, 1.25]) {
            const expected = interpolatePrevisTransform(object.transform, object.keyframes, time);
            entityScaleAt(entity, time).forEach((value, axis) => expect(value).toBeCloseTo(expected.scale[axis], 10));
            const root = new Object3D();
            root.position.copy(entityPosition(entity, time));
            root.rotation.set(...entity.rotation);
            root.scale.set(...entity.scale);
            applyEntityRotation(root, entity, time);
            root.scale.toArray().forEach((value, axis) => expect(value).toBeCloseTo(expected.scale[axis], 10));
        }
        entity.scaleAnimation!.keys[0].scale[0] = 0.7;
        expect(document.scenes[1].state.entities[0].scaleAnimation!.keys[0].scale[0]).toBe(0.4);
        expect(migratePrevisDocument(projectPrevisScene(document)).scenes[0].state.entities[0].scaleAnimation).toEqual(entity.scaleAnimation);
        expect(JSON.stringify(scene)).toBe(original);
    }
});

test("缩放冻结保留当前值、位置和旋转轨道；编辑缩放帧不重建模型", () => {
    const document = migratePrevisDocument(createPrevisReproScene()),
        project = projectForScene(document),
        entity = project.entities[0];
    entity.scaleAnimation = {
        keys: [
            { id: "a", time: 0, scale: [1, 2, 3] },
            { id: "b", time: 2, scale: [2, 3, 4] },
        ],
    };
    const cache = new SceneRenderCache();
    cache.reconcile(project.entities, []).commit();
    const before = JSON.stringify({ path: entity.path, rotation: entity.rotationAnimation });
    entity.scaleAnimation.keys[1].scale[0] = 3;
    expect(
        cache.reconcile(
            project.entities,
            project.entities.map((item) => item.id),
        ).removed,
    ).toHaveLength(0);
    const value = entityScaleAt(entity, 1);
    freezeEntityScale(entity, 1);
    expect(entity.scale).toEqual(value);
    expect(entity.scaleAnimation).toBeUndefined();
    expect(JSON.stringify({ path: entity.path, rotation: entity.rotationAnimation })).toBe(before);
    assertProject(project);
    entity.scaleAnimation = { keys: [{ id: "bad", time: 0, scale: [0, 1, 1] }] };
    expect(() => assertProject(project)).toThrow("缩放");
});

test("属性整体缩放和时间线重定时保留身份、缓动及其他通道", () => {
    const entity = migratePrevisDocument(createPrevisReproScene()).scenes[0].state.entities[0];
    entity.scaleAnimation = {
        keys: [
            { id: "a", time: 0.5, scale: [1, 2, 3], easing: "smooth" },
            { id: "b", time: 2, scale: [2, 3, 4] },
        ],
    };
    const sampled = entityScaleAt(entity, 1),
        original = structuredClone(entity.scaleAnimation),
        path = JSON.stringify(entity.path);
    setEntityScaleAt(entity, 1, [sampled[0] * 2, sampled[1], sampled[2]]);
    entity.scaleAnimation.keys[0].scale.forEach((value, axis) => expect(value).toBeCloseTo([2, 2, 3][axis], 12));
    entity.scaleAnimation.keys[1].scale.forEach((value, axis) => expect(value).toBeCloseTo([4, 3, 4][axis], 12));
    expect(entity.scaleAnimation.keys.map((key) => key.id)).toEqual(["a", "b"]);
    expect(entity.scaleAnimation.keys[0].easing).toBe("smooth");
    expect(JSON.stringify(entity.path)).toBe(path);
    const retimed = retimeTransformAnimation(original, 0.5, 24);
    expect(retimed.keys.map((key) => key.time)).toEqual([1, 2.5]);
    expect(retimed.keys.map((key) => key.id)).toEqual(["a", "b"]);
    entity.scaleAnimation = retimed;
    entityScaleAt(entity, 1.5).forEach((value, axis) => expect(value).toBeCloseTo(sampled[axis], 10));
});

test("原生批量静态比例编辑不能静默覆盖或旁路动画", () => {
    const document = migratePrevisDocument(createPrevisReproScene()),
        project = projectForScene(document),
        entity = project.entities[0];
    entity.scaleAnimation = { keys: [{ id: "a", time: 0, scale: [1, 2, 3] }] };
    const before = JSON.stringify(entity);
    expect(() => applyBatchEdits(project, [{ operation: "set_entity", entityId: entity.id, patch: { scale: [2, 2, 2] } }])).toThrow("缩放关键帧");
    expect(JSON.stringify(entity)).toBe(before);
});

test("有限正比例插值不因极小值下溢为零", () => {
    const entity = migratePrevisDocument(createPrevisReproScene()).scenes[0].state.entities[0];
    entity.scaleAnimation = {
        keys: [
            { id: "a", time: 0, scale: [Number.MIN_VALUE, Number.MAX_VALUE, 1] },
            { id: "b", time: 2, scale: [Number.MIN_VALUE, 1, Number.MAX_VALUE] },
        ],
    };
    for (const time of [0, 0.01, 1, 1.99, 2]) expect(entityScaleAt(entity, time).every((value) => Number.isFinite(value) && value > 0)).toBe(true);
});
