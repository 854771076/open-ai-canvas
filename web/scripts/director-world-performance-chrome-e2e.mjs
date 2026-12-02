/** 本机真实画布的大布景性能采样；保留真实渲染后端，不把提交时间当GPU完成时间。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { createPrevisLayoutObject } from "../src/lib/canvas/previs/previs-scene.ts";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname));
const software = process.env.DIRECTOR_PERF_SOFTWARE === "1";
const layoutSize = Number(process.env.DIRECTOR_PERF_SIZE || 1200);
assert.ok(Number.isFinite(layoutSize) && layoutSize >= 160 && layoutSize <= 1200);
const shadowQuality = process.env.DIRECTOR_PERF_SHADOW || "medium";
assert.ok(["off", "low", "medium", "high"].includes(shadowQuality));
const previewQuality = process.env.DIRECTOR_PERF_PREVIEW || "full";
assert.ok(["full", "draft"].includes(previewQuality));
const monitor = process.env.DIRECTOR_PERF_MONITOR || "collapsed";
assert.ok(["collapsed", "expanded"].includes(monitor));
const profile = process.env.DIRECTOR_PERF_PROFILE === "1";
const artifacts = resolve(`../.local/cache/verify/director-v3/world-performance-${software ? "software" : "native"}-${layoutSize}-${shadowQuality}-${previewQuality}-${monitor}${profile ? "-profile" : ""}`);
mkdirSync(artifacts, { recursive: true });
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((path) => path && existsSync(path));
assert.ok(executablePath);
const browser = await chromium.launch({ executablePath, headless: true, args: software ? ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] : [] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const page = await context.newPage();
page.setDefaultTimeout(60000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const api = async (method, path, data) => {
    const response = await page.request.fetch(`${origin}/api${path}`, { method, data }),
        body = await response.json();
    assert.ok(response.ok() && body.code === 0, body.msg);
    return body.data;
};
const scene = createPrevisReproScene(),
    layout = createPrevisLayoutObject({ name: `${layoutSize}米古代城池`, layout: { template: "ancient_city", size: layoutSize, seed: 1, density: 0.5, crowd: true } });
scene.objects = [layout];
scene.lights = [];
scene.world = { timeOfDay: 12, weather: "clear", ground: "grass", groundSize: 4000, horizon: true };
const canvasId = `director-world-performance-${randomUUID()}`;
try {
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "大布景光影性能验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "world-shot",
                    type: "video",
                    title: "古城光影性能",
                    position: { x: 0, y: 0 },
                    width: 520,
                    height: 340,
                    metadata: { workflowKind: "shot", previsSceneId: scene.id, previsShotId: scene.activeShotId, generationMode: "video", status: "idle" },
                },
            },
        ],
    });
    await page.goto(`${origin}/canvas/${canvasId}`);
    const launcher = page.locator(".canvas-agent-launcher");
    await launcher.waitFor({ state: "visible" });
    await page.getByTitle("打开世界引擎", { exact: true }).click();
    await page.frameLocator('iframe[title="V3 导演编辑器"]').locator("#director-inspector").waitFor();
    const frame = page.frames().find((frame) => frame.url().includes("director-desk.html"));
    await frame.waitForFunction(() => window.__editorDebug?.store.getState().engineReady);
    await launcher.waitFor({ state: "hidden" });
    const avatar = await page.locator("video.canvas-agent-video-source").evaluateAll((videos) => videos.map((video) => ({ paused: video.paused, time: video.currentTime })));
    assert.ok(
        avatar.every((video) => video.paused),
        "导演台遮挡的形象视频必须暂停解码和抠像",
    );
    if (monitor === "expanded") await frame.getByRole("button", { name: "展开机位预览", exact: true }).click();
    await frame.evaluate((id) => {
        const { session } = window.__editorDebug;
        session.selectEntity(id);
        session.focusSelected();
        session.selectScene();
    }, layout.id);
    await frame.getByRole("combobox", { name: "阴影质量", exact: true }).click();
    await frame
        .locator(".ant-select-dropdown:visible .ant-select-item-option-content")
        .filter({ hasText: new RegExp(`^${{ off: "关闭阴影", low: "低 · 512", medium: "中 · 2048", high: "高 · 4096" }[shadowQuality]}$`) })
        .click();
    await frame.getByRole("button", { name: "视图选项", exact: true }).click();
    const draftSwitch = frame.getByRole("switch", { name: "草稿预览", exact: true });
    if ((await draftSwitch.getAttribute("aria-checked")) !== String(previewQuality === "draft")) await draftSwitch.click();
    await frame.getByRole("button", { name: "视图选项", exact: true }).click();
    const reports = [];
    const profiler = profile ? await context.newCDPSession(page) : null;
    if (profiler) await profiler.send("Profiler.enable");
    for (const weather of ["clear", "snow", "storm"]) {
        const control = frame.getByRole("combobox", { name: "世界天气", exact: true });
        await control.click();
        await frame
            .locator(".ant-select-dropdown:visible .ant-select-item-option-content")
            .filter({ hasText: new RegExp(`^${{ clear: "晴", snow: "雪", storm: "雷雨" }[weather]}$`) })
            .click();
        await frame.waitForFunction(() => {
            const state = window.__editorDebug.store.getState();
            return state.hostSavePhase === "saved" && state.hostSaveRevision >= state.revision;
        });
        if (profiler) await profiler.send("Profiler.start");
        const result = await frame.evaluate(async () => {
            const { session } = window.__editorDebug,
                engine = session.engineOrNull,
                gl = engine.editorRenderer.getContext(),
                shot = engine.shotRenderer.getContext();
            const ext = gl.getExtension("WEBGL_debug_renderer_info"),
                renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown";
            const samples = [],
                submissions = [],
                intervals = [];
            let previous = 0;
            // 先完成编译和上传；gl.finish仅用于离线诊断，不进入产品渲染循环。
            for (let i = 0; i < 3; i++) {
                session.seek(i / 30, true);
                engine.sample(i / 30);
                engine.render(true);
                gl.finish();
                shot.finish();
                await new Promise(requestAnimationFrame);
            }
            for (let i = 0; i < 60; i++) {
                const now = await new Promise(requestAnimationFrame);
                if (previous) intervals.push(now - previous);
                previous = now;
                const start = performance.now();
                engine.editorCamera.position.applyAxisAngle(engine.orbit.target.clone().set(0, 1, 0), 0.002);
                engine.orbit.update();
                session.seek((i + 3) / 30, true);
                engine.sample((i + 3) / 30);
                engine.render(true);
                submissions.push(performance.now() - start);
                gl.finish();
                shot.finish();
                samples.push(performance.now() - start);
            }
            const percentiles = (values) => {
                const sorted = values.slice().sort((a, b) => a - b);
                return { p50: sorted[Math.floor(sorted.length * 0.5)], p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))], max: sorted.at(-1) };
            };
            let instances = 0,
                batches = 0;
            engine.models.forEach((root) =>
                root.traverse((node) => {
                    if (node.isInstancedMesh) {
                        instances += node.count;
                        batches++;
                    }
                }),
            );
            const canvas = engine.editorRenderer.domElement;
            const playback = [],
                longTasks = [];
            const observer = new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) longTasks.push({ start: entry.startTime, duration: entry.duration });
            });
            observer.observe({ type: "longtask" });
            session.seek(0);
            window.__editorDebug.store.getState().patch({ playing: true, loop: true });
            try {
                let previous = await new Promise(requestAnimationFrame);
                for (let i = 0; i < 90; i++) {
                    const now = await new Promise(requestAnimationFrame);
                    playback.push(now - previous);
                    previous = now;
                }
            } finally {
                window.__editorDebug.store.getState().patch({ playing: false });
                session.seek(0);
                observer.disconnect();
            }
            const idle = [];
            let idlePrevious = await new Promise(requestAnimationFrame);
            for (let i = 0; i < 90; i++) {
                const now = await new Promise(requestAnimationFrame);
                idle.push(now - idlePrevious);
                idlePrevious = now;
            }
            return {
                renderer,
                weather: session.project.world.weather,
                world: session.project.world,
                shadowQuality: session.project.lighting.quality,
                previewQuality: engine.previewQuality,
                viewport: { width: canvas.width, height: canvas.height },
                monitor: { width: engine.shotRenderer.domElement.clientWidth, height: engine.shotRenderer.domElement.clientHeight },
                instances,
                batches,
                submissionMs: percentiles(submissions),
                completedFrameMs: percentiles(samples),
                rafIntervalMs: percentiles(intervals),
                playbackIntervalMs: percentiles(playback),
                idleIntervalMs: percentiles(idle),
                playbackLongTasks: longTasks,
                editor: { memory: { ...engine.editorRenderer.info.memory }, calls: engine.editorRenderer.info.render.calls, triangles: engine.editorRenderer.info.render.triangles },
                shot: { memory: { ...engine.shotRenderer.info.memory }, calls: engine.shotRenderer.info.render.calls },
            };
        });
        if (profiler) {
            const result = await profiler.send("Profiler.stop");
            writeFileSync(resolve(artifacts, `${weather}.cpuprofile`), JSON.stringify(result.profile));
        }
        assert.equal(result.weather, weather);
        assert.equal(result.shadowQuality, shadowQuality);
        assert.equal(result.previewQuality, previewQuality);
        assert.ok(result.instances > result.batches && result.batches > 0);
        assert.ok(Number.isFinite(result.completedFrameMs.p95));
        assert.equal(result.monitor.width > 0, monitor === "expanded", "监看展开状态必须与采样场景一致");
        reports.push(result);
        await page.screenshot({ path: resolve(artifacts, `${weather}.png`) });
        console.log(
            JSON.stringify({
                weather,
                renderer: result.renderer,
                completedFrameMs: result.completedFrameMs,
                rafIntervalMs: result.rafIntervalMs,
                playbackIntervalMs: result.playbackIntervalMs,
                idleIntervalMs: result.idleIntervalMs,
                playbackLongTasks: result.playbackLongTasks,
                instances: result.instances,
                batches: result.batches,
            }),
        );
    }
    const pausedAvatar = await page.locator("video.canvas-agent-video-source").evaluateAll((videos) => videos.map((video) => ({ paused: video.paused, time: video.currentTime })));
    assert.deepEqual(pausedAvatar, avatar, "三种天气播放期间后台形象不能继续消耗视频帧");
    await frame.getByRole("button", { name: "打开 Agent", exact: true }).click();
    await page.locator(".canvas-agent-panel").waitFor({ state: "visible" });
    await page.screenshot({ path: resolve(artifacts, "agent-open.png") });
    await page.locator(".canvas-agent-panel").getByRole("button", { name: "收起 Agent", exact: true }).click();
    await page.locator(".canvas-agent-panel").waitFor({ state: "hidden" });
    await frame.getByRole("button", { name: "返回画布", exact: true }).click();
    await launcher.waitFor({ state: "visible" });
    if (avatar.length) await page.waitForFunction(() => [...document.querySelectorAll("video.canvas-agent-video-source")].some((video) => !video.paused));
    await page.screenshot({ path: resolve(artifacts, "canvas-avatar-restored.png") });
    assert.deepEqual(errors, []);
    writeFileSync(
        resolve(artifacts, "result.json"),
        JSON.stringify(
            {
                canvasId,
                reports,
                errors,
                avatarLifecycle: { videos: avatar.length, pausedDuringEditing: avatar.length > 0, frozenAcrossWeatherRuns: avatar.length > 0, agentEntryOpened: true, launcherRestoredOnClose: true },
                scope: `1440×1000真实画布，4km地表、${layoutSize}m古城、${monitor === "expanded" ? "双视口" : "导演视口（监看收起）"}；3帧暖机、60帧提交与finish诊断、90帧自然播放与90帧静止间隔。${profile ? "启用CPU采样，耗时仅用于定位，须关闭采样后重测性能。" : ""}finish改变流水线，耗时不作为自然播放帧率；GPU型号来自WebGL运行时。`,
            },
            null,
            2,
        ),
    );
} catch (error) {
    await page.screenshot({ path: resolve(artifacts, "failure.png") });
    throw error;
} finally {
    await browser.close();
}
