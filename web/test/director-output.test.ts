import { expect, test } from "bun:test";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { entity } from "../director-desk/src/core/model.ts";
import { prepareDirectorOutput } from "../src/lib/canvas/previs/director-output";
import { worldActorHeight } from "../director-desk/src/core/world/actor-model.ts";

function fixture() {
    const document = migratePrevisDocument(createPrevisReproScene());
    const entry = document.scenes[0];
    entry.state.duration = 6;
    const camera = entity("camera", "camera", "独立长焦机位", [4, 3, 8]);
    camera.camera!.focal = 85;
    entry.state.entities.push(camera);
    const actor = entity("actor", "human-adult", "原生角色", [0, 0, 0]);
    entry.state.entities.push(actor);
    actor.clips = [{ id: "walk", action: "walk", start: 2, end: 4, speed: 1 }];
    actor.path = {
        smooth: false,
        points: [
            { time: 0, position: [0, 0, 0] },
            { time: 6, position: [6, 0, 0] },
        ],
    };
    const scene = projectPrevisScene(document);
    const data = { instanceId: "instance", revision: 8, sceneId: entry.id, cameraId: camera.id, range: { start: 2, end: 4 }, width: 640, height: 360, fps: 24 };
    const expected = { instanceId: "instance", revision: 8, kind: "video" as const };
    return { scene, document, camera, data, expected, prepare: (overrides = {}) => prepareDirectorOutput(scene, entry.id, { ...data, ...overrides }, expected) };
}

test("文件动画提示词读取权威来源和分割后的实际等待，不采信消息自报动作", () => {
    const { document, data, expected } = fixture();
    const model = entity("prop", "external-model", "动画模型");
    model.external = { resourceId: "canvas-model:model-resource", appearance: "original", unitScale: 1, orientation: [0, 0, 0] };
    document.resources = [{ id: "canvas-model:model-resource", canvasResourceId: "model-resource", name: "动画模型", copyright: "", license: "", source: "" }];
    model.clips = [{ id: "file", action: "native", start: 2, end: 4, speed: 2, offset: 1, native: { name: "真实动作", loop: true, delay: 2, loopDuration: 1.3 } }];
    document.scenes[0].state.entities.push(model);
    const result = prepareDirectorOutput(projectPrevisScene(document), data.sceneId, { ...data, animation: "伪造动作" }, expected);
    expect(result.prompt).toContain("文件动画 真实动作；起播等待 0.5 秒；循环播放，周期 1.3 源秒");
    expect(result.prompt).not.toContain("伪造动作");
});

test("世界人偶输出读取权威体型、姿势和规范骨骼覆盖，忽略消息自报身体状态", () => {
    const { document, data, expected } = fixture();
    const actor = entity("actor", "world:actor", "原始人偶");
    actor.worldActor!.archetype = "child";
    actor.worldActor!.profile.height = 0.72;
    actor.worldActor!.pose = "kneel_double";
    actor.worldActor!.lift = {
        value: 0,
        keys: [
            { id: "lift-0", time: 0, value: 1.25 },
            { id: "lift-1", time: 10, value: 1.25 },
        ],
    };
    actor.height = worldActorHeight(actor.worldActor!);
    actor.worldActor!.skeletalAnimation.tracks.find((track) => track.id === "head")!.override = [0, 0, 0, 1];
    document.scenes[0].state.entities.push(actor);
    const result = prepareDirectorOutput(projectPrevisScene(document), data.sceneId, { ...data, worldActor: { pose: "伪造姿势" } }, expected);
    expect(result.prompt).toContain("世界人偶：小孩，姿势双膝跪");
    expect(result.prompt).toContain("规范骨骼覆盖：头部（静态）");
    expect(result.prompt).toContain("离地高度");
    expect(result.prompt).toContain("1.25 米");
    expect(result.prompt).not.toContain("伪造姿势");
});

test("世界人偶输出保留原生御剑位移事实和实际离地高度，不采信消息自报", () => {
    const { document, data, expected } = fixture();
    const actor = entity("actor", "world:actor", "御剑演员");
    actor.worldActor!.travels = [{ id: "sword", style: "sword_fly", start: 0, duration: 6, height: 3 }];
    document.scenes[0].state.entities.push(actor);
    const result = prepareDirectorOutput(projectPrevisScene(document), data.sceneId, { ...data, travel: "伪造飞行" }, expected);
    expect(result.prompt).toContain("原始位移御剑");
    expect(result.prompt).toContain("路径源 0–6 秒");
    expect(result.prompt).toContain("实际叠加离地高度：2 秒 3 米");
    expect(result.prompt).not.toContain("伪造飞行");
});

test("输出取景旋转从权威机位轨道采样，不能漏掉已编排荷兰角", () => {
    const { document, camera, data, expected } = fixture();
    camera.camera!.upRotation = {
        keys: [
            { id: "roll-start", time: 2, rotation: [0, 0, 0], easing: "smooth" },
            { id: "roll-end", time: 4, rotation: [0, 0, Math.PI / 6] },
        ],
    };
    const result = prepareDirectorOutput(projectPrevisScene(document), data.sceneId, data, expected);
    expect(result.prompt).toContain("取景上方向旋转（度，四元数短弧插值）");
    expect(result.prompt).toContain("4 秒 (0, 0, 30)");
    expect(result.prompt).toContain("区间内 2 个编排帧");
});

