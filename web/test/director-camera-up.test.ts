import { expect, test } from "bun:test";
import { Euler, PerspectiveCamera, Quaternion, Vector3 } from "three";
import { assertCameraUpRotation, cameraUpRotationAt, lookAtWithCameraUp } from "../director-desk/src/core/animation/camera-up.ts";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { entityPosition } from "../director-desk/src/core/timeline.ts";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { interpolatePrevisTransform } from "../src/lib/canvas/previs/previs-scene.ts";
import { resolvePrevisViewFraming } from "../src/lib/canvas/previs/previs-view-modes.ts";
import { freezeEndingCamera } from "../director-desk/src/core/cinematography/continuity.ts";
import type { PrevisKeyframeEasing } from "../src/types/previs.ts";

test("旧机位俯仰滚转的短弧、缓动与跳变可迁为原生取景轨道且与位置独立", () => {
    for (const easing of ["linear", "smooth", "step"] as PrevisKeyframeEasing[]) {
        const scene = createPrevisReproScene(),
            source = scene.cameras[0];
        source.keyframes = [0.5, 2, 4].map((time, index) => ({ id: `key-${index}`, time, easing, transform: { position: [4 + index * 2, 3 + index, 6], rotation: [0.4 * index, -0.7 * index, ((170 - index * 170) * Math.PI) / 180], scale: [1, 1, 1] } }));
        const document = migratePrevisDocument(scene);
        const entity = document.scenes[0].state.entities.find((item) => item.id === source.id)!;
        for (const time of [0, 0.5, 0.501, 1, 1.99, 2, 2.2, 3, 3.999, 4, 5]) {
            const expected = interpolatePrevisTransform(source.transform, source.keyframes, time);
            const rotation = cameraUpRotationAt(entity.camera!.upRotation!, time, entity.rotation);
            const actualQuaternion = new Quaternion().setFromEuler(new Euler(...rotation));
            const expectedQuaternion = new Quaternion().setFromEuler(new Euler(...expected.rotation));
            expect(Math.abs(actualQuaternion.dot(expectedQuaternion))).toBeCloseTo(1, 10);
            const framing = resolvePrevisViewFraming({ scene, mode: "camera", playhead: time })!;
            const expectedCamera = new PerspectiveCamera();
            expectedCamera.position.set(...framing.position);
            expectedCamera.up.set(...framing.up);
            expectedCamera.lookAt(...framing.target);
            const actual = new PerspectiveCamera();
            actual.position.copy(entityPosition(entity, time));
            lookAtWithCameraUp(actual, entity.camera!.target, rotation);
            expect(Math.abs(actual.quaternion.dot(expectedCamera.quaternion))).toBeCloseTo(1, 10);
        }
        const motion = JSON.stringify(entity.path);
        entity.camera!.upRotation!.keys[1].rotation[2] = 0.8;
        expect(JSON.stringify(entity.path)).toBe(motion);
        const saved = projectPrevisScene(document),
            restored = migratePrevisDocument(saved);
        expect(restored.scenes[0].state.entities.find((item) => item.id === source.id)!.camera!.upRotation!.keys[1].rotation[2]).toBe(0.8);
    }
});

test("静态荷兰角、正俯仰与焦点重合使用相同退化规则，冻结后不叠加旧取景轨道", () => {
    for (const position of [
        [0, 1, 0],
        [0, 5, 0],
        [3, 2, 4],
    ] as [number, number, number][]) {
        const scene = createPrevisReproScene(),
            source = scene.cameras[0];
        source.transform.position = position;
        source.transform.rotation = [0.2, -0.8, 0.7];
        const entity = migratePrevisDocument(scene).scenes[0].state.entities.find((item) => item.id === source.id)!;
        const framing = resolvePrevisViewFraming({ scene, mode: "camera", playhead: 0 })!;
        const actual = new PerspectiveCamera();
        actual.position.set(...position);
        lookAtWithCameraUp(actual, source.target, entity.rotation);
        const expected = new PerspectiveCamera();
        expected.position.set(...framing.position);
        expected.up.set(...framing.up);
        expected.lookAt(...framing.target);
        expect(Math.abs(actual.quaternion.dot(expected.quaternion))).toBeCloseTo(1, 10);
        expect(actual.getWorldDirection(new Vector3()).length()).toBeCloseTo(1, 10);
        freezeEndingCamera(entity, actual);
        expect(entity.camera).not.toHaveProperty("upRotation");
    }
});

test("取景轨道拒绝未知字段、重复身份、未排序时间和非法角度", () => {
    const track = { keys: [{ id: "key-a", time: 0, rotation: [0, 0, 0] }] };
    expect(() => assertCameraUpRotation(track)).not.toThrow();
    for (const invalid of [{ ...track, base: [0, 0, 0] }, { keys: [...track.keys, track.keys[0]] }, { keys: [{ ...track.keys[0], rotation: [NaN, 0, 0] }] }, { keys: [{ ...track.keys[0], easing: "ease_in" }] }])
        expect(() => assertCameraUpRotation(invalid)).toThrow();
});
