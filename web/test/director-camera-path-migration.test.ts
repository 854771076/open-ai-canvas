import { expect, test } from "bun:test";
import type { PrevisKeyframeEasing } from "../src/types/previs.ts";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { applyPrevisMotionPath } from "../src/lib/canvas/previs/previs-motion-path.ts";
import { evaluatePrevisCamera } from "../src/lib/canvas/previs/previs-camera-moves.ts";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { entityPosition } from "../director-desk/src/core/timeline.ts";
import { projectForScene } from "../director-desk/src/core/scenes/sequence-project.ts";

test("旧机位关键帧精确保留线性、缓动和保持跳变，原生路径成为唯一运动主数据", () => {
    for (const easing of [undefined, "linear", "smooth", "step"] as (PrevisKeyframeEasing | undefined)[]) {
        const scene = createPrevisReproScene();
        const camera = scene.cameras[0];
        camera.keyframes = [0.5, 2, 4].map((time, index) => ({ id: `key-${index}`, time, easing, transform: { position: [4 + index * 2, 2 + index, 6], rotation: [0, index * 0.5, 0], scale: [1, 1, 1] } }));
        scene.shots.push({ ...scene.shots[0], id: "other", fps: 30, duration: 7 });
        const before = JSON.stringify(scene);
        const document = migratePrevisDocument(scene);
        const native = document.scenes[0].state.entities.find((item) => item.id === camera.id)!;
        for (const time of [-1, 0, 0.5, 0.51, 1, 1.99, 2, 2.01, 3, 3.99, 4, 6]) {
            const expected = evaluatePrevisCamera(scene, camera, time).position;
            entityPosition(native, time)
                .toArray()
                .forEach((value, index) => expect(value).toBeCloseTo(expected[index], 10));
        }
        expect(native.previs?.extra).not.toHaveProperty("keyframes");
        expect(native.previs?.extra).not.toHaveProperty("motionPath");
        native.path!.points[0].position[0] = 12;
        expect(document.scenes[1].state.entities.find((item) => item.id === camera.id)!.path!.points[0].position[0]).toBe(4);
        const saved = projectPrevisScene(document);
        expect(saved.cameras[0].keyframes).toEqual([]);
        expect(migratePrevisDocument(saved).scenes[0].state.entities.find((item) => item.id === camera.id)!.path!.points[0].position[0]).toBe(12);
        expect(JSON.stringify(scene)).toBe(before);
    }
});

test("旧曲线路径使用已展开的关键帧迁入，保留等待、变速、缓动与高度", () => {
    const scene = createPrevisReproScene();
    scene.cameras[0] = applyPrevisMotionPath(
        scene.cameras[0],
        {
            points: [
                [4, 2, 6],
                [6, 4, 8],
                [10, 3, 5],
            ],
            speed: "walk",
            startDelay: 0.4,
            orientToPath: true,
            duration: 3,
            easing: "smooth",
            curve: true,
            holds: [0.2, 0.3, 0],
            speeds: [0.6, 1.7],
        },
        5,
        false,
    );
    const project = projectForScene(migratePrevisDocument(scene));
    const native = project.entities.find((item) => item.id === scene.cameras[0].id)!;
    expect(native.path!.points.length).toBeGreaterThan(3);
    for (let i = 0; i <= 200; i++) {
        const time = i / 40;
        const expected = evaluatePrevisCamera(scene, scene.cameras[0], time).position;
        entityPosition(native, time)
            .toArray()
            .forEach((value, index) => expect(value).toBeCloseTo(expected[index], 8));
    }
});

test("无效或过密旧路径拒绝迁移且保留源工程", () => {
    for (const mode of ["rotation", "order", "missing", "dense"]) {
        const scene = createPrevisReproScene();
        const camera = scene.cameras[0];
        camera.keyframes = [0, 2].map((time, index) => ({ id: `key-${index}`, time, transform: structuredClone(camera.transform) }));
        if (mode === "rotation") camera.keyframes[1].transform.rotation[2] = NaN;
        if (mode === "order") camera.keyframes[1].time = 0;
        if (mode === "missing") {
            camera.keyframes = [];
            camera.motionPath = {
                points: [
                    [4, 2, 6],
                    [8, 3, 6],
                ],
                speed: "walk",
                startDelay: 0,
                orientToPath: false,
            };
        }
        if (mode === "dense") camera.keyframes[1].time = 0.0005;
        const before = JSON.stringify(scene);
        expect(() => migratePrevisDocument(scene)).toThrow("原工程未改动");
        expect(JSON.stringify(scene)).toBe(before);
    }
});
