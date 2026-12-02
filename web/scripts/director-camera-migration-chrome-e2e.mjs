/** 在真实画布验证旧机位路径迁移、原生继续编辑与服务端恢复。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { applyPrevisMotionPath } from "../src/lib/canvas/previs/previs-motion-path.ts";
import { evaluatePrevisCamera } from "../src/lib/canvas/previs/previs-camera-moves.ts";
import { resolvePrevisViewFraming } from "../src/lib/canvas/previs/previs-view-modes.ts";
import { PerspectiveCamera } from "three";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const artifacts = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifacts, { recursive: true });
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath);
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
scene.cameras[0].moves = [{ id: "legacy-push", technique: "push_in", start: 0, duration: 4, params: { distance: 1 } }];
scene.cameras[0].keyframes.forEach((key, index, keys) => {
    const t = index / Math.max(1, keys.length - 1);
    key.transform.rotation = [0.35 * Math.sin(t * Math.PI), -0.6 * t, ((-170 + 340 * t) * Math.PI) / 180];
});
scene.shots.push({ ...scene.shots[0], id: "independent-shot", name: "独立第二镜头", duration: 7, fps: 30 });
const samples = [0, 0.4, 0.9, 1.5, 2.2, 3.2, 4.8, 1.1].map((time) => {
    const framing = resolvePrevisViewFraming({ scene, mode: "camera", playhead: time });
    const camera = new PerspectiveCamera();
    camera.position.set(...framing.position);
    camera.up.set(...framing.up);
    camera.lookAt(...framing.target);
    return { time, expected: evaluatePrevisCamera(scene, scene.cameras[0], time), quaternion: camera.quaternion.toArray() };
});
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const page = await context.newPage(),
    results = [],
    errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const check = (value, name) => {
    assert.ok(value, name);
    results.push(name);
    console.log(`PASS ${name}`);
};
const api = async (method, path, data) => {
    const response = await page.request.fetch(`${origin}/api${path}`, { method, data });
    const body = await response.json();
    assert.ok(response.ok() && body.code === 0, `${path}: ${body.msg}`);
    return body.data;
};
try {
    const canvasId = `director-camera-migration-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "旧机位路径迁移验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "legacy-camera-shot",
                    type: "video",
                    title: "旧路径镜头",
                    position: { x: 0, y: 0 },
                    width: 520,
                    height: 340,
                    metadata: { workflowKind: "shot", previsSceneId: scene.id, previsShotId: scene.activeShotId, generationMode: "video", status: "idle" },
                },
            },
        ],
    });
    const open = async () => {
        await page.goto(`${origin}/canvas/${canvasId}`);
        await page.getByTitle("打开世界引擎", { exact: true }).click({ timeout: 60000 });
        await page.frameLocator('iframe[title="V3 导演编辑器"]').locator("#director-inspector").waitFor({ timeout: 60000 });
        const frame = page.frames().find((item) => item.url().includes("director-desk.html"));
        await frame.waitForFunction(() => window.__editorDebug?.session.project.entities.find((item) => item.id === "repro-camera-1")?.path?.points.length > 3, undefined, { timeout: 60000 });
        return frame;
    };
    let frame = await open();
    const sampled = await frame.evaluate((samples) => {
        const { session } = window.__editorDebug;
        return samples.map(({ time, expected, quaternion }) => {
            session.seek(time);
            const camera = session.engineOrNull.getShotCamera("repro-camera-1");
            const direction = camera.getWorldDirection(camera.position.clone());
            const dx = expected.target[0] - expected.position[0],
                dy = expected.target[1] - expected.position[1],
                dz = expected.target[2] - expected.position[2];
            const distance = Math.hypot(dx, dy, dz);
            return {
                positionError: Math.max(...camera.position.toArray().map((value, index) => Math.abs(value - expected.position[index]))),
                directionError: Math.max(...direction.toArray().map((value, index) => Math.abs(value - [dx, dy, dz][index] / distance))),
                rotationError: 1 - Math.abs(camera.quaternion.toArray().reduce((sum, value, index) => sum + value * quaternion[index], 0)),
            };
        });
    }, samples);
    check(
        sampled.every((item) => item.positionError < 1e-6 && item.directionError < 1e-6 && item.rotationError < 1e-8),
        "旧曲线路径、俯仰滚转与推镜叠加后真实摄影机位置和完整朝向一致",
    );
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("repro-camera-1");
        session.setInspectorTab("camera");
    });
    const roll = frame.getByRole("spinbutton", { name: "取景旋转 Z", exact: true });
    await roll.fill("-120");
    await roll.press("Enter");
    check(
        await frame.evaluate(() => Math.abs(window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1").camera.upRotation.keys[0].rotation[2] + (120 * Math.PI) / 180) < 1e-8),
        "人工可用真实取景旋转控件编辑迁入的荷兰角关键帧",
    );
    await frame.evaluate(() => window.__editorDebug.session.undo());
    check(await frame.evaluate(() => Math.abs(window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1").camera.upRotation.keys[0].rotation[2] + (170 * Math.PI) / 180) < 1e-8), "取景旋转编辑可独立撤销，不改位置路线");
    await frame.evaluate(() => window.__editorDebug.session.redo());
    const beforeAdd = await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        const entity = session.project.entities.find((item) => item.id === "repro-camera-1");
        const keys = entity.camera.upRotation.keys;
        const at = [1.125, 1.25, 1.375].find((time) => !keys.some((key) => Math.abs(key.time - time) < 1e-7));
        session.seek(at);
        return {
            ids: keys.map((key) => key.id),
            path: JSON.stringify(entity.path),
            quaternion: session.engineOrNull.getShotCamera(entity.id).quaternion.toArray(),
            moveTo: [1.666, 2.222, 2.777].find((time) => !keys.some((key) => Math.abs(key.time - time) < 1e-7)),
        };
    });
    await frame.getByRole("button", { name: "在播放头添加取景帧", exact: true }).click();
    check(
        await frame.evaluate((before) => {
            const { session } = window.__editorDebug;
            const entity = session.project.entities.find((item) => item.id === "repro-camera-1");
            const q = session.engineOrNull.getShotCamera(entity.id).quaternion.toArray();
            return entity.camera.upRotation.keys.length === before.ids.length + 1 && Math.abs(q.reduce((sum, value, index) => sum + value * before.quaternion[index], 0)) > 1 - 1e-8;
        }, beforeAdd),
        "在播放头添加取景帧保持当前真实构图",
    );
    const newTime = frame.getByRole("spinbutton", { name: "取景关键帧时间", exact: true });
    await newTime.fill(String(beforeAdd.moveTo));
    await newTime.press("Enter");
    check(
        await frame.evaluate(
            (before) => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1").camera.upRotation.keys.some((key) => !before.ids.includes(key.id) && Math.abs(key.time - before.moveTo) < 1e-7),
            beforeAdd,
        ),
        "真实时间控件可重排取景帧，保持身份与严格排序",
    );
    await frame.getByRole("button", { name: "删除取景帧", exact: true }).click();
    check(
        await frame.evaluate((before) => {
            const entity = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1");
            return entity.camera.upRotation.keys.length === before.ids.length && JSON.stringify(entity.path) === before.path && entity.camera.upRotation.keys.every((key) => before.ids.includes(key.id));
        }, beforeAdd),
        "删除新增取景帧保留所有原帧、位置路径与机位实体",
    );
    await frame.getByRole("button", { name: "在播放头添加取景帧", exact: true }).click();
    const stageCanvas = frame.locator(".viewport__panel--stage canvas").first();
    await stageCanvas.focus();
    await stageCanvas.press("Delete");
    await stageCanvas.press("Delete");
    check(
        await frame.evaluate((before) => {
            const entity = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1");
            return Boolean(entity) && entity.camera.upRotation.keys.length === before.ids.length && JSON.stringify(entity.path) === before.path;
        }, beforeAdd),
        "连续Delete只删除明确选择的取景帧，不误删整台机位或位置路径",
    );
    check((await frame.getByRole("dialog").count()) === 0, "取景帧连续删除不打开实体删除确认");
    const beforeFreeze = await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.seek(1.1);
        const entity = session.project.entities.find((item) => item.id === "repro-camera-1");
        return { quaternion: session.engineOrNull.getShotCamera(entity.id).quaternion.toArray(), path: JSON.stringify(entity.path) };
    });
    await frame.getByRole("button", { name: "冻结当前取景旋转", exact: true }).click();
    check(
        await frame.evaluate((before) => {
            const { session } = window.__editorDebug;
            const entity = session.project.entities.find((item) => item.id === "repro-camera-1");
            const q = session.engineOrNull.getShotCamera(entity.id).quaternion.toArray();
            return entity.camera.upRotation.keys.length === 0 && JSON.stringify(entity.path) === before.path && Math.abs(q.reduce((sum, value, index) => sum + value * before.quaternion[index], 0)) > 1 - 1e-8;
        }, beforeFreeze),
        "冻结当前取景旋转保持实际画面与位置路径，不重复叠加荷兰角",
    );
    await frame.evaluate(() => window.__editorDebug.session.undo());
    const original = await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("repro-camera-1");
        session.selectPathPoint(0);
        session.setInspectorTab("path");
        return session.project.entities.find((item) => item.id === "repro-camera-1").path.points[0].position[0];
    });
    const positionRow = frame.locator(".field-row").filter({ hasText: "位置 · 米" });
    const x = positionRow.getByRole("spinbutton").first();
    await x.fill(String(original + 1));
    await x.press("Enter");
    check(await frame.evaluate((expected) => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1").path.points[0].position[0] === expected, original + 1), "迁入路径可通过真实原生坐标控件继续编辑");
    await frame.evaluate(() => window.__editorDebug.session.undo());
    check(await frame.evaluate((expected) => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1").path.points[0].position[0] === expected, original), "原生路径编辑可一次撤销恢复");
    await frame.evaluate(() => window.__editorDebug.session.redo());
    await frame.getByText("已保存到服务端", { exact: true }).waitFor({ timeout: 60000 });
    const saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes.find((item) => item.id === scene.id);
    const document = saved.directorDocument;
    check(
        document.scenes[0].state.entities.find((item) => item.id === "repro-camera-1").path.points[0].position[0] === original + 1 && document.scenes[1].state.entities.find((item) => item.id === "repro-camera-1").path.points[0].position[0] === original,
        "服务端保留原生路线且各镜头独立，修改当前镜头不覆盖另一镜头",
    );
    check(
        !document.scenes[0].state.entities.find((item) => item.id === "repro-camera-1").previs.extra.motionPath && !document.scenes[0].state.entities.find((item) => item.id === "repro-camera-1").previs.extra.keyframes,
        "保存后不残留另一份旧机位运动主数据",
    );
    frame = await open();
    check(await frame.evaluate(() => Math.abs(window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1").camera.upRotation.keys[0].rotation[2] + (120 * Math.PI) / 180) < 1e-8), "刷新重开保留人工取景角度和原生轨道身份");
    check(await frame.evaluate((expected) => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1").path.points[0].position[0] === expected, original + 1), "刷新重开保留人工修改及原生可编辑路线");
    const otherCount = await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        const entity = session.project.entities.find((item) => item.id === "repro-camera-1");
        session.selectCameraUpKey(entity.id, entity.camera.upRotation.keys[0].id);
        const document = session.history.document();
        document.activeSceneId = "independent-shot";
        if (!session.replaceSceneDocument(document, "验收切换戏段")) throw Error("无法切换戏段");
        return session.project.entities.length;
    });
    const otherCanvas = frame.locator(".viewport__panel--stage canvas").first();
    await otherCanvas.focus();
    await otherCanvas.press("Delete");
    await otherCanvas.press("Delete");
    check(
        (await frame.getByRole("dialog").count()) === 0 && (await frame.evaluate((count) => window.__editorDebug.session.project.entities.length === count && window.__editorDebug.store.getState().selectedCameraUpKey === null, otherCount)),
        "取景帧选区跨戏段失效后连续Delete不降级删除新戏段对象或弹出删除确认",
    );
    await frame.evaluate((id) => {
        const { session } = window.__editorDebug;
        const document = session.history.document();
        document.activeSceneId = id;
        session.replaceSceneDocument(document, "返回原戏段");
    }, scene.activeShotId);
    const memory = await frame.evaluate(() => {
        const engine = window.__editorDebug.session.engineOrNull;
        const read = () => [engine.editorRenderer.info.memory.geometries, engine.editorRenderer.info.memory.textures, engine.shotRenderer.info.memory.geometries, engine.shotRenderer.info.memory.textures];
        engine.render();
        const before = read(),
            started = performance.now();
        for (let index = 0; index < 30; index++) {
            engine.sample(index / 6);
            engine.render();
        }
        return { before, after: read(), cpuSubmitMs: performance.now() - started, samples: 30 };
    });
    check(JSON.stringify(memory.before) === JSON.stringify(memory.after), "取景旋转和世界运镜重复采样后双视口几何与纹理计数稳定");
    check(errors.length === 0, `旧机位迁移无未捕获异常：${errors.join("；")}`);
    await page.screenshot({ path: resolve(artifacts, "camera-migration.png") });
    writeFileSync(resolve(artifacts, "camera-migration-result.json"), JSON.stringify({ canvasId, passed: results.length, results, sampled, memory }, null, 2));
    console.log(`V3 旧机位路径迁移验收通过：${results.length} 项`);
} finally {
    await browser.close();
}
