import { describe, expect, test } from "bun:test";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { entity, outputSize } from "../director-desk/src/core/model.ts";
import { Mesh, PerspectiveCamera } from "three";
import { makeWorldAsset } from "../director-desk/src/core/world/assets.ts";
import { configureCamera } from "../director-desk/src/core/cinematography/camera-optics.ts";
import { previsVerticalFov } from "../src/lib/canvas/previs/previs-optics";
import { resolvePrevisShotCameraMove } from "../src/lib/canvas/previs/previs-camera-techniques";

describe("真实画布与 V3 工程交接", () => {
    test("旧镜头十种设计标签可迁入且不凭标签生成额外运动", () => {
        const source = createPrevisReproScene();
        const labels = ["static", "push_in", "pull_out", "pan_left", "pan_right", "tilt_up", "tilt_down", "orbit_left", "orbit_right", "handheld"] as const;
        source.shots = labels.map((cameraMove, index) => ({ ...source.shots[0], id: `shot-${index}`, name: `设计镜头${index}`, cameraMove }));
        source.activeShotId = source.shots[0].id;
        const before = structuredClone(source);
        const document = migratePrevisDocument(source);
        for (const [index, entry] of document.scenes.entries()) {
            expect(entry.previsShot?.cameraMove).toBe(labels[index]);
            const camera = entry.state.entities.find((entity) => entity.kind === "camera")!;
            expect(camera.path).toBeNull();
            expect(camera.camera?.worldMoves).toBeUndefined();
        }
        const saved = projectPrevisScene(document);
        expect(saved.shots.map((shot) => shot.cameraMove)).toEqual(labels);
        for (const shot of saved.shots) expect(resolvePrevisShotCameraMove(saved, shot)).toBe(shot.cameraMove);
        expect(migratePrevisDocument(JSON.parse(JSON.stringify(saved))).scenes.map((entry) => entry.previsShot?.cameraMove)).toEqual(labels);
        expect(source).toEqual(before);
    });
    test("设计标签与已有真实运镜段同时迁移，生成标签优先读取真实运镜", () => {
        const source = createPrevisReproScene();
        source.shots[0].cameraMove = "orbit_left";
        source.cameras[0].moves = [{ id: "real-push", technique: "push_in", start: 0, duration: 2, params: { distance: 2 } }];
        const document = migratePrevisDocument(source);
        expect(document.scenes[0].state.entities.find((entity) => entity.kind === "camera")?.camera?.worldMoves).toEqual(source.cameras[0].moves);
        const saved = projectPrevisScene(document);
        expect(saved.shots[0].cameraMove).toBe("orbit_left");
        expect(resolvePrevisShotCameraMove(saved, saved.shots[0])).toBe("push_in");
    });
    test("未知镜头设计标签仍拒绝迁移", () => {
        const source = createPrevisReproScene();
        source.shots[0].cameraMove = "unknown" as never;
        expect(() => migratePrevisDocument(source)).toThrow("镜头设计标签无效");
    });
    test("角色卡身份在原生人工编辑与刷新投影后保留，不替换演员外观", () => {
        const source = createPrevisReproScene();
        const native = migratePrevisDocument(source);
        const actor = entity("actor", "person", "主角", [0, 0, 0]);
        const binding = { characterAssetId: "hero", characterVersionId: "v1", referenceNodeId: "hero-card", characterName: "主角" };
        actor.previs = { type: "object", extra: { kind: "actor", keyframes: [], castShadow: true, receiveShadow: true, characterBinding: binding, sourceNodeId: "hero-card" } };
        native.scenes[0].state.entities.push(actor);
        const originalAsset = actor.asset;
        actor.position = [3, 0, 2];
        actor.name = "主角新站位";
        const projected = projectPrevisScene(native);
        expect(projected.objects.find((item) => item.id === actor.id)?.characterBinding).toEqual(binding);
        expect(projected.objects.find((item) => item.id === actor.id)?.sourceNodeId).toBe("hero-card");
        expect(migratePrevisDocument(projected).scenes[0].state.entities.find((item) => item.id === actor.id)?.asset).toBe(originalAsset);
    });
    test("未保存全景背景不能静默消失", () => {
        const source = createPrevisReproScene();
        source.environment = { mode: "panorama", url: "https://example.invalid/temporary" };
        expect(() => migratePrevisDocument(source)).toThrow("全景背景");
    });
    test("场景标记和参考线迁入原生调度字段，各镜头独立保留且不重复保存旧上下文", () => {
        const source = createPrevisReproScene();
        source.markers = [{ id: "marker-a", label: "A", position: [1, 2, 3] }];
        source.paths = [
            {
                id: "sketch-a",
                label: "路径1",
                points: [
                    [0, 0, 0],
                    [1, 2, 3],
                    [4, 0, 5],
                ],
            },
        ];
        source.shots.push({ ...source.shots[0], id: "other-shot", name: "另一镜头" });
        const document = migratePrevisDocument(source);
        expect(document.previs).not.toHaveProperty("markers");
        expect(document.previs).not.toHaveProperty("paths");
        expect(document.scenes[0].state.blocking).toEqual({ markers: source.markers, paths: source.paths });
        document.scenes[0].state.blocking!.markers[0].position[0] = 7;
        expect(document.scenes[1].state.blocking!.markers[0].position[0]).toBe(1);
        const projected = projectPrevisScene(document);
        expect(projected.markers![0].position[0]).toBe(7);
        expect(projected.paths).toEqual(source.paths);
    });
    test("正式全景引用迁入各戏段，保留朝向曝光与照明且不保存临时地址", () => {
        const source = createPrevisReproScene();
        source.environment = { mode: "panorama", storageKey: "resource:panorama", url: "https://example.invalid/?secret=temporary", sourceNodeId: "source-image", rotationY: 0.5, opacity: 1, exposure: -1, useAsLighting: true, lightingIntensity: 0.8 };
        const native = migratePrevisDocument(source);
        expect(JSON.stringify(native)).not.toContain("secret=temporary");
        expect(native.scenes[0].state.lighting?.panorama).toEqual({ canvasResourceId: "panorama", name: "迁入的全景背景", sourceNodeId: "source-image", rotationY: 0.5, intensity: 0.5, useAsLighting: true, lightingIntensity: 0.8 });
        const saved = projectPrevisScene(native);
        expect(saved.environment?.storageKey).toBe("resource:panorama");
        expect(saved.environment?.exposure).toBe(-1);
        native.scenes[0].state.lighting!.panorama = null;
        expect(projectPrevisScene(native).environment).toBeUndefined();
        source.environment.opacity = 0.5;
        expect(() => migratePrevisDocument(source)).toThrow("透明混合");
    });
    test("正式模型以稳定素材引用保存，临时地址不进入原生工程且共享资源去重", () => {
        const source = createPrevisReproScene();
        source.objects[0] = { ...source.objects[0], kind: "model", primitive: undefined, storageKey: "resource:model-fixture", assetId: "asset-model", url: "https://example.invalid/model.glb?temporary=secret" };
        source.objects[0].rig = { status: "unmapped", boneMap: {}, animationNames: ["资源内置动作"] };
        source.objects[0].motionClips = [{ id: "cached-animation", name: "资源内置动作", sourceAnimation: "资源内置动作", start: 0, duration: 1, playbackRate: 1, loop: true }];
        source.objects.push({ ...source.objects[0], id: "second-instance" });
        const document = migratePrevisDocument(source);
        expect(document.resources).toHaveLength(1);
        expect(document.resources[0].canvasResourceId).toBe("model-fixture");
        expect(document.resources[0].package).toBeUndefined();
        expect(JSON.stringify(document)).not.toContain("temporary=secret");
        expect(document.scenes[0].state.entities[0].external?.normalization).toBe("previs");
        const saved = projectPrevisScene(document);
        expect(saved.objects[0].storageKey).toBe("resource:model-fixture");
        expect(saved.objects[0].assetId).toBe("asset-model");
        expect(saved.objects[0].motionClips).toEqual(source.objects[0].motionClips);
        expect(migratePrevisDocument(saved).resources[0].canvasResourceId).toBe("model-fixture");
        source.objects[0].meshEditable = true;
        const metric = migratePrevisDocument(source).scenes[0].state.entities[0].external!;
        expect(metric.origin).toBe("source");
        expect(metric.normalization).toBeUndefined();
        source.objects[0].activeMotionClipId = "cached-animation";
        expect(migratePrevisDocument(source).scenes[0].state.entities[0].clips[0].native?.name).toBe("资源内置动作");
        delete source.objects[0].activeMotionClipId;
        source.objects[0].rig!.boneMap = { leftUpperArm: "LeftArm" };
        expect(migratePrevisDocument(source).scenes[0].state.entities[0].external?.skeletalAnimation?.tracks[0].name).toBe("LeftArm");
    });
    test("迁入模型实际保留投影与接收阴影开关", () => {
        const source = createPrevisReproScene();
        source.objects[0].castShadow = false;
        source.objects[0].receiveShadow = false;
        const native = migratePrevisDocument(source).scenes[0].state.entities[0];
        const model = makeWorldAsset(native);
        const meshes: Mesh[] = [];
        model.traverse((item) => {
            if (item instanceof Mesh) meshes.push(item);
        });
        expect(meshes.length).toBeGreaterThan(0);
        expect(meshes.every((item) => !item.castShadow && !item.receiveShadow)).toBe(true);
    });
    test("竖屏、方屏和宽银幕迁移后保持原机位水平取景与裁剪范围", () => {
        const camera = new PerspectiveCamera();
        for (const aspect of [9 / 16, 1, 16 / 9, 2.39]) {
            configureCamera(camera, 35, aspect, { near: 0.05, far: 500 });
            expect(camera.fov).toBeCloseTo(previsVerticalFov(35, aspect), 8);
            expect(camera.getFocalLength()).toBeCloseTo(35, 8);
            expect(camera.near).toBe(0.05);
            expect(camera.far).toBe(500);
        }
    });
    test("已有镜头、对象、机位和灯光往返后保留身份与参数", () => {
        const source = createPrevisReproScene();
        source.shots.push({ ...source.shots[0], id: "shot-portrait", name: "竖屏镜头", duration: 7, fps: 25, aspectRatio: "9:16" });
        const document = migratePrevisDocument(source);
        const result = projectPrevisScene(document);
        const { directorDocument: _document, ...rest } = result;
        expect(document.scenes.length).toBe(2);
        expect(document.scenes[0].state.aspect).toBe("9:16");
        expect(document.scenes[1].state.fps).toBe(25);
        expect(document.scenes[1].state.aspect).toBe("9:16");
        expect(rest).toEqual(source);
    });
    test("电影宽银幕与 25fps 镜头迁入后生成有界的偶数像素尺寸", () => {
        const source = createPrevisReproScene();
        source.shots[0].aspectRatio = "2.39:1";
        source.shots[0].fps = 25;
        const document = migratePrevisDocument(source);
        expect(document.scenes[0].state.aspect).toBe("2.39:1");
        expect(outputSize(document.scenes[0].state.aspect, 1920)).toEqual([1912, 800]);
        expect(projectPrevisScene(document).shots[0].fps).toBe(25);
    });
    test("人工在 V3 修改对象与机位后更新读取视图，保留原有非变换语义", () => {
        const source = createPrevisReproScene();
        source.objects[0].sourceNodeId = "source-node";
        const document = migratePrevisDocument(source);
        const scene = document.scenes[0];
        const box = scene.state.entities.find((item) => item.id === "repro-box-1")!;
        box.position = [3, 0.5, 2];
        box.name = "人工调整后的立方体";
        const camera = scene.state.entities.find((item) => item.camera)!;
        camera.camera!.focal = 85;
        scene.state.lighting!.ambient = 1.8;
        scene.state.entities.find((item) => item.light)!.light!.shadows = false;
        const saved = projectPrevisScene(document, "2026-11-30T00:00:00Z");
        expect(saved.objects[0].transform.position).toEqual([3, 0.5, 2]);
        expect(saved.objects[0].name).toBe("人工调整后的立方体");
        expect(saved.objects[0].sourceNodeId).toBe("source-node");
        expect(saved.cameras[0].focalLength).toBe(85);
        expect(saved.cameras[0].fov).toBeLessThan(source.cameras[0].fov);
        expect(saved.environmentIntensity).toBe(1.8);
        expect(saved.lights[0].castShadow).toBe(false);
        expect(migratePrevisDocument(saved).scenes[0].state.entities[0].position).toEqual([3, 0.5, 2]);
    });
    test("尚未适配的旧运动不能静默迁为静态场景，也不能改动原工程", () => {
        const source = createPrevisReproScene();
        source.objects[0].keyframes = [0, 1].map((time) => ({ id: `lift-${time}`, time, lift: time, transform: structuredClone(source.objects[0].transform) }));
        const before = structuredClone(source);
        expect(() => migratePrevisDocument(source)).toThrow("离地关键帧");
        expect(source).toEqual(before);
        source.objects[0].keyframes = [];
        source.cameras[0].keyframes = [{ id: "camera-key", time: 0, transform: structuredClone(source.cameras[0].transform) }];
        source.cameras[0].keyframes[0].transform.rotation[2] = NaN;
        expect(() => migratePrevisDocument(source)).toThrow("机位关键帧无效");
    });
    test("各镜头保留独立编辑与输出关联，打开时读取画布最新的产物引用", () => {
        const source = createPrevisReproScene();
        source.shots.push({ ...source.shots[0], id: "shot-b", name: "镜头 B", duration: 8 });
        const document = migratePrevisDocument(source);
        document.scenes[1].state.entities[0].position[0] = 7;
        document.activeSceneId = "shot-b";
        const saved = projectPrevisScene(document);
        expect(saved.activeShotId).toBe("shot-b");
        expect(saved.objects[0].transform.position[0]).toBe(7);
        saved.shots[1].previewNodeId = "new-preview";
        const reopened = migratePrevisDocument(saved);
        expect(reopened.scenes[0].state.entities[0].position[0]).toBe(0);
        expect(reopened.scenes[1].state.entities[0].position[0]).toBe(7);
        expect(reopened.scenes[1].previsShot?.previewNodeId).toBe("new-preview");
    });
});
