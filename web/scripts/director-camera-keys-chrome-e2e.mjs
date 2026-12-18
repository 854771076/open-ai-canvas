/** 用正式 Go 工具写入的工程验收真实画布、人工续改和服务端恢复。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { PerspectiveCamera } from "three";
import { lookAtWithCameraUp } from "../director-desk/src/core/animation/camera-up.ts";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const fixture = JSON.parse(readFileSync(resolve("../.local/cache/director-camera-keys-fixture.json"), "utf8"));
const scene = fixture.scene;
const cameraId = "repro-camera-1";
const target = scene.directorDocument.scenes[0].state.entities.find((item) => item.id === cameraId).camera.target;
const samples = fixture.samples.map((sample) => {
    const camera = new PerspectiveCamera();
    camera.position.set(...sample.position);
    lookAtWithCameraUp(camera, target, sample.rotation);
    return { ...sample, quaternion: camera.quaternion.toArray() };
});
const artifacts = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifacts, { recursive: true });
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath);
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const page = await context.newPage();
page.setDefaultTimeout(30000);
const results = [],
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
    const canvasId = `director-camera-keys-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "Agent 机位关键帧续改验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "camera-keys-shot",
                    type: "video",
                    title: "机位关键帧",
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
        const frame = page.frameLocator('iframe[title="V3 导演编辑器"]');
        await frame.locator("#director-inspector").waitFor({ timeout: 60000 });
        const child = page.frames().find((item) => item.url().includes("director-desk.html"));
        await child.waitForFunction(() => window.__editorDebug?.session.project.entities.find((item) => item.id === "repro-camera-1")?.path?.points[0]?.id === "camera-start", undefined, { timeout: 60000 });
        return child;
    };
    let frame = await open();
    const sampled = await frame.evaluate(
        (samples) =>
            samples.map((sample) => {
                const { session } = window.__editorDebug;
                session.seek(sample.time);
                const camera = session.engineOrNull.getShotCamera("repro-camera-1");
                return {
                    positionError: Math.max(...camera.position.toArray().map((value, index) => Math.abs(value - sample.position[index]))),
                    rotationError: 1 - Math.abs(camera.quaternion.toArray().reduce((sum, value, index) => sum + value * sample.quaternion[index], 0)),
                };
            }),
        samples,
    );
    check(
        sampled.every((sample) => sample.positionError < 1e-8 && sample.rotationError < 1e-8),
        "正式Agent位置与取景帧在真实摄影机中一致，含随机跳播与起点缓动",
    );
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("repro-camera-1");
        session.selectPathPoint(1);
        session.setInspectorTab("path");
    });
    await frame.getByRole("combobox", { name: "速度曲线", exact: true }).click();
    await frame.locator(".ant-select-dropdown:visible .ant-select-item-option").filter({ hasText: "匀速" }).click();
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1").path.points[0].outgoingEasing === "linear"), "人工速度控件修改Agent起点缓动而非被覆盖的入段字段");
    await frame.evaluate(() => window.__editorDebug.session.undo());
    await frame.getByRole("button", { name: "添加点", exact: true }).click();
    check(
        await frame.evaluate(() => {
            const points = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1").path.points;
            return points.length === 3 && new Set(points.map((point) => point.id)).size === 3;
        }),
        "人工延长Agent路径生成新帧身份，不重复末帧ID",
    );
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.undo();
        session.selectPathPoint(0);
    });
    await frame.getByRole("button", { name: "停留 1 秒", exact: true }).click();
    check(
        await frame.evaluate(() => {
            const points = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1").path.points;
            return points.length === 3 && new Set(points.map((point) => point.id)).size === 3 && points[0].id === "camera-start" && points[2].id === "camera-end";
        }),
        "人工添加停留保留原帧身份并为新帧分配独立ID",
    );
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.undo();
        session.selectPathPoint(0);
    });
    const x = frame.locator(".field-row").filter({ hasText: "位置 · 米" }).getByRole("spinbutton").first();
    await x.fill("5");
    await x.press("Enter");
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.setInspectorTab("camera");
        session.selectCameraUpKey("repro-camera-1", "camera-start");
    });
    const roll = frame.getByRole("spinbutton", { name: "取景旋转 Z", exact: true });
    await roll.fill("120");
    await roll.press("Enter");
    await frame.getByText("已保存到服务端", { exact: true }).waitFor({ timeout: 60000 });
    const saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes.find((item) => item.id === scene.id);
    const entity = saved.directorDocument.scenes[0].state.entities.find((item) => item.id === cameraId);
    check(entity.path.points[0].position[0] === 5 && entity.path.points[0].id === "camera-start" && Math.abs(entity.camera.upRotation.keys[0].rotation[2] - (2 * Math.PI) / 3) < 1e-8, "人工独立修改位置和取景角度正式保存，保留Agent帧身份");
    check(JSON.stringify(saved.directorDocument.scenes[1]) === JSON.stringify(scene.directorDocument.scenes[1]), "人工续改与服务端保存不改变其他戏段");
    frame = await open();
    check(
        await frame.evaluate(() => {
            const entity = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-camera-1");
            return entity.path.points[0].position[0] === 5 && entity.camera.upRotation.keys[0].id === "camera-start" && Math.abs(entity.camera.upRotation.keys[0].rotation[2] - (2 * Math.PI) / 3) < 1e-8;
        }),
        "刷新重开恢复人工续改后的两个原生轨道",
    );
    const memory = await frame.evaluate(() => {
        const engine = window.__editorDebug.session.engineOrNull;
        const read = () => [engine.editorRenderer.info.memory.geometries, engine.editorRenderer.info.memory.textures, engine.shotRenderer.info.memory.geometries, engine.shotRenderer.info.memory.textures];
        engine.render();
        const before = read(),
            start = performance.now();
        for (let index = 0; index < 60; index++) {
            engine.sample(index / 12);
            engine.render();
        }
        return { before, after: read(), samples: 60, cpuSubmitMs: performance.now() - start };
    });
    check(JSON.stringify(memory.before) === JSON.stringify(memory.after), "60次关键帧采样后双视口几何与纹理计数稳定");
    check(errors.length === 0, `真实画布无未捕获异常：${errors.join("；")}`);
    await page.screenshot({ path: resolve(artifacts, "camera-keys.png") });
    writeFileSync(resolve(artifacts, "camera-keys-result.json"), JSON.stringify({ canvasId, results, sampled, memory }, null, 2));
    console.log(`V3 Agent机位关键帧验收通过：${results.length}项`);
} catch (error) {
    writeFileSync(resolve(artifacts, "camera-keys-failure.html"), await page.content());
    for (const [index, frame] of page.frames().entries())
        writeFileSync(
            resolve(artifacts, `camera-keys-failure-${index}.txt`),
            await frame
                .locator("body")
                .innerText()
                .catch(() => "无法读取"),
        );
    await page.screenshot({ path: resolve(artifacts, "camera-keys-failure.png") });
    throw error;
} finally {
    await browser.close();
}
