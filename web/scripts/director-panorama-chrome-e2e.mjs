/** 真实画布中的正式全景图、世界天气、人工灯光、保存恢复与输出像素验收。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { PREVIS_DEFAULT_WORLD } from "../src/lib/canvas/previs/previs-world.ts";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath);
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const page = await context.newPage();
const results = [],
    errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const artifacts = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifacts, { recursive: true });
const check = (condition, label) => {
    assert.ok(condition, label);
    results.push(label);
    console.log(`PASS ${label}`);
};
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
    const image = await page.evaluate(async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 1024;
        canvas.height = 512;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#cc4010";
        ctx.fillRect(0, 0, 1024, 512);
        ctx.fillStyle = "#1040cc";
        ctx.fillRect(512, 0, 512, 512);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
        const form = new FormData();
        form.append("file", blob, "panorama.png");
        form.append("kind", "image");
        const response = await fetch("/api/resources", { method: "POST", credentials: "include", body: form });
        const body = await response.json();
        if (!response.ok || body.code !== 0) throw Error(body.msg);
        return { id: body.data.resource.id, bytes: blob.size };
    });
    const title = `全景验收 ${randomUUID()}`;
    const assetId = `panorama-${randomUUID()}`;
    await api("PUT", `/assets/${assetId}`, {
        asset: {
            id: assetId,
            kind: "image",
            title,
            status: "confirmed",
            category: "environment",
            tags: [],
            coverUrl: "",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            data: { storageKey: `resource:${image.id}`, dataUrl: `/api/resources/${image.id}/file`, width: 1024, height: 512, bytes: image.bytes, mimeType: "image/png" },
        },
    });
    const scene = createPrevisReproScene();
    scene.world = { ...PREVIS_DEFAULT_WORLD, horizon: false };
    scene.environment = { mode: "panorama", storageKey: `resource:${image.id}`, sourceNodeId: "panorama-source", rotationY: 0.2, exposure: 0, opacity: 1, useAsLighting: false, lightingIntensity: 0.4 };
    const canvasId = `director-panorama-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "导演全景验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "panorama-shot",
                    type: "video",
                    title: "全景镜头",
                    position: { x: 0, y: 0 },
                    width: 520,
                    height: 340,
                    metadata: { workflowKind: "shot", previsSceneId: scene.id, previsShotId: scene.activeShotId, generationMode: "video", status: "idle" },
                },
            },
        ],
    });
    const open = async () => {
        await page.goto(`${origin}/canvas/${canvasId}?director=v3`);
        await page.getByTitle("打开世界引擎", { exact: true }).click({ timeout: 60000 });
        await page.frameLocator('iframe[title="V3 导演编辑器"]').locator("#director-inspector").waitFor({ timeout: 60000 });
        const frame = page.frames().find((item) => item.url().includes("director-desk.html"));
        await frame.waitForFunction((id) => window.__editorDebug?.session.project.lighting?.panorama?.canvasResourceId === id, image.id, { timeout: 60000 });
        await frame.evaluate(() => window.__editorDebug.session.selectScene());
        return frame;
    };
    let frame = await open();
    const sample = async () =>
        frame.evaluate(async () => {
            const { session } = window.__editorDebug;
            const output = await session.renderPreview({ seconds: 0, cameraId: "program", size: 640 });
            const image = new Image();
            image.src = output.dataUrl;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.width;
            canvas.height = image.height;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(image, 0, 0);
            return { pixel: [...ctx.getImageData(Math.floor(image.width / 2), 2, 1, 1).data], surface: [...ctx.getImageData(Math.floor(image.width / 2), Math.floor(image.height * 0.75), 1, 1).data], dataUrl: output.dataUrl };
        });
    const first = await sample();
    writeFileSync(resolve(artifacts, "panorama-initial-output.png"), Buffer.from(first.dataUrl.split(",")[1], "base64"));
    check(Math.max(first.pixel[0], first.pixel[2]) > first.pixel[1] * 1.4, "世界天气开启时正式全景实际进入节目输出像素");
    const rotation = frame.getByRole("spinbutton", { name: "全景旋转", exact: true });
    await rotation.fill("180");
    await rotation.press("Enter");
    const rotated = await sample();
    check(Math.sign(first.pixel[0] - first.pixel[2]) !== Math.sign(rotated.pixel[0] - rotated.pixel[2]), "全景旋转实际改变机位所见的图片方向");
    await rotation.fill("0");
    await rotation.press("Enter");
    check(await frame.evaluate(() => window.__editorDebug.session.engineOrNull.scene.environment === null), "全景默认只做背景，不额外照亮材质");
    const lightingToggle = frame.locator("label").filter({ hasText: "用作环境照明" }).getByRole("switch");
    await lightingToggle.click();
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            session.engineOrNull.render();
            return session.engineOrNull.scene.environment?.isTexture && session.engineOrNull.models.has("repro-light-1");
        }),
        "环境贴图照明实际启用，人工灯光继续存在",
    );
    const strength = frame.getByRole("spinbutton", { name: "全景照明强度", exact: true });
    await strength.fill("4");
    await strength.press("Enter");
    const lit = await sample();
    check(
        lit.surface.slice(0, 3).some((value, index) => Math.abs(value - first.surface[index]) > 2),
        "全景照明实际改变场景表面材质像素",
    );
    const exposure = frame.getByRole("spinbutton", { name: "全景曝光", exact: true });
    await exposure.fill("-2");
    await exposure.press("Enter");
    const darker = await sample();
    check(Math.max(darker.pixel[0], darker.pixel[2]) < Math.max(first.pixel[0], first.pixel[2]) - 10, "全景曝光修改影响正式输出像素");
    await frame.getByText("已保存到服务端", { exact: true }).waitFor({ timeout: 60000 });
    const saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes.find((item) => item.id === scene.id);
    check(saved.directorDocument.scenes[0].state.lighting.panorama.canvasResourceId === image.id && saved.environment.exposure === -2 && saved.environment.useAsLighting, "全景正式身份与光照设置保存到原生文档和读取投影");
    frame = await open();
    check(await frame.evaluate(() => window.__editorDebug.session.project.lighting.panorama.intensity === 0.25), "刷新重开后重新鉴权载入全景并恢复曝光");
    await frame.getByRole("button", { name: "移除全景背景", exact: true }).click();
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            session.engineOrNull.render();
            return !session.project.lighting.panorama && session.engineOrNull.scene.environment === null && session.project.world !== undefined;
        }),
        "移除全景恢复天气天空并清除环境贴图，保留世界设置",
    );
    await frame.evaluate(() => window.__editorDebug.session.undo());
    check(await frame.getByRole("button", { name: "移除全景背景", exact: true }).isVisible(), "撤销移除可直接恢复已准备的全景纹理");
    await frame.getByRole("button", { name: "更换全景背景", exact: true }).click();
    let picker = page.getByRole("dialog").filter({ has: page.getByText("选择全景背景", { exact: true }) });
    await picker.getByRole("button", { name: /取\s*消/ }).click();
    await picker.waitFor({ state: "hidden" });
    check(await frame.getByRole("button", { name: "更换全景背景", exact: true }).isEnabled(), "取消素材库选图保留原背景并恢复操作");
    await frame.getByRole("button", { name: "更换全景背景", exact: true }).click();
    picker = page.getByRole("dialog").filter({ has: page.getByText("选择全景背景", { exact: true }) });
    await picker.locator(".asset-picker-card-action").filter({ hasText: title }).click();
    await picker.locator(".asset-picker-actions .ant-btn-primary").click();
    await picker.waitFor({ state: "hidden" });
    await frame.getByText(title, { exact: true }).waitFor();
    check(await frame.evaluate((id) => window.__editorDebug.session.project.lighting.panorama.canvasResourceId === id, image.id), "正式素材库选图经宿主校验与解码后写入当前戏段");
    const memory = await frame.evaluate(() => {
        const { session } = window.__editorDebug,
            engine = session.engineOrNull;
        const read = () => [engine.editorRenderer.info.memory.geometries, engine.editorRenderer.info.memory.textures, engine.shotRenderer.info.memory.geometries, engine.shotRenderer.info.memory.textures];
        engine.render();
        const before = read();
        for (let i = 0; i < 30; i++) {
            engine.sample(i / 10);
            engine.render();
        }
        return { before, after: read() };
    });
    check(JSON.stringify(memory.before) === JSON.stringify(memory.after), "重复采样全景与天气后双视口几何和纹理计数稳定");
    check(errors.length === 0, `全景页面无未捕获异常：${errors.join("；")}`);
    await page.screenshot({ path: resolve(artifacts, "panorama.png") });
    writeFileSync(resolve(artifacts, "panorama-output.png"), Buffer.from(first.dataUrl.split(",")[1], "base64"));
    writeFileSync(resolve(artifacts, "panorama-result.json"), JSON.stringify({ canvasId, passed: results.length, results, pixels: { first: first.pixel, darker: darker.pixel }, memory }, null, 2));
    console.log(`V3 全景验收通过：${results.length} 项`);
} finally {
    await browser.close();
}
