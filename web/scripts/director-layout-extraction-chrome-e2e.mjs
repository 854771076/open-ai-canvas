/** 真实画布点选拆出、取消、撤销与保存恢复验收。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { Matrix4, Euler, Quaternion, Vector3 } from "three";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { createPrevisLayoutObject } from "../src/lib/canvas/previs/previs-scene.ts";
import { generatePrevisLayout } from "../src/lib/canvas/previs/previs-layout.ts";
import { migratePrevisDocument } from "../director-desk/src/integration/previs-document.ts";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname));
const artifacts = resolve("../.local/cache/verify/director-v3/layout-extraction");
mkdirSync(artifacts, { recursive: true });
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((path) => path && existsSync(path));
assert.ok(executablePath);
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const page = await context.newPage();
page.setDefaultTimeout(30000);
const results = [],
    errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const check = (ok, label) => {
    assert.ok(ok, label);
    results.push(label);
    console.log(`PASS ${label}`);
};
const api = async (method, path, data) => {
    const response = await page.request.fetch(`${origin}/api${path}`, { method, data }),
        body = await response.json();
    assert.ok(response.ok() && body.code === 0, body.msg);
    return body.data;
};
const canvasId = `director-layout-extraction-${randomUUID()}`,
    scene = createPrevisReproScene();
const source = createPrevisLayoutObject({ name: "可拆出森林", layout: { template: "forest", size: 100, seed: 1, density: 0.5, crowd: false } });
source.transform = { position: [13, 2, -9], rotation: [0.08, 0.4, 0], scale: [1.2, 1.2, 1.2] };
scene.objects = [source];
scene.lights = [];
const world = new Matrix4().compose(new Vector3(...source.transform.position), new Quaternion().setFromEuler(new Euler(...source.transform.rotation)), new Vector3(...source.transform.scale));
const expected = generatePrevisLayout(source.layout).instances.map(
    (instance) => world.clone().multiply(new Matrix4().compose(new Vector3(instance.x, 0, instance.z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), instance.rotationY), new Vector3().setScalar(instance.scale))).elements,
);
let frame;
const saved = () =>
    frame.waitForFunction(
        () => {
            const s = window.__editorDebug.store.getState();
            return s.hostSavePhase === "saved" && s.hostSaveRevision >= s.revision;
        },
        undefined,
        { timeout: 60000 },
    );
const open = async () => {
    await page.goto(`${origin}/canvas/${canvasId}`);
    await page.getByTitle("打开世界引擎", { exact: true }).click({ timeout: 60000 });
    await page.frameLocator('iframe[title="V3 导演编辑器"]').locator("#director-inspector").waitFor({ timeout: 60000 });
    frame = page.frames().find((frame) => frame.url().includes("director-desk.html"));
    await frame.waitForFunction(() => window.__editorDebug?.store.getState().engineReady);
};
try {
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "布景拆出验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "world-shot",
                    type: "video",
                    title: "布景",
                    position: { x: 0, y: 0 },
                    width: 520,
                    height: 340,
                    metadata: { workflowKind: "shot", previsSceneId: scene.id, previsShotId: scene.activeShotId, generationMode: "video", status: "idle" },
                },
            },
        ],
    });
    await open();
    await frame.evaluate((id) => {
        const { session } = window.__editorDebug;
        session.selectEntity(id);
        session.focusSelected();
    }, source.id);
    const button = frame.getByRole("button", { name: "点选拆出建筑／花木", exact: true });
    await button.click();
    check((await frame.getByRole("button", { name: "取消拆出", exact: true }).getAttribute("aria-pressed")) === "true", "拆出入口可发现并显示持续操作状态");
    await page.screenshot({ path: resolve(artifacts, "01-pick-mode.png") });
    await frame.getByRole("button", { name: "取消拆出", exact: true }).press("Escape");
    check((await button.count()) === 1, "Esc取消拆出，不修改工程");
    await button.click();
    const point = await frame.evaluate((id) => {
        const engine = window.__editorDebug.session.engineOrNull,
            root = engine.models.get(id),
            camera = engine.editorCamera,
            rect = engine.editorRenderer.domElement.getBoundingClientRect();
        let result;
        root.traverse((node) => {
            if (result || !node.userData.worldLayoutIndices) return;
            const center = node.geometry.boundingBox.getCenter(node.position.clone()),
                matrix = node.matrix.clone();
            for (let index = 0; index < node.count; index++) {
                node.getMatrixAt(index, matrix);
                const p = center.clone().applyMatrix4(matrix).applyMatrix4(node.matrixWorld).project(camera),
                    x = rect.left + ((p.x + 1) * rect.width) / 2,
                    y = rect.top + ((1 - p.y) * rect.height) / 2;
                if (p.z > -1 && p.z < 1 && x > rect.left + 120 && x < rect.right - 120 && y > rect.top + 130 && y < rect.bottom - 130) {
                    result = { x, y };
                    break;
                }
            }
        });
        return result;
    }, source.id);
    assert.ok(point, "缺少可点击实例");
    const bounds = await (await frame.frameElement()).boundingBox();
    const click = { x: bounds.x + point.x, y: bounds.y + point.y };
    await page.mouse.move(click.x, click.y);
    await page.mouse.down();
    await page.mouse.move(click.x + 30, click.y + 10, { steps: 5 });
    await page.mouse.up();
    check((await frame.evaluate(() => window.__editorDebug.session.project.entities.filter((entity) => entity.worldAsset?.type === "prop").length)) === 0, "拖动观察不会误拆出实例");
    // 拖动观察后重新聚焦，再计算投影点，避免使用已经变化的相机坐标。
    await frame.evaluate(() => window.__editorDebug.session.focusSelected());
    const candidates = await frame.evaluate((id) => {
        const engine = window.__editorDebug.session.engineOrNull,
            root = engine.models.get(id),
            rect = engine.editorRenderer.domElement.getBoundingClientRect(),
            points = [];
        root.traverse((node) => {
            if (points.length || !node.userData.worldLayoutIndices) return;
            const center = node.geometry.boundingBox.getCenter(node.position.clone()),
                matrix = node.matrix.clone();
            for (let i = 0; i < node.count; i++) {
                node.getMatrixAt(i, matrix);
                const p = center.clone().applyMatrix4(matrix).applyMatrix4(node.matrixWorld).project(engine.editorCamera);
                if (Math.abs(p.x) < 0.6 && Math.abs(p.y) < 0.6 && p.z > -1 && p.z < 1) points.push({ x: rect.left + ((p.x + 1) * rect.width) / 2, y: rect.top + ((1 - p.y) * rect.height) / 2 });
            }
        });
        return points;
    }, source.id);
    for (const point of candidates.slice(0, 20)) {
        await page.mouse.click(bounds.x + point.x, bounds.y + point.y);
        if (await frame.evaluate(() => !window.__editorDebug.store.getState().layoutExtraction)) break;
    }
    const extracted = await frame.evaluate((id) => {
        const { session, store } = window.__editorDebug,
            source = session.project.entities.find((entity) => entity.id === id),
            entity = session.project.entities.find((entity) => entity.id === store.getState().selected),
            root = session.engineOrNull.models.get(entity.id);
        root.updateWorldMatrix(true, false);
        return { entity, index: source.worldAsset.layout.removed?.[0], matrix: root.matrixWorld.elements };
    }, source.id);
    check(extracted.entity.worldAsset?.type === "prop" && Number.isInteger(extracted.index), "点击建筑／花木后拆出独立参数道具并自动选中");
    check(
        extracted.matrix.every((value, index) => Math.abs(value - expected[extracted.index][index]) < 1e-6),
        "拆出后的实际世界矩阵保持整体旋转、位移和比例",
    );
    await page.screenshot({ path: resolve(artifacts, "02-extracted.png") });
    await frame.evaluate(() => window.__editorDebug.session.undo());
    check(
        await frame.evaluate((id) => {
            const entities = window.__editorDebug.session.project.entities;
            return entities.length === 2 && !entities.find((entity) => entity.id === id).worldAsset.layout.removed?.length;
        }, source.id),
        "一步撤销同时恢复源实例并移除独立道具",
    );
    await frame.evaluate(() => window.__editorDebug.session.redo());
    const memory = await frame.evaluate(async () => {
        const { session } = window.__editorDebug,
            engine = session.engineOrNull;
        const read = () => {
            engine.render(true);
            return { editor: { ...engine.editorRenderer.info.memory }, shot: { ...engine.shotRenderer.info.memory }, nodes: engine.scene.children.length };
        };
        const before = read();
        for (let i = 0; i < 5; i++) {
            session.undo();
            engine.render(true);
            await new Promise((resolve) => setTimeout(resolve, 0));
            session.redo();
            engine.render(true);
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        return { before, after: read(), cycles: 5 };
    });
    check(JSON.stringify(memory.before) === JSON.stringify(memory.after), "五轮拆出撤销／重做后双视口几何、纹理与节点计数回到基线");
    await frame.evaluate((id) => window.__editorDebug.session.selectEntity(id), extracted.entity.id);
    const position = frame
        .locator(".field-row")
        .filter({ has: frame.locator(".field-row__label", { hasText: /^位置 · 米$/ }) })
        .getByRole("spinbutton", { name: "X", exact: true });
    await position.fill(String(extracted.entity.position[0] + 5));
    await position.press("Enter");
    const variant = frame.getByRole("spinbutton", { name: "模型变体", exact: true });
    await variant.fill(String(extracted.entity.worldAsset.variant + 1));
    await variant.press("Enter");
    await saved();
    await open();
    check(
        await frame.evaluate(
            ({ id, sourceId, x, variant }) => {
                const entities = window.__editorDebug.session.project.entities,
                    e = entities.find((entity) => entity.id === id);
                return Math.abs(e.position[0] - x) < 1e-6 && e.worldAsset.variant === variant && entities.find((entity) => entity.id === sourceId).worldAsset.layout.removed.length === 1;
            },
            { id: extracted.entity.id, sourceId: source.id, x: extracted.entity.position[0] + 5, variant: extracted.entity.worldAsset.variant + 1 },
        ),
        "拆出后人工摆位和修改变体可保存，刷新后仍可独立编辑",
    );
    const contract = resolve(artifacts, `handoff-${randomUUID()}.json`);
    const current = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes[0];
    writeFileSync(contract, JSON.stringify({ scene: current, sourceId: source.id, propId: extracted.entity.id }));
    const go = spawnSync("go", ["test", "./internal/app", "-run", "^TestCloudAgentDirectorExtractedLayoutHandoff$", "-count=1"], {
        cwd: resolve(import.meta.dirname, "../../backend"),
        env: { ...process.env, GOFLAGS: "-ldflags=-s", DIRECTOR_LAYOUT_EXTRACTION_CONTRACT_PATH: contract },
        encoding: "utf8",
        timeout: 180000,
    });
    assert.equal(go.status, 0, `${go.stdout}\n${go.stderr}`);
    const received = JSON.parse(readFileSync(contract + ".agent.json", "utf8"));
    check(await frame.evaluate((document) => window.__editorDebug.session.replaceSceneDocument(document, "Agent接手拆出道具"), migratePrevisDocument(received)), "正式Agent工具修改拆出道具，保留人工摆位与原布景移除列表并拒绝过期快照");
    await saved();
    await open();
    check(
        await frame.evaluate(
            ({ id, sourceId, x }) => {
                const entities = window.__editorDebug.session.project.entities,
                    e = entities.find((entity) => entity.id === id);
                return Math.abs(e.position[0] - x) < 1e-6 && e.worldAsset.variant === 6 && e.color === "#ff8811" && entities.find((entity) => entity.id === sourceId).worldAsset.layout.removed.length === 1;
            },
            { id: extracted.entity.id, sourceId: source.id, x: extracted.entity.position[0] + 5 },
        ),
        "Agent接手后保存重开，人工位移、Agent变体与颜色仍一致",
    );
    check(errors.length === 0, `无未捕获页面异常：${errors.join("；")}`);
    await frame.evaluate((id) => {
        window.__editorDebug.session.selectEntity(id);
        window.__editorDebug.session.focusSelected();
    }, extracted.entity.id);
    await page.screenshot({ path: resolve(artifacts, "03-restored.png") });
    writeFileSync(resolve(artifacts, "result.json"), JSON.stringify({ canvasId, results, extracted, memory }, null, 2));
    console.log(`布景拆出真实画布验收通过：${results.length}项`);
} catch (error) {
    await page.screenshot({ path: resolve(artifacts, "failure.png") });
    throw error;
} finally {
    await browser.close();
}