test("输出缩放按权威轨道和源区间采样，不采信消息自报比例", () => {
    const { document, data, expected } = fixture(),
        prop = document.scenes[0].state.entities.find((item) => item.id === "repro-box-1")!;
    prop.scaleAnimation = {
        keys: [
            { id: "a", time: 2, scale: [1, 2, 3] },
            { id: "b", time: 4, scale: [2, 3, 4] },
        ],
    };
    const result = prepareDirectorOutput(projectPrevisScene(document), data.sceneId, { ...data, scale: "伪造比例" }, expected);
    expect(result.prompt).toContain("原生缩放（三轴比例）：源 2 秒 (1, 2, 3)，4 秒 (2, 3, 4)");
    expect(result.prompt).not.toContain("伪造比例");
});

test("输出道具短弧旋转从权威轨道采样，保留基础偏移与轴心事实", () => {
    const { document, data, expected } = fixture();
    const prop = document.scenes[0].state.entities.find((item) => item.id === "repro-box-1")!;
    prop.rotationAnimation = {
        interpolation: "quaternion",
        pivot: [1, 0, 0],
        keys: [
            { id: "a", time: 2, degrees: [0, 0, 170] },
            { id: "b", time: 4, degrees: [0, 0, -170] },
        ],
    };
    const result = prepareDirectorOutput(projectPrevisScene(document), data.sceneId, { ...data, rotation: "伪造旋转" }, expected);
    expect(result.prompt).toContain("原生旋转（度，四元数短弧插值）");
    expect(result.prompt).toContain("2 秒 (0, 0, 170)，4 秒 (0, 0, -170)");
    expect(result.prompt).toContain("局部轴心 (1, 0, 0)米");
    expect(result.prompt).not.toContain("伪造旋转");
});

test("独立机位与裁剪区间从权威工程重建，忽略消息伪造的镜头事实", () => {
    const { prepare, camera } = fixture();
    const result = prepare({ shots: [{ cameraId: "伪造机位" }] });
    expect(result.info).toMatchObject({ cameraId: camera.id, duration: 2, range: { start: 2, end: 4 }, segments: [{ cameraId: camera.id, name: camera.name }] });
    expect(result.shot.cameraId).toBe(camera.id);
    expect(result.prompt).toContain("独立长焦机位");
    expect(result.prompt).toContain("85mm");
    expect(result.prompt).toContain("原生角色");
    expect(result.prompt).toContain("走路");
    expect(result.prompt).toContain("(2, 0, 0)米");
    expect(result.prompt).not.toContain("伪造机位");
});
test("节目导出只描述区间内实际切镜，时刻相对输出起点", () => {
    const { scene, document, data, expected, camera } = fixture();
    document.scenes[0].state.cuts.push({ time: 3, cameraId: camera.id });
    const result = prepareDirectorOutput(projectPrevisScene(document), data.sceneId, { ...data, cameraId: "program" }, expected);
    expect(result.info.segments).toHaveLength(2);
    expect(result.info.segments[1]).toMatchObject({ start: 3, end: 4, cameraId: camera.id });
    expect(result.prompt).toContain("输出 1–2 秒使用机位「独立长焦机位」");
    expect(scene.shots[0].cameraId).not.toBe(camera.id);
});
test("单帧来源只有实际截帧时刻，固定深度范围进入持久元数据", () => {
    const { scene, data, expected } = fixture();
    const result = prepareDirectorOutput(scene, data.sceneId, { ...data, renderMode: "depth", depthNear: 2, depthFar: 42 }, { ...expected, kind: "image" });
    expect(result.info).toMatchObject({ duration: 0, range: { start: 2, end: 2 }, depthNear: 2, depthFar: 42 });
    expect(result.prompt).toContain("固定 2–42 米");
});
test("实时观察录屏允许时间线回环，记录捕捉时长且不冒充节目切镜", () => {
    const { prepare } = fixture();
    const result = prepare({ view: "director", capture: "viewport", range: { start: 4, end: 1 }, duration: 3.5 });
    expect(result.info).toMatchObject({ view: "director", duration: 3.5, cameraId: "director-view" });
    expect(result.prompt).toContain("导演观察视角");
    expect(result.prompt).not.toContain("使用机位");
});
test("来源实例、镜头或修订过期时拒绝旧产物", () => {
    const { prepare } = fixture();
    for (const overrides of [{ instanceId: "old" }, { sceneId: "other" }, { revision: 7 }, { revision: undefined }]) expect(() => prepare(overrides)).toThrow();
});
test("拒绝不存在的机位、非法范围、通道和深度映射", () => {
    const { prepare } = fixture();
    for (const overrides of [{ cameraId: "missing" }, { range: { start: -1, end: 2 } }, { range: { start: 2, end: 99 } }, { range: { start: 2, end: 1 } }, { renderMode: "fake" }, { renderMode: "depth", depthNear: 10, depthFar: 2 }, { width: NaN }])
        expect(() => prepare(overrides)).toThrow();
});
