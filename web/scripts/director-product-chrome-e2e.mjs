/** 使用隔离本地后端验收真实登录、画布、服务端保存和重新加载；不调用收费生成。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { directorStorageStatePath } from "./director-browser-state.mjs";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname), "此脚本只允许隔离本地服务");
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath, "需要 Chrome");
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const artifactDir = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifactDir, { recursive: true });
const authState = directorStorageStatePath();
mkdirSync(resolve(authState, ".."), { recursive: true });
const results = [];
let modelBoundsPerformance;
const check = (condition, name) => {
    assert.ok(condition, name);
    results.push(name);
    console.log(`PASS ${name}`);
};
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ...(existsSync(authState) ? { storageState: authState } : {}) });
const page = await context.newPage();
const api = async (method, path, data) => {
    const result = await page.evaluate(
        async ({ method, path, data }) => {
            const response = await fetch(`/api${path}`, { method, credentials: "include", headers: data ? { "Content-Type": "application/json" } : {}, body: data ? JSON.stringify(data) : undefined });
            return { ok: response.ok, body: await response.json() };
        },
        { method, path, data },
    );
    assert.equal(result.ok && result.body.code === 0, true, `${method} ${path}: ${result.body.msg}`);
    return result.body.data;
};
try {
    await page.goto(origin);
    let settings;
    const startupDeadline = Date.now() + 30_000;
    while (!settings && Date.now() < startupDeadline) {
        try {
            settings = await api("GET", "/auth/settings");
        } catch {
            await new Promise((resolve) => setTimeout(resolve, 250));
        }
    }
    assert.ok(settings, "本地后端尚未就绪");
    if (process.env.DIRECTOR_TEST_USERNAME && process.env.DIRECTOR_TEST_PASSWORD) {
        await api("POST", "/auth/login", { username: process.env.DIRECTOR_TEST_USERNAME, password: process.env.DIRECTOR_TEST_PASSWORD });
    } else if (settings.firstUser) {
        await api("POST", "/auth/register", { username: `director_${Date.now()}`, password: `Director-${randomUUID()}!`, acceptedTerms: true });
    } else {
        const session = await api("GET", "/auth/session");
        assert.ok(session.user, "请使用新的隔离数据目录，或设置 DIRECTOR_TEST_USERNAME / DIRECTOR_TEST_PASSWORD");
    }
    // 仅在被 Git 忽略的本地调试目录保留测试会话，失败重试不需要重建账号；禁止记录到报告。
    writeFileSync(authState, JSON.stringify(await context.storageState()), { mode: 0o600 });
    chmodSync(authState, 0o600);
    const scene = createPrevisReproScene();
    const modelResourceId = await page.evaluate(async () => {
        const positions = new Float32Array([0, 0, 0, 4, 0, 0, 4, 2, 0, 0, 2, 0, 0, 0, 1, 4, 0, 1, 4, 2, 1, 0, 2, 1]);
        const indices = new Uint16Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5]);
        const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]);
        const times = new Float32Array([0, 1]);
        const translations = new Float32Array([0, 0, 0, 0, 0, 2]);
        const uvOffset = positions.byteLength + indices.byteLength;
        const timeOffset = uvOffset + uv.byteLength;
        const translationOffset = timeOffset + times.byteLength;
        const binary = new Uint8Array(translationOffset + translations.byteLength);
        binary.set(new Uint8Array(positions.buffer));
        binary.set(new Uint8Array(indices.buffer), positions.byteLength);
        binary.set(new Uint8Array(uv.buffer), uvOffset);
        binary.set(new Uint8Array(times.buffer), timeOffset);
        binary.set(new Uint8Array(translations.buffer), translationOffset);
        const texture = document.createElement("canvas");
        texture.width = texture.height = 2;
        const paint = texture.getContext("2d");
        paint.fillStyle = "#ffffff";
        paint.fillRect(0, 0, 2, 2);
        const json = new TextEncoder().encode(
            JSON.stringify({
                asset: { version: "2.0" },
                buffers: [{ byteLength: binary.byteLength }],
                bufferViews: [
                    { buffer: 0, byteOffset: 0, byteLength: positions.byteLength, target: 34962 },
                    { buffer: 0, byteOffset: positions.byteLength, byteLength: indices.byteLength, target: 34963 },
                    { buffer: 0, byteOffset: uvOffset, byteLength: uv.byteLength, target: 34962 },
                    { buffer: 0, byteOffset: timeOffset, byteLength: times.byteLength },
                    { buffer: 0, byteOffset: translationOffset, byteLength: translations.byteLength },
                ],
                accessors: [
                    { bufferView: 0, componentType: 5126, count: 8, type: "VEC3", min: [0, 0, 0], max: [4, 2, 1] },
                    { bufferView: 1, componentType: 5123, count: indices.length, type: "SCALAR" },
                    { bufferView: 2, componentType: 5126, count: 8, type: "VEC2" },
                    { bufferView: 3, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] },
                    { bufferView: 4, componentType: 5126, count: 2, type: "VEC3" },
                ],
                images: [{ uri: texture.toDataURL("image/png") }],
                textures: [{ source: 0 }],
                materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.2, 0.5, 0.8, 1], baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.7 } }],
                meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 2 }, indices: 1, material: 0 }] }],
                nodes: [{ mesh: 0, name: "正式模型" }],
                animations: [{ name: "资源内置动作", samplers: [{ input: 3, output: 4, interpolation: "LINEAR" }], channels: [{ sampler: 0, target: { node: 0, path: "translation" } }] }],
                scenes: [{ nodes: [0] }],
                scene: 0,
            }),
        );
        const jsonSize = Math.ceil(json.byteLength / 4) * 4;
        const bytes = new Uint8Array(12 + 8 + jsonSize + 8 + binary.byteLength);
        const view = new DataView(bytes.buffer);
        view.setUint32(0, 0x46546c67, true);
        view.setUint32(4, 2, true);
        view.setUint32(8, bytes.byteLength, true);
        view.setUint32(12, jsonSize, true);
        view.setUint32(16, 0x4e4f534a, true);
        bytes.fill(32, 20, 20 + jsonSize);
        bytes.set(json, 20);
        view.setUint32(20 + jsonSize, binary.byteLength, true);
        view.setUint32(24 + jsonSize, 0x004e4942, true);
        bytes.set(binary, 28 + jsonSize);
        const form = new FormData();
        form.append("file", new Blob([bytes], { type: "model/gltf-binary" }), "director-model.glb");
        form.append("kind", "file");
        const response = await fetch("/api/resources", { method: "POST", body: form, credentials: "include" });
        const result = await response.json();
        if (!response.ok || result.code !== 0) throw Error(result.msg || "测试模型上传失败");
        return result.data.resource.id;
    });
    const resourceModel = {
        ...scene.objects[0],
        id: "repro-resource-model",
        name: "正式素材模型",
        kind: "model",
        primitive: undefined,
        storageKey: `resource:${modelResourceId}`,
        url: `/api/resources/${modelResourceId}/file`,
        mimeType: "model/gltf-binary",
        transform: { position: [-5, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    };
    scene.objects.push(resourceModel, { ...resourceModel, id: "repro-metric-model", name: "米制模型", meshEditable: true, transform: { ...resourceModel.transform, position: [-10, 0, 0] } });
    const canvasId = `director-product-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "V3 真实画布验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "director-shot-node",
                    type: "video",
                    title: "验收镜头",
                    position: { x: 0, y: 0 },
                    width: 520,
                    height: 340,
                    metadata: { workflowKind: "shot", workflowTitle: "验收镜头", previsSceneId: scene.id, previsShotId: scene.activeShotId, generationMode: "video", status: "idle" },
                },
            },
        ],
    });
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${origin}/canvas/${canvasId}?director=v3`);
    await page.getByTitle("打开世界引擎", { exact: true }).click({ timeout: 60_000 });
    const editor = async () => {
        const frame = await (await page.waitForSelector('iframe[title="V3 导演编辑器"]')).contentFrame();
        await frame.waitForFunction(() => window.__editorDebug?.store.getState().engineReady, undefined, { timeout: 60_000 });
        await frame.getByText("已保存到服务端", { exact: true }).waitFor({ timeout: 60_000 });
        await page.locator('iframe[title="V3 导演编辑器"]:not([inert])').waitFor();
        return frame;
    };
    let frame = await editor();
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities.some((item) => item.id === "repro-box-1" && item.name === "立方体 A")), "真实账号画布通过 V3 打开原有场景");
    const modelSizes = await frame.evaluate(() => {
        const engine = window.__editorDebug.session.engineOrNull;
        return ["repro-resource-model", "repro-metric-model"].map((id) => {
            const bounds = engine.worldBounds(id);
            return { width: bounds.max.x - bounds.min.x, height: bounds.max.y - bounds.min.y, bottom: bounds.min.y };
        });
    });
    check(Math.abs(modelSizes[0].width - 2) < 1e-6 && Math.abs(modelSizes[0].height - 1) < 1e-6 && Math.abs(modelSizes[0].bottom) < 1e-6, "正式资源 GLB 经宿主鉴权载入并保持原有两米归一化与落地");
    check(Math.abs(modelSizes[1].width - 4) < 1e-6 && Math.abs(modelSizes[1].height - 2) < 1e-6, "米制 GLB 保留真实尺寸与源原点");
    const modelAppearance = await frame.evaluate(() => {
        const engine = window.__editorDebug.session.engineOrNull;
        let textured = false;
        let originalColor = false;
        engine.models.get("repro-resource-model").traverse((item) => {
            for (const material of Array.isArray(item.material) ? item.material : item.material ? [item.material] : []) {
                if (material.map?.isTexture) textured = true;
                if (Math.abs(material.color?.r - 0.2) < 1e-6 && Math.abs(material.color?.g - 0.5) < 1e-6) originalColor = true;
            }
        });
        const resource = window.__editorDebug.session.project.resources[0];
        return { textured, originalColor, animations: engine.externalModels.inspection(resource).animations.map((item) => item.name) };
    });
    check(modelAppearance.textured && modelAppearance.originalColor && modelAppearance.animations.includes("资源内置动作"), "正式模型保留实际贴图、PBR 颜色和资源内置动画");
    const x = frame.getByRole("spinbutton", { name: "X", exact: true }).first();
    await x.fill("5");
    await x.press("Enter");
    await frame.getByText("已保存到服务端", { exact: true }).waitFor({ timeout: 60_000 });
    const remote = await api("GET", `/canvas-projects/${canvasId}`);
    const saved = remote.project.previsScenes.find((item) => item.id === scene.id);
    check(saved.directorDocument?.format === "director-desk" && saved.objects[0].transform.position[0] === 5, "服务端实际保存原生文档与最新读取投影");
    check(saved.directorDocument.resources.length === 1 && saved.directorDocument.resources[0].canvasResourceId === modelResourceId && !saved.directorDocument.resources[0].package, "共享模型只保存正式素材引用，不复制二进制文件包或签名地址");
    const metricBounds = saved.objects.find((item) => item.id === "repro-metric-model").modelBounds;
    const normalizedBounds = saved.objects.find((item) => item.id === "repro-resource-model").modelBounds;
    check(JSON.stringify(metricBounds) === JSON.stringify({ min: [0, 0, 0], max: [4, 2, 1] }) && JSON.stringify(normalizedBounds) === JSON.stringify({ min: [-1, 0, -0.25], max: [1, 1, 0.25] }), "正式模型的米制与归一化静态包围盒随服务端投影保存");
    modelBoundsPerformance = await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        const model = session.project.entities.find((item) => item.id === "repro-metric-model");
        const before = JSON.stringify(session.project);
        const models = session.engineOrNull.externalModels;
        const samples = [];
        for (let index = 0; index < 200; index++) {
            const start = performance.now();
            models.localBounds(model);
            samples.push(performance.now() - start);
        }
        samples.sort((a, b) => a - b);
        return { samples: samples.length, p95Milliseconds: samples[189], maxMilliseconds: samples.at(-1), documentUnchanged: before === JSON.stringify(session.project) };
    });
    check(modelBoundsPerformance.documentUnchanged, "模型尺寸重复读取不修改编辑器文档");
    await frame.getByRole("button", { name: "打开 Agent", exact: true }).click();
    await frame.getByRole("button", { name: "收起 Agent", exact: true }).waitFor();
    check(await frame.getByRole("button", { name: "收起 Agent", exact: true }).isVisible(), "导演台入口实际打开当前画布 Agent");
    const composer = page.getByLabel("Agent 输入", { exact: true });
    await composer.waitFor();
    await page.waitForFunction(() => document.querySelector('[aria-label="Agent 输入"]')?.textContent?.includes("entityId=repro-box-1"));
    check((await composer.innerText()).includes("entityId=repro-box-1"), "顶栏 Agent 入口携带当前选中对象上下文");
    await frame.getByRole("button", { name: "收起 Agent", exact: true }).click();
    await frame.getByRole("button", { name: "输出", exact: true }).click();
    await frame.getByRole("menuitem", { name: "截图", exact: true }).click();
    let withMedia;
    const mediaDeadline = Date.now() + 60_000;
    while (Date.now() < mediaDeadline) {
        withMedia = (await api("GET", `/canvas-projects/${canvasId}`)).project;
        const savedImage = withMedia.nodes.find((item) => item.type === "image" && item.metadata?.storageKey?.startsWith("resource:") && item.metadata?.assetId);
        if (savedImage && withMedia.connections.some((item) => item.fromNodeId === savedImage.id)) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const image = withMedia.nodes.find((item) => item.type === "image" && item.metadata?.storageKey?.startsWith("resource:"));
    check(Boolean(image?.metadata?.assetId) && withMedia.connections.some((item) => item.fromNodeId === image.id), "真实截图上传为服务端素材，并连到画布图生视频节点");
    const media = await page.evaluate(async (storageKey) => {
        const response = await fetch(`/api/resources/${storageKey.slice("resource:".length)}/file`, { credentials: "include" });
        return { ok: response.ok, bytes: (await response.blob()).size };
    }, image.metadata.storageKey);
    check(media.ok && media.bytes > 100, "回写截图可通过真实资源接口重新读取");
    const addModel = frame.getByRole("button", { name: "添加", exact: true });
    if (!(await addModel.isVisible())) await frame.getByRole("button", { name: "场景", exact: true }).click();
    await addModel.click();
    await frame.getByRole("menuitem", { name: "导入模型", exact: true }).click();
    const importDialog = frame.getByRole("dialog", { name: "导入模型", exact: true });
    await importDialog
        .locator('input[type="file"]')
        .first()
        .setInputFiles({ name: "director-import-check.obj", mimeType: "text/plain", buffer: Buffer.from("o imported\nv 0 0 0\nv 2 0 0\nv 0 3 1\nf 1 2 3\n") });
    await importDialog.getByRole("button", { name: "读取模型", exact: true }).click();
    await importDialog.getByRole("button", { name: "放入场景", exact: true }).waitFor({ timeout: 60_000 });
    await importDialog.getByRole("textbox", { name: "名称", exact: true }).fill("本地上传模型");
    await importDialog.getByRole("button", { name: "放入场景", exact: true }).click();
    await Promise.race([
        importDialog.waitFor({ state: "hidden", timeout: 120_000 }),
        importDialog
            .getByRole("alert")
            .waitFor({ state: "visible", timeout: 120_000 })
            .then(async () => {
                throw Error(await importDialog.getByRole("alert").innerText());
            }),
    ]);
    const imported = await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        const model = session.project.entities.find((item) => item.name === "本地上传模型");
        const resource = session.project.resources.find((item) => item.id === model?.external?.resourceId);
        const bounds = model ? session.engineOrNull.worldBounds(model.id) : null;
        return { id: model?.id, resource, height: bounds ? bounds.max.y - bounds.min.y : 0 };
    });
    check(imported.resource?.canvasResourceId && !imported.resource.package && Math.abs(imported.height - 3) < 1e-6, "人工本地导入 OBJ 经宿主正式上传，实际模型保留米制高度且工程只持有素材引用");
    let importedRemote;
    const importDeadline = Date.now() + 60_000;
    while (Date.now() < importDeadline) {
        importedRemote = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes.find((item) => item.id === scene.id);
        if (importedRemote?.directorDocument?.resources?.some((item) => item.canvasResourceId === imported.resource.canvasResourceId)) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    check(
        importedRemote?.directorDocument?.resources?.some((item) => item.canvasResourceId === imported.resource.canvasResourceId) &&
            importedRemote.objects.some((item) => item.id === imported.id && item.storageKey === `resource:${imported.resource.canvasResourceId}`),
        "导入模型的正式引用与对象投影实际保存到服务端",
    );
    const importedBounds = importedRemote.objects.find((item) => item.id === imported.id).modelBounds;
    const importedNative = importedRemote.directorDocument.scenes.flatMap((item) => item.state.entities).find((item) => item.id === imported.id);
    check(importedBounds && Math.abs(importedBounds.max[1] - importedBounds.min[1] - 3) < 1e-6 && JSON.stringify(importedBounds) === JSON.stringify(importedNative.previs.extra.modelBounds), "新导入模型三米高度进入单一原生文档及 Agent 读取投影");
    await frame.getByRole("button", { name: "添加", exact: true }).click();
    await frame.getByRole("menuitem", { name: "导入模型", exact: true }).click();
    const retryDialog = frame.getByRole("dialog", { name: "导入模型", exact: true });
    await retryDialog
        .locator('input[type="file"]')
        .first()
        .setInputFiles({ name: "director-retry-check.obj", mimeType: "text/plain", buffer: Buffer.from("o retry\nv 0 0 0\nv 1 0 0\nv 0 2 1\nf 1 2 3\n") });
    await retryDialog.getByRole("button", { name: "读取模型", exact: true }).click();
    await retryDialog.getByRole("button", { name: "放入场景", exact: true }).waitFor();
    await retryDialog.getByRole("textbox", { name: "名称", exact: true }).fill("重试导入模型");
    let rejectUpload = true;
    await page.route("**/api/resources", async (route) => {
        if (rejectUpload && route.request().method() === "POST") {
            rejectUpload = false;
            await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ code: 500, msg: "验收模拟上传失败" }) });
        } else await route.continue();
    });
    await retryDialog.getByRole("button", { name: "放入场景", exact: true }).click();
    await retryDialog.getByRole("alert").filter({ hasText: "验收模拟上传失败" }).waitFor();
    check(await frame.evaluate(() => !window.__editorDebug.store.getState().busy && !window.__editorDebug.session.project.entities.some((item) => item.name === "重试导入模型")), "上传失败保留导入预览及明确错误，不添加对象且恢复可操作状态");
    await page.unroute("**/api/resources");
    await retryDialog.getByRole("button", { name: "放入场景", exact: true }).click();
    await retryDialog.waitFor({ state: "hidden", timeout: 120_000 });
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities.some((item) => item.name === "重试导入模型" && item.external.resourceId.startsWith("canvas-model:"))), "上传失败后可直接重试，不必重新选择文件或丢失放置设置");
    await frame.getByRole("button", { name: "添加", exact: true }).click();
    await frame.getByRole("menuitem", { name: "导入模型", exact: true }).click();
    const cancelDialog = frame.getByRole("dialog", { name: "导入模型", exact: true });
    await cancelDialog
        .locator('input[type="file"]')
        .first()
        .setInputFiles({ name: "cancel-import.obj", mimeType: "text/plain", buffer: Buffer.from("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n") });
    await cancelDialog.getByRole("button", { name: "读取模型", exact: true }).click();
    await cancelDialog.getByRole("button", { name: /取\s*消/ }).click();
    await cancelDialog.waitFor({ state: "hidden" });
    check(await frame.evaluate(() => !window.__editorDebug.store.getState().busy && !window.__editorDebug.session.project.entities.some((item) => item.name === "cancel-import")), "取消导入后恢复导演台操作且不遗留场景对象");
    await frame.getByRole("button", { name: "返回画布", exact: true }).click();
    await page.locator("iframe").waitFor({ state: "detached" });
    // 去掉试用参数并整页加载：已迁入的原生文档必须再次进入 V3。
    await page.goto(`${origin}/canvas/${canvasId}`);
    await page.getByTitle("打开世界引擎", { exact: true }).click({ timeout: 60_000 });
    frame = await editor();
    const reopened = await frame.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").position);
    check(reopened[0] === 5, "刷新并去掉试用参数后仍用 V3 恢复服务端编辑");
    check(
        await frame.evaluate((id) => {
            const { session } = window.__editorDebug;
            const model = session.project.entities.find((item) => item.id === id);
            const bounds = model ? session.engineOrNull.worldBounds(id) : null;
            return model?.name === "本地上传模型" && bounds && Math.abs(bounds.max.y - bounds.min.y - 3) < 1e-6;
        }, imported.id),
        "刷新重开后从正式文件包恢复本地导入模型及真实几何",
    );
    const libraryAssetId = `director-library-${randomUUID()}`;
    const libraryTitle = `素材库导演验收模型 ${libraryAssetId}`;
    const libraryFile = await page.evaluate(async (original) => {
        const response = await fetch(`/api/resources/${original}/file`, { credentials: "include" });
        if (!response.ok) throw Error("读取素材库测试模型失败");
        const blob = await response.blob();
        const form = new FormData();
        form.append("file", blob, "library.glb");
        form.append("kind", "file");
        const uploaded = await fetch("/api/resources", { method: "POST", credentials: "include", body: form });
        const result = await uploaded.json();
        if (!uploaded.ok || result.code !== 0) throw Error("上传素材库测试模型失败");
        return { id: result.data.resource.id, bytes: blob.size };
    }, modelResourceId);
    await api("PUT", `/assets/${libraryAssetId}`, {
        asset: {
            id: libraryAssetId,
            kind: "model",
            title: libraryTitle,
            category: "prop",
            tags: [],
            coverUrl: "",
            status: "confirmed",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            data: { storageKey: `resource:${libraryFile.id}`, url: `/api/resources/${libraryFile.id}/file`, bytes: libraryFile.bytes, mimeType: "model/gltf-binary", fileName: "library.glb" },
        },
    });
    if (!(await frame.getByRole("button", { name: "添加", exact: true }).isVisible())) await frame.getByRole("button", { name: "场景", exact: true }).click();
    await frame.getByRole("button", { name: "添加", exact: true }).click();
    await frame.getByRole("menuitem", { name: "导入模型", exact: true }).click();
    let libraryImport = frame.getByRole("dialog", { name: "导入模型", exact: true });
    await libraryImport.getByRole("button", { name: "从素材库选择模型", exact: true }).click();
    let picker = page.getByRole("dialog").filter({ has: page.getByText("选择 3D 模型", { exact: true }) });
    await picker.waitFor();
    await picker.getByRole("button", { name: /取\s*消/ }).click();
    await picker.waitFor({ state: "hidden" });
    await frame.waitForFunction(() => !window.__editorDebug.store.getState().busy);
    check(await libraryImport.isVisible(), "取消素材库选择后返回导入对话框并恢复编辑状态");
    await libraryImport.getByRole("button", { name: "从素材库选择模型", exact: true }).click();
    picker = page.getByRole("dialog").filter({ has: page.getByText("选择 3D 模型", { exact: true }) });
    await picker.locator(".asset-picker-card-action").filter({ hasText: libraryTitle }).click();
    let libraryUploads = 0;
    const watchLibraryUpload = (request) => {
        if (new URL(request.url()).pathname === "/api/resources" && request.method() === "POST") libraryUploads++;
    };
    page.on("request", watchLibraryUpload);
    await picker.locator(".asset-picker-actions .ant-btn-primary").click();
    await picker.waitFor({ state: "hidden" });
    await libraryImport.getByRole("button", { name: "放入场景", exact: true }).waitFor();
    await libraryImport.getByRole("button", { name: "放入场景", exact: true }).click();
    await libraryImport.waitFor({ state: "hidden" });
    check(
        await frame.evaluate(
            ({ resourceId, title }) => {
                const { session } = window.__editorDebug;
                const model = session.project.entities.find((item) => item.name === title);
                const resource = session.project.resources.find((item) => item.id === model?.external?.resourceId);
                const bounds = model && session.engineOrNull.worldBounds(model.id);
                return resource?.canvasResourceId === resourceId && !resource.package && bounds && Math.abs(bounds.max.y - bounds.min.y - 2) < 1e-6;
            },
            { resourceId: libraryFile.id, title: libraryTitle },
        ),
        "素材库模型使用同一正式引用，按米制真实几何放入场景",
    );
    page.off("request", watchLibraryUpload);
    check(libraryUploads === 0, "素材库选模与放置复用已有正式文件，不重复上传");
    await frame.getByText("已保存到服务端", { exact: true }).waitFor({ timeout: 60_000 });
    await page.reload();
    await page.getByTitle("打开世界引擎", { exact: true }).click({ timeout: 60_000 });
    frame = await editor();
    check(
        await frame.evaluate(
            ({ title, resourceId }) => {
                const { session } = window.__editorDebug;
                const model = session.project.entities.find((item) => item.name === title);
                return model && session.project.resources.some((resource) => resource.id === model.external?.resourceId && resource.canvasResourceId === resourceId) && Boolean(session.engineOrNull.worldBounds(model.id));
            },
            { title: libraryTitle, resourceId: libraryFile.id },
        ),
        "首次选入的素材库模型经服务端保存、刷新重开后继续渲染",
    );
    await frame.evaluate(() => window.__editorDebug.session.selectEntity("repro-metric-model"));
    const sourceModelBefore = await frame.evaluate(() => JSON.stringify(window.__editorDebug.session.project.entities.find((item) => item.id === "repro-metric-model")));
    await frame.getByRole("button", { name: "复制为可编辑网格", exact: true }).click();
    const convertedEditor = frame.getByRole("dialog", { name: "三角网格建模", exact: true });
    await convertedEditor.getByRole("textbox", { name: "名称", exact: true }).fill("正式模型静态网格副本");
    await convertedEditor.getByRole("button", { name: "加入场景", exact: true }).click();
    await convertedEditor.waitFor({ state: "hidden" });
    check(
        await frame.evaluate((before) => {
            const { session } = window.__editorDebug;
            const copy = session.project.entities.find((item) => item.name === "正式模型静态网格副本");
            return (
                JSON.stringify(session.project.entities.find((item) => item.id === "repro-metric-model")) === before &&
                copy?.worldAsset?.type === "mesh" &&
                !copy.external &&
                copy.worldAsset.mesh.vertices.length === 8 &&
                copy.worldAsset.mesh.triangles.length === 12
            );
        }, sourceModelBefore),
        "正式 GLB 从人工入口复制为米制静态拓扑，保留原模型与正式资源",
    );
    const openModeling = async (kind) => {
        const add = frame.getByRole("button", { name: "添加", exact: true });
        if (!(await add.isVisible())) await frame.getByRole("button", { name: "场景", exact: true }).click();
        await add.click();
        await frame.getByRole("menuitem", { name: kind === "sculpt" ? "自由造型" : "三角网格建模", exact: true }).click();
        return frame.getByRole("dialog", { name: kind === "sculpt" ? "自由造型" : "三角网格建模", exact: true });
    };
    let sculptEditor = await openModeling("sculpt");
    await sculptEditor.getByRole("textbox", { name: "名称", exact: true }).fill("真实画布精修造型");
    await sculptEditor.locator("summary").click();
    await sculptEditor.getByRole("textbox", { name: "高级配方 JSON", exact: true }).fill(JSON.stringify({ version: 1, parts: [{ id: "body", shape: "box", size: [1, 3, 1], position: [0, 1.5, 0], color: "#6699bb", material: "metal", finish: "gloss" }] }));
    await sculptEditor.getByRole("button", { name: "校验并应用配方", exact: true }).click();
    await sculptEditor.getByRole("button", { name: "确认造型", exact: true }).click();
    await sculptEditor.waitFor({ state: "hidden" });
    await frame.waitForFunction(() => !window.__editorDebug.store.getState().busy);
    const meshEditor = await openModeling("mesh");
    await meshEditor.getByRole("textbox", { name: "名称", exact: true }).fill("真实画布可编辑网格");
    await meshEditor.getByRole("button", { name: "加入场景", exact: true }).click();
    await meshEditor.waitFor({ state: "hidden" });
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            const sculpt = session.project.entities.find((item) => item.name === "真实画布精修造型");
            const mesh = session.project.entities.find((item) => item.name === "真实画布可编辑网格");
            const bounds = sculpt && session.engineOrNull.worldBounds(sculpt.id);
            return sculpt?.worldAsset.type === "sculpt" && mesh?.worldAsset.type === "mesh" && Math.abs(bounds.max.y - bounds.min.y - 3) < 1e-6;
        }),
        "真实画布通过人工入口新建三米造型与可编辑网格，实际渲染成功",
    );
    let persistedModeling;
    const modelingDeadline = Date.now() + 60_000;
    while (Date.now() < modelingDeadline) {
        persistedModeling = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes.find((item) => item.id === scene.id);
        if (persistedModeling.objects.some((item) => item.name === "真实画布可编辑网格" && item.mesh)) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    check(
        persistedModeling.objects.some((item) => item.name === "真实画布精修造型" && item.sculpt?.parts[0]?.size[1] === 3) && persistedModeling.objects.some((item) => item.name === "真实画布可编辑网格" && item.mesh?.vertices.length === 8),
        "人工造型配方与网格拓扑实际保存到服务端",
    );
    check(
        persistedModeling.objects.some((item) => item.name === "正式模型静态网格副本" && item.mesh?.triangles.length === 12),
        "正式模型转换后的可编辑拓扑保存到服务端",
    );
    await page.reload();
    await page.getByTitle("打开世界引擎", { exact: true }).click({ timeout: 60_000 });
    frame = await editor();
    await frame.evaluate(() => window.__editorDebug.session.selectEntity(window.__editorDebug.session.project.entities.find((item) => item.name === "真实画布精修造型").id));
    await frame.getByRole("button", { name: "精修自由造型", exact: true }).click();
    sculptEditor = frame.getByRole("dialog", { name: "自由造型", exact: true });
    check((await sculptEditor.getByRole("textbox", { name: "名称", exact: true }).inputValue()) === "真实画布精修造型", "刷新真实画布后仍可打开原配方精修");
    await sculptEditor.getByRole("button", { name: /取\s*消/ }).click();
    await sculptEditor.waitFor({ state: "hidden" });
    await frame.evaluate(() => window.__editorDebug.session.selectEntity(window.__editorDebug.session.project.entities.find((item) => item.name === "真实画布可编辑网格").id));
    await frame.getByRole("button", { name: "编辑顶点／边／面", exact: true }).click();
    const reopenedMesh = frame.getByRole("dialog", { name: "三角网格建模", exact: true });
    check((await reopenedMesh.getByRole("textbox", { name: "名称", exact: true }).inputValue()) === "真实画布可编辑网格", "刷新真实画布后仍可继续编辑原网格拓扑");
    await reopenedMesh.getByRole("button", { name: /^取\s*消$/ }).click();
    await reopenedMesh.waitFor({ state: "hidden" });
    await page.screenshot({ path: resolve(artifactDir, "product-desktop.png") });
    const brokenResourceId = await page.evaluate(async () => {
        const form = new FormData();
        form.append("file", new Blob(["{broken-model"], { type: "application/octet-stream" }), "broken.gltf");
        form.append("kind", "file");
        const response = await fetch("/api/resources", { method: "POST", body: form, credentials: "include" });
        const result = await response.json();
        if (!response.ok || result.code !== 0) throw Error(result.msg || "损坏模型 fixture 上传失败");
        return result.data.resource.id;
    });
    const brokenScene = createPrevisReproScene();
    brokenScene.objects = [{ ...resourceModel, id: "broken-model", name: "损坏模型待修复", storageKey: `resource:${brokenResourceId}`, url: `/api/resources/${brokenResourceId}/file` }];
    const brokenCanvasId = `director-broken-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${brokenCanvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: brokenCanvasId, patch: { title: "模型失效保护验收", previsScenes: [brokenScene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "broken-shot",
                    type: "video",
                    title: "失效模型",
                    position: { x: 0, y: 0 },
                    width: 520,
                    height: 340,
                    metadata: { workflowKind: "shot", previsSceneId: brokenScene.id, previsShotId: brokenScene.activeShotId, generationMode: "video", status: "idle" },
                },
            },
        ],
    });
    const originalBroken = (await api("GET", `/canvas-projects/${brokenCanvasId}`)).project.previsScenes;
    await page.goto(`${origin}/canvas/${brokenCanvasId}?director=v3`);
    await page.getByTitle("打开世界引擎", { exact: true }).click({ timeout: 60_000 });
    await page.getByRole("status").filter({ hasText: "损坏模型待修复" }).waitFor({ timeout: 60_000 });
    const blocked = await page.getByRole("status").filter({ hasText: "损坏模型待修复" }).innerText();
    check(blocked.includes(brokenResourceId) && (await page.locator("iframe[inert]").count()) === 1, "损坏模型明确显示来源身份并阻止编辑默认场景");
    const afterBroken = (await api("GET", `/canvas-projects/${brokenCanvasId}`)).project.previsScenes;
    check(JSON.stringify(afterBroken) === JSON.stringify(originalBroken), "模型校验失败不会把默认工程或残缺迁移写回服务端");
    await page.getByRole("status").filter({ hasText: "损坏模型待修复" }).getByRole("button", { name: "返回画布", exact: true }).click();
    await page.locator("iframe").waitFor({ state: "detached" });
    check(!pageErrors.length, `真实画布无未捕获异常：${pageErrors.join("；")}`);
    writeFileSync(resolve(artifactDir, "product-result.json"), JSON.stringify({ origin, canvasId, passed: results.length, results, modelBoundsPerformance }, null, 2));
    console.log(`V3 真实画布验收通过：${results.length} 项`);
} catch (error) {
    await page.screenshot({ path: resolve(artifactDir, "product-failure.png") }).catch(() => {});
    writeFileSync(
        resolve(artifactDir, "product-failure.txt"),
        await page
            .locator("body")
            .innerText()
            .catch(() => ""),
    );
    const frames = await Promise.all(
        page.frames().map(async (frame) => ({
            url: frame.url(),
            state: await frame
                .evaluate(() => ({
                    debug: Boolean(window.__editorDebug),
                    ready: window.__editorDebug?.store.getState().engineReady,
                    status: window.__editorDebug?.store.getState().status,
                    dialogs: [...document.querySelectorAll('[role="dialog"]')].map((node) => ({
                        label: node.getAttribute("aria-label"),
                        labelledby: node.getAttribute("aria-labelledby"),
                        name: document.getElementById(node.getAttribute("aria-labelledby"))?.textContent,
                        text: node.textContent,
                        hidden: node.closest('[aria-hidden="true"], [inert]')?.outerHTML.slice(0, 300),
                    })),
                }))
                .catch(() => null),
        })),
    );
    writeFileSync(resolve(artifactDir, "product-failure-state.json"), JSON.stringify(frames, null, 2));
    throw error;
} finally {
    await browser.close();
}
