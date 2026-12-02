/** 使用真实 WebGL 和真实账号画布校验数据通道数值、回写及预览恢复。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath);
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const page = await context.newPage();
const errors = [],
    results = [];
page.on("pageerror", (error) => errors.push(error.message));
const check = (condition, message) => {
    assert.ok(condition, message);
    results.push(message);
    console.log(`PASS ${message}`);
};
const artifactDir = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifactDir, { recursive: true });
const api = async (method, path, data) => {
    const result = await page.evaluate(
        async ({ method, path, data }) => {
            const response = await fetch(`/api${path}`, { method, credentials: "include", headers: data ? { "Content-Type": "application/json" } : {}, body: data ? JSON.stringify(data) : undefined });
            return { ok: response.ok, body: await response.json() };
        },
        { method, path, data },
    );
    assert.ok(result.ok && result.body.code === 0, `${path}: ${result.body.msg}`);
    return result.body.data;
};
try {
    await page.goto(origin);
    const scene = createPrevisReproScene();
    scene.shots[0].aspectRatio = "1:1";
    scene.world = { timeOfDay: 12, weather: "snow", ground: "white", groundSize: 1000, horizon: true };
    scene.objects = [scene.objects[0]];
    scene.objects[0].transform.position = [0, 0, 0];
    scene.objects[0].color = "#ff0000";
    scene.cameras[0].transform.position = [0, 0, 10];
    scene.cameras[0].target = [0, 0, 0];
    const canvasId = `director-channels-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "辅助通道验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "channel-shot",
                    type: "video",
                    title: "通道镜头",
                    position: { x: 0, y: 0 },
                    width: 520,
                    height: 340,
                    metadata: { workflowKind: "shot", previsSceneId: scene.id, previsShotId: scene.activeShotId, generationMode: "video", status: "idle" },
                },
            },
        ],
    });
    await page.goto(`${origin}/canvas/${canvasId}?director=v3`);
    await page.getByTitle("打开世界引擎", { exact: true }).click({ timeout: 60_000 });
    const frame = await (await page.waitForSelector('iframe[title="V3 导演编辑器"]')).contentFrame();
    await frame.waitForFunction(() => window.__editorDebug?.store.getState().engineReady, undefined, { timeout: 60_000 });
    await frame.getByText("已保存到服务端", { exact: true }).waitFor({ timeout: 60_000 });
    const render = (mode, time = 0, size = [320, 320]) =>
        frame.evaluate(
            ({ mode, time, size: [width, height] }) => {
                const { session } = window.__editorDebug,
                    engine = session.engineOrNull;
                const before = JSON.stringify(session.history.document()),
                    previousTime = engine.time;
                engine.exporting = true;
                try {
                    const source = engine.renderOutput(time, width, height, "program", { renderMode: mode, depthNear: 0, depthFar: 20 });
                    const canvas = document.createElement("canvas");
                    canvas.width = width;
                    canvas.height = height;
                    const drawing = canvas.getContext("2d");
                    drawing.drawImage(source, 0, 0);
                    const pixels = drawing.getImageData(0, 0, width, height).data;
                    let white = 0,
                        hash = 0;
                    for (let i = 0; i < pixels.length; i += 4) {
                        if (pixels[i] > 220 && pixels[i + 1] > 220 && pixels[i + 2] > 220) white++;
                        hash = (hash * 31 + pixels[i] + pixels[i + 1] + pixels[i + 2]) >>> 0;
                    }
                    return {
                        center: [...drawing.getImageData(Math.floor(width / 2), Math.floor(height / 2), 1, 1).data],
                        white,
                        hash,
                        unchanged: JSON.stringify(session.history.document()) === before,
                        materialRestored: engine.scene.overrideMaterial === null,
                        targetRestored: engine.shotRenderer.getRenderTarget() === null,
                    };
                } finally {
                    engine.restorePreview(previousTime);
                }
            },
            { mode, time, size },
        );
    const initial = await render("depth", 0, [300, 150]);
    check(
        initial.center.slice(0, 3).every((value) => Math.abs(value - 134) <= 2),
        "首次 300 × 150 输出正确分配数据目标，不误用浏览器画布默认尺寸",
    );
    const depth = await render("depth"),
        laterDepth = await render("depth", 3),
        normal = await render("normal"),
        clay = await render("clay"),
        beauty = await render("beauty");
    check(
        depth.center.slice(0, 3).every((value) => Math.abs(value - 134) <= 2),
        `深度使用真实 9.5 米距离与固定 0–20 米范围，原始像素 ${depth.center}`,
    );
    check(depth.hash === laterDepth.hash, "同一静态场景在降雪动画不同时间保持相同深度，天空与降水不污染数据通道");
    check(Math.abs(normal.center[0] - 128) <= 2 && Math.abs(normal.center[1] - 128) <= 2 && normal.center[2] >= 253, `正面法线保持原始线性编码，像素 ${normal.center}`);
    check(beauty.center[0] > beauty.center[1] * 1.5 && Math.abs(clay.center[0] - clay.center[1]) < 35, "整场白模替换物体材质，输出后恢复原红色材质");
    check(
        [depth, normal, clay, beauty].every((item) => item.unchanged && item.materialRestored && item.targetRestored),
        "各通道不改工程，并恢复原材质、渲染目标及主视口状态",
    );
    const capture = async (label) => {
        await frame.getByRole("button", { name: "输出", exact: true }).click();
        await frame.getByText(label, { exact: true }).click();
        await frame.waitForFunction(() => !window.__editorDebug.store.getState().busy);
    };
    await capture("深度（0–30 米）");
    const savedDepth = (await api("GET", `/canvas-projects/${canvasId}`)).project;
    const image = savedDepth.nodes.find((item) => item.type === "image" && item.metadata?.assetTags?.includes("深度"));
    check(image?.metadata?.assetId && image.metadata.storageKey.startsWith("resource:") && savedDepth.connections.length === 0, "深度截图通过人工入口保存正式素材，控制图不自动连接普通生成节点");
    const persistedPixel = await page.evaluate(async (key) => {
        const response = await fetch(`/api/resources/${key.slice(9)}/file`, { credentials: "include" });
        if (!response.ok) throw Error("控制图不可读取");
        const blob = await response.blob(),
            bitmap = await createImageBitmap(blob),
            canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        return { type: blob.type, center: [...ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data] };
    }, image.metadata.storageKey);
    check(persistedPixel.type === "image/png" && persistedPixel.center.slice(0, 3).every((value) => Math.abs(value - 174) <= 2), "正式 PNG 重读保留 0–30 米深度像素，不经过有损压缩");
    await frame.getByRole("button", { name: "输出", exact: true }).click();
    await frame.getByRole("menuitem", { name: "导出运镜视频", exact: true }).click();
    const emptyPose = frame.getByRole("dialog", { name: "导出运镜视频", exact: true });
    await emptyPose.getByRole("combobox", { name: "画面", exact: true }).click();
    await frame.locator(".ant-select-dropdown:visible").getByText("姿态骨架", { exact: true }).click();
    await emptyPose.getByRole("alert").filter({ hasText: "骨架" }).waitFor();
    check(await emptyPose.getByRole("button", { name: "导出视频", exact: true }).isDisabled(), "无骨架时预览明确说明原因并阻止空白姿态视频");
    await emptyPose.getByRole("button", { name: /^取\s*消$/ }).click();
    await emptyPose.waitFor({ state: "hidden" });
    await frame.getByRole("button", { name: "资产", exact: true }).click();
    await frame.getByPlaceholder("搜索白模资产", { exact: true }).fill("标准成年人物");
    await frame.locator('.asset-card[title="标准成年人物"]').click();
    const pose = await render("pose");
    check(pose.white > 10, "姿态通道从真实人物关节生成骨架，而非场景网格线框");
    await capture("姿态骨架");
    const videos = [];
    for (const mode of ["深度", "法线", "姿态骨架"]) {
        await frame.getByRole("button", { name: "输出", exact: true }).click();
        await frame.getByRole("menuitem", { name: "导出运镜视频", exact: true }).click();
        const dialog = frame.getByRole("dialog", { name: "导出运镜视频", exact: true });
        await dialog.getByRole("spinbutton", { name: "结束 / 秒", exact: true }).fill("0.25");
        await dialog.getByRole("spinbutton", { name: "结束 / 秒", exact: true }).press("Enter");
        for (const [label, option] of [
            ["分辨率", "360p 级"],
            ["视频格式", "WebM / VP9"],
            ["画面", mode],
        ]) {
            await dialog.getByRole("combobox", { name: label, exact: true }).click();
            await frame.locator(".ant-select-dropdown:visible").getByText(option, { exact: true }).click();
        }
        if (mode === "深度") {
            const near = dialog.getByRole("spinbutton", { name: "深度近端 / 米", exact: true });
            await near.fill("30");
            await near.press("Enter");
            check(await dialog.getByRole("button", { name: "导出视频", exact: true }).isDisabled(), "倒置或零长度深度范围不能开始编码");
            await dialog.getByRole("combobox", { name: "画面", exact: true }).click();
            await frame.locator(".ant-select-dropdown:visible").getByText("成片", { exact: true }).click();
            check(await dialog.getByRole("button", { name: "导出视频", exact: true }).isEnabled(), "无效深度范围不阻断切回成片输出");
            await dialog.getByRole("combobox", { name: "画面", exact: true }).click();
            await frame.locator(".ant-select-dropdown:visible").getByText("深度", { exact: true }).click();
            await near.fill("0");
            await near.press("Enter");
        }
        await dialog.getByRole("button", { name: "导出视频", exact: true }).click();
        await dialog.waitFor({ state: "hidden", timeout: 120_000 });
        const saved = (await api("GET", `/canvas-projects/${canvasId}`)).project;
        const video = saved.nodes.find((item) => item.type === "video" && item.metadata?.assetTags?.includes("导演台控制视频") && item.metadata.assetTags.includes(mode));
        check(
            video?.metadata?.assetId && video.metadata.storageKey.startsWith("resource:") && saved.connections.length === 0 && !saved.nodes.find((item) => item.id === "channel-shot").metadata.previsClayVideoNodeId,
            `${mode}视频保存为独立控制素材，不覆盖成片引用或自动连入普通参考链`,
        );
        const decoded = await page.evaluate(async (key) => {
            const response = await fetch(`/api/resources/${key.slice(9)}/file`, { credentials: "include" });
            if (!response.ok) throw Error("控制视频不可读取");
            const blob = await response.blob(),
                url = URL.createObjectURL(blob),
                element = document.createElement("video");
            try {
                element.src = url;
                await new Promise((resolve, reject) => {
                    element.onloadedmetadata = resolve;
                    element.onerror = () => reject(Error("控制视频不可解码"));
                });
                await new Promise((resolve, reject) => {
                    element.onseeked = resolve;
                    element.onerror = () => reject(Error("控制视频不能跳帧"));
                    element.currentTime = 0.125;
                });
                const canvas = document.createElement("canvas");
                canvas.width = element.videoWidth;
                canvas.height = element.videoHeight;
                const ctx = canvas.getContext("2d");
                ctx.drawImage(element, 0, 0);
                const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
                let white = 0;
                for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 200 && pixels[i + 1] > 200 && pixels[i + 2] > 200) white++;
                return { duration: element.duration, center: [...ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data], white };
            } finally {
                element.removeAttribute("src");
                element.load();
                URL.revokeObjectURL(url);
            }
        }, video.metadata.storageKey);
        check(
            Math.abs(decoded.duration - 0.25) < 0.05 &&
                (mode === "深度" ? decoded.center.slice(0, 3).every((value) => Math.abs(value - 174) < 5) : mode === "法线" ? Math.abs(decoded.center[0] - 128) < 5 && Math.abs(decoded.center[1] - 128) < 5 && decoded.center[2] > 250 : decoded.white > 10),
            `${mode}正式视频可重新解码，中间帧保留相应通道内容`,
        );
        videos.push({ mode, ...decoded });
    }
    const resources = await frame.evaluate(() => {
        const engine = window.__editorDebug.session.engineOrNull;
        const cycle = () => {
            for (const mode of ["depth", "normal", "pose", "clay"]) engine.renderOutput(0, 320, 320, "program", { renderMode: mode });
        };
        engine.exporting = true;
        try {
            cycle();
            const before = { ...engine.shotRenderer.info.memory };
            for (let i = 0; i < 5; i++) cycle();
            return { before, after: { ...engine.shotRenderer.info.memory } };
        } finally {
            engine.restorePreview(0);
        }
    });
    check(JSON.stringify(resources.before) === JSON.stringify(resources.after), "五轮通道切换后 GPU 几何与纹理计数不增长");
    check(!errors.length, `真实通道浏览器无运行异常：${errors.join("；")}`);
    writeFileSync(resolve(artifactDir, "channels-result.json"), JSON.stringify({ canvasId, passed: results.length, results, depth, normal, clay, beauty, pose, persistedPixel, videos, resources }, null, 2));
    console.log(`V3 辅助通道验收通过：${results.length} 项`);
} catch (error) {
    await page.screenshot({ path: resolve(artifactDir, "channels-failure.png") }).catch(() => {});
    writeFileSync(
        resolve(artifactDir, "channels-failure.txt"),
        (
            await Promise.all(
                page.frames().map((frame) =>
                    frame
                        .locator("body")
                        .innerText()
                        .catch(() => ""),
                ),
            )
        ).join("\n"),
    );
    throw error;
} finally {
    await browser.close();
}
