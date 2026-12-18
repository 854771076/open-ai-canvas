import { expect, test } from "bun:test";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { nativeSample, assertAnimationBinding, nativeDelayForSpeed } from "../director-desk/src/core/resources/native-animation.ts";
import { projectForScene, updateDocumentScene } from "../director-desk/src/core/scenes/sequence-project.ts";
import { splitClip } from "../director-desk/src/core/clip-editing.ts";
import { directorAnimatedModelBytes } from "./fixtures/director-animated-model.ts";
import { loadModelPackage } from "../director-desk/src/core/resources/model-loader.ts";
import { packModelFiles } from "../director-desk/src/core/resources/model-package.ts";
import { entity, clipLabel } from "../director-desk/src/core/model.ts";
import { inspectorTabsFor } from "../director-desk/src/state/inspector-tabs.ts";
import { applyBatchEdits } from "../director-desk/src/state/batch-edits.ts";

test("正式模型文件动画按真实名称绑定，保留起播等待、速度、独立循环周期和末端采样", () => {
    for (const loop of [false, true]) {
        const scene = createPrevisReproScene(),
            object = scene.objects[0];
        Object.assign(object, {
            kind: "model",
            primitive: undefined,
            storageKey: "resource:animation-model",
            url: "/api/resources/animation-model/file",
            motionClips: [{ id: "saved-motion", name: "原有摆动", sourceAnimation: "Actual animation", start: 0.5, duration: 1.3, playbackRate: 1.4, loop }],
            activeMotionClipId: "saved-motion",
        });
        scene.shots.push({ ...scene.shots[0], id: "independent", duration: 3 });
        const before = JSON.stringify(scene),
            document = migratePrevisDocument(scene),
            project = projectForScene(document),
            entity = project.entities[0];
        const animations = [
            { index: 0, name: "Other animation", duration: 3, tracks: 1 },
            { index: 1, name: "Actual animation", duration: 2, tracks: 1 },
        ];
        expect(entity.clips[0].id).toBe("saved-motion");
        expect(entity.clips[0].native?.name).toBe("Actual animation");
        expect(entity.clips[0].end).toBe(project.duration);
        expect(document.scenes[1].state.entities[0].clips[0].end).toBe(3);
        for (const time of [0, 0.25, 0.5, 0.51, 1, 1.799, 2, 3, project.duration, 1]) {
            const actual = nativeSample(entity, time, animations)!;
            const source = Math.max(0, time - 0.5) * 1.4,
                clock = loop ? source % 1.3 : source;
            expect(actual.index).toBe(!loop && clock >= 2 ? null : 1);
            expect(actual.time).toBeCloseTo(clock, 10);
        }
        expect(() => assertAnimationBinding(entity.clips[0].native!, [{ ...animations[0], name: "Missing" }])).toThrow("动画");
        const right = splitClip(project, { kind: "action", entityId: entity.id, id: "saved-motion" }, 1.5);
        expect(right).toBeTruthy();
        expect(nativeSample(entity, 2, animations)?.time).toBeCloseTo((Math.max(0, 2 - 0.5) * 1.4) % (loop ? 1.3 : Infinity), 10);
        expect(migratePrevisDocument(projectPrevisScene(updateDocumentScene(document, document.activeSceneId, project))).scenes[0].state.entities[0].clips).toEqual(entity.clips);
        expect(JSON.stringify(scene)).toBe(before);
    }
});

test("未知活动片段或非法文件动画参数拒绝迁移，保留旧工程", () => {
    const scene = createPrevisReproScene(),
        object = scene.objects[0];
    Object.assign(object, { kind: "model", storageKey: "resource:animation-model", activeMotionClipId: "missing", motionClips: [] });
    const before = JSON.stringify(scene);
    expect(() => migratePrevisDocument(scene)).toThrow("活动动画");
    expect(JSON.stringify(scene)).toBe(before);
});

test("终点采样不能盖住右侧其他动作，未命名动画按原始空名绑定", () => {
    const model = entity("prop", "external-model", "测试模型");
    model.clips = [
        { id: "left", action: "native", start: 0, end: 1, speed: 1, native: { name: "", loop: true, includeEnd: true } },
        { id: "right", action: "idle", start: 1, end: 2, speed: 1 },
    ];
    const descriptors = [{ index: 0, name: "动画 1", sourceName: "", duration: 2, tracks: 1 }];
    expect(nativeSample(model, 0.5, descriptors)?.index).toBe(0);
    expect(nativeSample(model, 1, descriptors)).toBeNull();
    expect(clipLabel(model.clips[0])).toBe("未命名动画");
    expect(inspectorTabsFor(model)).toContain("actions");
});

test("文件动画变速保留等待时长，已经播放的分割片段保留源起点", () => {
    const clip = { id: "wait", action: "native" as const, start: 0, end: 4, speed: 1.4, native: { index: 0, loop: true, delay: 0.7 } };
    expect(nativeDelayForSpeed(clip, 2.8)).toBeCloseTo(1.4, 12);
    expect(nativeDelayForSpeed({ ...clip, offset: 2.1 }, 2.8)).toBeUndefined();
    const project = projectForScene(migratePrevisDocument(createPrevisReproScene()));
    project.entities[0].clips = [clip];
    applyBatchEdits(project, [{ operation: "set_clip", entityId: project.entities[0].id, clipId: "wait", patch: { speed: 2.8 } }]);
    expect(clip.native.delay).toBeCloseTo(1.4, 12);
    expect(nativeSample(project.entities[0], 0.5)?.time).toBeCloseTo(0, 12);
    expect(nativeSample(project.entities[0], 1)?.time).toBeCloseTo(1.4, 12);
});

test("真实glTF文件按第二动画采样，往返跳播与非循环结束恢复初始姿态", async () => {
    const source = await loadModelPackage(packModelFiles("model.glb", [{ path: "model.glb", bytes: directorAnimatedModelBytes() }]));
    const instance = source.instantiate();
    try {
        const scene = createPrevisReproScene(),
            object = scene.objects[0];
        Object.assign(object, {
            kind: "model",
            primitive: undefined,
            storageKey: "resource:animation-model",
            activeMotionClipId: "motion",
            motionClips: [{ id: "motion", name: "文件摆动", sourceAnimation: "Actual animation", start: 0.5, duration: 1.3, playbackRate: 1.4, loop: false }],
        });
        const entity = migratePrevisDocument(scene).scenes[0].state.entities[0];
        for (const time of [0, 0.5, 1, 1.5, 2, 3, 1, 0.5]) {
            const sample = nativeSample(entity, time, source.inspection.animations)!;
            instance.sampleAnimation(sample.index, sample.index === null ? 0 : sample.time, sample.loop);
            const value = instance.root.getObjectByName("AnimatedPart")!.position.x,
                clock = Math.max(0, time - 0.5) * 1.4;
            expect(value).toBeCloseTo(clock >= 2 ? 0 : clock, 8);
        }
    } finally {
        instance.dispose();
        source.dispose();
    }
});
