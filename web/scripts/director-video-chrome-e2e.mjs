/** 验收真实画布的视频编码、正式上传、节点连线和刷新重读，不使用模拟媒体回调。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { directorWorkflowActions } from "./director-workflow-actions.mjs";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath, "需要 Chrome");
const authState = directorAuthState;
assert.ok(existsSync(authState), "先运行 test:director:product 创建隔离本地验收会话");
const artifactDir = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifactDir, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: authState });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const results = [];
const check = (condition, message) => {
    assert.ok(condition, message);
    results.push(message);
    console.log(`PASS ${message}`);
};
const api = async (method, path, data) => {
    const result = await page.evaluate(
        async ({ method, path, data }) => {
            const response = await fetch(`/api${path}`, { method, credentials: "include", headers: data ? { "Content-Type": "application/json" } : {}, body: data ? JSON.stringify(data) : undefined });
            return { ok: response.ok, body: await response.json() };
        },
        { method, path, data },
    );
    assert.ok(result.ok && result.body.code === 0, `${method} ${path}: ${result.body.msg}`);
    return result.body.data;
};
try {
    await page.goto(origin);
    assert.ok((await api("GET", "/auth/session")).user, "本地验收会话已失效");
    const scene = createPrevisReproScene();
    scene.cameras[0].moves = [{ id: "legacy-push", technique: "push_in", start: 0, duration: 2, params: { distance: 1 } }];
    const canvasId = `director-video-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "V3 视频回写验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "video-shot",
                    type: "video",
                    title: "视频验收镜头",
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
    check(
        await frame.evaluate((id) => {
            const { session } = window.__editorDebug;
            session.seek(0);
            const before = session.engineOrNull.shotCameraFor(id).position.clone();
            session.seek(2);
            const distance = before.distanceTo(session.engineOrNull.shotCameraFor(id).position);
            session.seek(0);
            return Math.abs(distance - 1) < 1e-6 && session.project.entities.find((item) => item.id === id).camera.worldMoves[0].id === "legacy-push";
        }, scene.cameras[0].id),
        "旧工程的语义运镜自动迁入原生轨道，并驱动真实摄影机移动一米",
    );
    const workflow = await directorWorkflowActions(page, frame, check);
    await page.screenshot({ path: resolve(artifactDir, "workflow-desktop.png") });
    await frame.getByRole("button", { name: "输出", exact: true }).click();
    await frame.getByRole("menuitem", { name: "导出运镜视频", exact: true }).click();
    const dialog = frame.getByRole("dialog", { name: "导出运镜视频", exact: true });
    const cameraName = await frame.evaluate((id) => window.__editorDebug.session.project.entities.find((item) => item.id === id).name, workflow.cameraId);
    await dialog.getByRole("combobox", { name: "输出内容", exact: true }).click();
    await frame.getByText(cameraName, { exact: true }).last().click();
    const end = dialog.getByRole("spinbutton", { name: "结束 / 秒", exact: true });
    await end.fill(String(workflow.duration));
    await end.press("Enter");
    const selectedEnd = Number(await end.inputValue());
    await dialog.getByRole("combobox", { name: "分辨率", exact: true }).click();
    await frame.getByText("360p 级", { exact: true }).click();
    await dialog.getByRole("combobox", { name: "视频格式", exact: true }).click();
    await frame.getByText("WebM / VP9", { exact: true }).click();
    await dialog.getByRole("button", { name: "导出视频", exact: true }).click();
    await dialog.waitFor({ state: "hidden", timeout: 120_000 });
    check(await frame.evaluate(() => !window.__editorDebug.store.getState().busy && !window.__editorDebug.session.engineOrNull.exporting), "视频实际编码并收到宿主保存确认，释放导演台编辑占用");
    const project = (await api("GET", `/canvas-projects/${canvasId}`)).project;
    const savedScene = project.previsScenes.find((item) => item.id === scene.id);
    const savedEntities = savedScene.directorDocument.scenes.find((item) => item.id === savedScene.directorDocument.activeSceneId).state.entities;
    check(
        savedEntities.find((item) => item.id === workflow.actorId)?.path?.points.length === 3 &&
            savedEntities.find((item) => item.id === workflow.actorId)?.clips.length === 2 &&
            savedEntities.some((item) => item.id === workflow.propId) &&
            savedEntities.find((item) => item.id === workflow.cameraId)?.camera?.worldMoves?.length === 1,
        "人工角色、道具、走位、动作分割与机位运镜随视频交付保存到同一权威文档",
    );
    const shot = project.nodes.find((item) => item.id === "video-shot");
    const video = project.nodes.find((item) => item.id === shot.metadata?.previsClayVideoNodeId);
    check(video?.metadata?.storageKey?.startsWith("resource:") && video.metadata.assetId, "视频作为正式素材保存，并绑定原镜头的视频节点");
    writeFileSync(
        resolve(artifactDir, "video-source-check.json"),
        JSON.stringify({ expected: { cameraId: workflow.cameraId, duration: workflow.duration, cameraName }, actual: video.metadata.previsDirectorOutput, prompt: video.metadata.prompt }, null, 2),
    );
    check(
        video.metadata.previsDirectorOutput?.version === 1 &&
            video.metadata.previsDirectorOutput.cameraId === workflow.cameraId &&
            video.metadata.previsDirectorOutput.duration === workflow.duration &&
            video.metadata.previsDirectorOutput.range.end === selectedEnd &&
            Math.max(video.metadata.previsDirectorOutput.width, video.metadata.previsDirectorOutput.height) === 640 &&
            video.metadata.prompt.includes(cameraName) &&
            video.metadata.prompt.includes("源动作"),
        "独立机位视频持久保存所选机位、时间范围、尺寸与原生动作提示词",
    );
    check(
        project.connections.some((item) => item.fromNodeId === video.id && item.toNodeId === shot.id),
        "视频参考节点实际连接到原镜头",
    );
    const media = await page.evaluate(async (storageKey) => {
        const response = await fetch(`/api/resources/${storageKey.slice("resource:".length)}/file`, { credentials: "include" });
        if (!response.ok) throw Error("视频正式资源不可读取");
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const element = document.createElement("video");
        try {
            element.src = url;
            await new Promise((resolve, reject) => {
                element.onloadedmetadata = resolve;
                element.onerror = () => reject(Error("浏览器无法解码回写视频"));
            });
            await new Promise((resolve, reject) => {
                element.onseeked = resolve;
                element.onerror = () => reject(Error("浏览器无法读取视频中间帧"));
                element.currentTime = Math.min(0.25, element.duration / 2);
            });
            const canvas = document.createElement("canvas");
            canvas.width = element.videoWidth;
            canvas.height = element.videoHeight;
            const drawing = canvas.getContext("2d");
            drawing.drawImage(element, 0, 0);
            const pixels = drawing.getImageData(0, 0, canvas.width, canvas.height).data;
            const shades = new Set();
            for (let offset = 0; offset < pixels.length; offset += 4 * 13) shades.add(`${pixels[offset]},${pixels[offset + 1]},${pixels[offset + 2]}`);
            return { bytes: blob.size, duration: element.duration, width: element.videoWidth, height: element.videoHeight, type: blob.type, middleFrameColors: shades.size };
        } finally {
            element.removeAttribute("src");
            element.load();
            URL.revokeObjectURL(url);
        }
    }, video.metadata.storageKey);
    check(media.bytes > 100 && Math.max(media.width, media.height) === 640 && Math.min(media.width, media.height) === 360 && Math.abs(media.duration - workflow.duration) < 0.1, "正式资源重新下载后可解码，实际时长覆盖整场编排且分辨率符合导出范围");
    check(media.middleFrameColors > 5, "重新解码视频中间帧得到实际场景画面");
    await page.reload();
    await page.getByTitle("打开世界引擎", { exact: true }).waitFor({ timeout: 60_000 });
    const restored = (await api("GET", `/canvas-projects/${canvasId}`)).project;
    check(
        restored.nodes.some((item) => item.id === video.id && item.metadata.storageKey === video.metadata.storageKey),
        "刷新画布后保留视频节点与正式资源身份",
    );
    await page.getByTitle("打开世界引擎", { exact: true }).click();
    const restoredFrame = await (await page.waitForSelector('iframe[title="V3 导演编辑器"]')).contentFrame();
    await restoredFrame.waitForFunction(() => window.__editorDebug?.store.getState().engineReady, undefined, { timeout: 60_000 });
    check(
        await restoredFrame.evaluate(({ actorId, cameraId }) => {
            const { session } = window.__editorDebug;
            const actor = session.project.entities.find((item) => item.id === actorId);
            const camera = session.project.entities.find((item) => item.id === cameraId);
            session.seek(0);
            const before = session.engineOrNull.models.get(actorId).position.clone();
            session.seek(2);
            return actor?.clips.length === 2 && camera?.camera?.worldMoves?.length === 1 && before.distanceTo(session.engineOrNull.models.get(actorId).position) > 0.1;
        }, workflow),
        "刷新后重开导演台仍可播放人工编排的角色走位与运镜",
    );
    check(!errors.length, `真实视频链路无未捕获异常：${errors.join("；")}`);
    writeFileSync(resolve(artifactDir, "video-result.json"), JSON.stringify({ canvasId, passed: results.length, results, media, workflow }, null, 2));
    console.log(`V3 真实视频验收通过：${results.length} 项`);
} catch (error) {
    await page.screenshot({ path: resolve(artifactDir, "video-failure.png") }).catch(() => {});
    writeFileSync(
        resolve(artifactDir, "video-failure.txt"),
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
