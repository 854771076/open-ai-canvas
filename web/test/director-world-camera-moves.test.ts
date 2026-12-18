import { describe, expect, test } from "bun:test";
import { entity, demoProject } from "../director-desk/src/core/model.ts";
import { worldCameraState, worldCameraSubject } from "../director-desk/src/core/world/camera-moves.ts";
import { readSceneDocument, projectForScene } from "../director-desk/src/core/scenes/sequence-project.ts";
import { PREVIS_CAMERA_TECHNIQUES } from "../src/lib/canvas/previs/previs-camera-techniques";
import { evaluatePrevisCamera } from "../src/lib/canvas/previs/previs-camera-moves";
import { createPrevisCamera, createPrevisScene } from "../src/lib/canvas/previs/previs-scene";
import type { PrevisCameraMoveSegment } from "../src/types/previs";
import { PerspectiveCamera } from "three";
import { freezeEndingCamera } from "../director-desk/src/core/cinematography/continuity.ts";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { createPrevisActor } from "../src/lib/canvas/previs/previs-scene.ts";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";

const base = { position: [0, 2, 8] as [number, number, number], target: [0, 1, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], focalLength: 35, roll: 0 };
test("世界跟拍目标保留原离地高度与动态比例，不把离地当作位置Y", () => {
    const scene = createPrevisReproScene(),
        source = createPrevisActor();
    source.keyframes = [0, 2].map((time, index) => ({ id: `lift-${index}`, time, lift: index * 2, easing: "linear", transform: { position: [index * 2, 3, 0], rotation: [0, 0, 0], scale: [1, 1.5 + index, 1] } }));
    scene.objects = [source];
    const project = migratePrevisDocument(scene).scenes[0].state,
        actor = project.entities.find((entity) => entity.id === source.id)!;
    expect(worldCameraSubject(project, actor.id, 1)!.root).toEqual([1, 5, 0]);
    expect(worldCameraSubject(project, actor.id, 1)!.height).toBeCloseTo(actor.height * 2, 10);
    expect(worldCameraSubject(project, actor.id, 1, { height: actor.height * 2, scale: [1, 2, 1] })!.root).toEqual([1, 5, 0]);
    expect(actor.path!.points[0].position[1]).toBe(3);
});
describe("V3 世界运镜轨道", () => {
    test("旧机位的语义运镜段迁入原生轨道，多镜头保存重开与随机跳播保持结果", () => {
        const scene = createPrevisReproScene();
        const source = scene.cameras[0];
        source.moves = [
            { id: "push", technique: "push_in", start: 0, duration: 2, params: { distance: 2 } },
            { id: "zoom", technique: "zoom_in", start: 0.5, duration: 1, params: { focalLength: 60 } },
            { id: "roll", technique: "roll", start: 1, duration: 2, params: { angle: 15 } },
            { id: "shake", technique: "shake", start: 0, duration: 4, params: { intensity: 0.2 } },
        ];
        scene.shots.push({ ...scene.shots[0], id: "wide-shot", name: "第二镜头", aspectRatio: "16:9", fps: 25 });
        const before = JSON.stringify(scene);
        const document = migratePrevisDocument(scene);
        for (const shot of document.scenes) {
            const project = projectForScene(document, shot.id);
            const camera = project.entities.find((item) => item.id === source.id)!;
            expect(camera.camera!.worldMoves).toEqual(source.moves);
            const initial = { position: source.transform.position, rotation: source.transform.rotation, target: source.target, focalLength: source.focalLength, roll: 0 };
            for (const time of [0, 0.7, 2.5, 4, 1, 0]) {
                expect(worldCameraState(project, camera, time, initial)).toEqual(evaluatePrevisCamera({ ...scene, activeShotId: shot.id }, source, time));
            }
            document.activeSceneId = shot.id;
            const saved = projectPrevisScene(document);
            expect(saved.cameras[0].moves).toEqual(source.moves);
            expect(
                migratePrevisDocument(saved)
                    .scenes.find((item) => item.id === shot.id)!
                    .state.entities.find((item) => item.id === source.id)!.camera!.worldMoves,
            ).toEqual(source.moves);
        }
        expect(JSON.stringify(scene)).toBe(before);
        source.moves[0].duration = 60;
        expect(() => migratePrevisDocument(scene)).toThrow("世界运镜超出戏段范围");
    });
    test("冻结最终机位后移除已烘入姿态的世界段，避免二次运动与变焦", () => {
        const value = entity("camera", "camera", "机位");
        value.camera!.worldMoves = [{ id: "zoom", technique: "zoom_in", start: 0, duration: 2 }];
        const camera = new PerspectiveCamera();
        camera.setFocalLength(70);
        freezeEndingCamera(value, camera);
        expect(value.camera!.worldMoves).toBeUndefined();
        expect(value.camera!.focal).toBeCloseTo(70, 8);
    });
    test("无主体手法使用世界引擎同一求值，保存重开保留语义段", () => {
        const project = demoProject();
        project.duration = 20;
        const camera = project.entities.find((item) => item.camera)!;
        for (const info of PREVIS_CAMERA_TECHNIQUES.filter((item) => item.subject !== "required")) {
            const move: PrevisCameraMoveSegment = { id: info.id, technique: info.id, start: 1, duration: 4 };
            camera.camera!.worldMoves = [move];
            const reopened = projectForScene(readSceneDocument(JSON.parse(JSON.stringify(readSceneDocument(project)))));
            expect(reopened.entities.find((item) => item.id === camera.id)!.camera!.worldMoves).toEqual([move]);
            const legacy = createPrevisCamera();
            Object.assign(legacy, { transform: { position: base.position, rotation: base.rotation, scale: [1, 1, 1] }, target: base.target, focalLength: 35, moves: [move] });
            for (const time of [0, 1, 2.3, 4.9, 5, 7]) expect(worldCameraState(project, camera, time, base)).toEqual(evaluatePrevisCamera(createPrevisScene(), legacy, time));
        }
    });
    test("跟拍随原生路径悬空，结束后保持终点且随机访问不依赖前帧", () => {
        const project = demoProject();
        project.duration = 20;
        const actor = entity("actor", "person", "演员");
        actor.path = {
            smooth: false,
            points: [
                { time: 0, position: [0, 2, 0] },
                { time: 4, position: [4, 6, 0] },
            ],
        };
        actor.face = "fixed";
        project.entities.push(actor);
        const camera = project.entities.find((item) => item.camera)!;
        camera.camera!.worldMoves = [{ id: "follow-native", technique: "follow", subjectId: actor.id, start: 0, duration: 4, params: { lag: 0, blend: 0, side: "behind" } }];
        const first = worldCameraState(project, camera, 1, base);
        const later = worldCameraState(project, camera, 3, base);
        expect(later.position[0] - first.position[0]).toBeCloseTo(2, 8);
        expect(later.position[1] - first.position[1]).toBeCloseTo(2, 8);
        expect(worldCameraSubject(project, actor.id, 2)!.root).toEqual([2, 4, 0]);
        expect(worldCameraState(project, camera, 1, base)).toEqual(first);
        expect(worldCameraState(project, camera, 7, base)).toEqual(worldCameraState(project, camera, 4, base));
    });
    test("非法手法、越界参数、悬空主体及绑定主体不能进入文档", () => {
        for (const move of [
            { id: "a", technique: "missing", start: 0, duration: 1 },
            { id: "a", technique: "push_in", start: 0, duration: 1, params: { distance: 1000 } },
            { id: "a", technique: "follow", subjectId: "missing", start: 0, duration: 1 },
            { id: "a", technique: "push_in", start: 0, duration: 100 },
            { id: "a", technique: "push_in", start: 0, duration: 1, url: "https://example.invalid" },
        ]) {
            const project = demoProject();
            project.entities.find((item) => item.camera)!.camera!.worldMoves = [move as PrevisCameraMoveSegment];
            expect(() => readSceneDocument(project)).toThrow("世界运镜");
        }
    });
});
