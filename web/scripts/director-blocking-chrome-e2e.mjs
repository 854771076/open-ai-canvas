/** 正式 Agent 空间参考进入真实导演台，再完成人工绘制、应用、删除、保存和输出排除验收。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { directorAgentContract } from "./director-agent-contract.mjs";

const artifacts = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifacts, { recursive: true });
const fixturePath = resolve(artifacts, "blocking-contract.json");
process.env.DIRECTOR_BLOCKING_ARTIFACT = fixturePath;
directorAgentContract();
const scene = JSON.parse(readFileSync(fixturePath, "utf8"));
const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath);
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
    const canvasId = `director-blocking-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "导演空间参考验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "blocking-shot",
                    type: "video",
                    title: "空间调度镜头",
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
        await frame.waitForFunction(() => window.__editorDebug?.session.project.blocking?.markers.length === 1, undefined, { timeout: 60000 });
        await frame.getByRole("button", { name: "空间标记与参考轨迹", exact: true }).click();
        return frame;
    };
    let frame = await open();
    check((await frame.getByRole("button", { name: "点击放标记", exact: true }).isVisible()) && (await frame.evaluate(() => window.__editorDebug.session.project.blocking.paths.length === 1)), "真实调度面板可发现并显示 Agent 创建的标记与参考线");
    const originalCount = await frame.evaluate(() => window.__editorDebug.session.project.entities.length);
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            session.seek(4);
            const p = session.engineOrNull.models.get("repro-box-1").position;
            return Math.abs(p.x - 6) < 1e-8 && Math.abs(p.y - 4) < 1e-8;
        }),
        "Agent 按参考线标签生成的运动实际驱动 Three 模型并保留高度",
    );
    const capture = () => frame.evaluate(async () => (await window.__editorDebug.session.renderPreview({ seconds: 0, cameraId: "program", size: 640 })).dataUrl);
    const before = await capture();
    const canvas = frame.locator(".viewport__panel--stage canvas").first();
    await frame.getByRole("button", { name: "点击放标记", exact: true }).click();
    await canvas.click({ position: { x: 220, y: 320 } });
    await frame.waitForFunction(() => window.__editorDebug.session.project.blocking.markers.length === 2);
    await canvas.press("Escape");
    check(await frame.evaluate((count) => window.__editorDebug.store.getState().blockingMode === null && window.__editorDebug.session.project.entities.length === count, originalCount), "点击地面添加标记，Esc 退出且不新增或移动场景实体");
    const x = frame.getByRole("spinbutton", { name: "空间参考 X", exact: true });
    await x.fill("5");
    await x.press("Enter");
    check(await frame.evaluate(() => window.__editorDebug.session.project.blocking.markers.at(-1).position[0] === 5), "所选标记可通过真实坐标控件编辑");
    await frame.getByRole("button", { name: "画参考轨迹", exact: true }).click();
    let box = await canvas.boundingBox();
    assert.ok(box);
    await page.mouse.move(box.x + box.width * 0.18, box.y + box.height * 0.8);
    await page.mouse.down();
    await page.waitForTimeout(1100);
    check(await frame.evaluate(() => window.__editorDebug.session.engineOrNull.referenceDrawing && !window.__editorDebug.store.getState().busy), "长笔画期间后台封面不会占用渲染器或取消绘制");
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.88, { steps: 8 });
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.8, { steps: 8 });
    await page.mouse.up();
    await frame.waitForFunction(() => window.__editorDebug.session.project.blocking.paths.length === 2);
    check(
        await frame.evaluate((count) => {
            const { session } = window.__editorDebug;
            const p = session.project.blocking.paths.at(-1);
            return p.points.length >= 2 && p.points.length <= 64 && session.project.entities.length === count;
        }, originalCount),
        "真实手绘笔画一次提交有界参考轨迹，不产生对象运动",
    );
    const reference = await frame.evaluate(() => structuredClone(window.__editorDebug.session.project.blocking.paths.at(-1)));
    await frame.getByRole("button", { name: "结束参考绘制", exact: true }).click();
    const after = await capture();
    check(before === after, "空间标记、标签与参考线不进入正式节目输出像素");
    await frame
        .locator(".ant-select")
        .filter({ has: frame.getByRole("combobox", { name: "参考轨迹目标对象", exact: true }) })
        .click();
    await frame
        .locator(".ant-select-item-option")
        .filter({ hasText: /^圆柱 C$/ })
        .click();
    const duration = frame.getByRole("spinbutton", { name: "参考轨迹运动时长", exact: true });
    await duration.fill("2");
    await duration.press("Enter");
    await frame.getByRole("button", { name: "应用为对象运动", exact: true }).click();
    check(
        await frame.evaluate((last) => {
            const { session } = window.__editorDebug;
            session.seek(2);
            const p = session.engineOrNull.models.get("repro-cylinder-1").position;
            return p.toArray().every((value, i) => Math.abs(value - last[i]) < 1e-5);
        }, reference.points.at(-1)),
        "显式应用参考线后目标对象按指定时长移动到真实终点",
    );
    const motion = await frame.evaluate(() => JSON.stringify(window.__editorDebug.session.project.entities.find((item) => item.id === "repro-cylinder-1").path));
    const editPoint = await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("repro-cylinder-1");
        const engine = session.engineOrNull;
        const point = engine.editorCamera.position.clone().fromArray(session.project.entities.find((item) => item.id === "repro-cylinder-1").path.points[0].position);
        point.y += 0.025;
        point.project(engine.editorCamera);
        const rect = engine.editorRenderer.domElement.getBoundingClientRect();
        return { x: (point.x * 0.5 + 0.5) * rect.width, y: (0.5 - point.y * 0.5) * rect.height };
    });
    await canvas.click({ position: editPoint });
    check(await frame.evaluate(() => window.__editorDebug.session.engineOrNull.selectedPoint === 0 && window.__editorDebug.store.getState().inspectorTab === "path"), "重合参考线不阻挡已应用运动路径的真实编辑点选择");
    await frame.evaluate((id) => window.__editorDebug.session.selectBlocking({ kind: "path", id }), reference.id);
    await frame.getByRole("button", { name: "删除当前空间参考", exact: true }).click();
    check(
        await frame.evaluate((motion) => {
            const { session } = window.__editorDebug;
            return session.project.blocking.paths.length === 1 && JSON.stringify(session.project.entities.find((item) => item.id === "repro-cylinder-1").path) === motion;
        }, motion),
        "删除参考线保留已应用运动和场景对象",
    );
    await frame.evaluate(() => window.__editorDebug.session.undo());
    check(await frame.evaluate(() => window.__editorDebug.session.project.blocking.paths.length === 2), "撤销删除恢复参考线及原始身份");
    await frame.getByRole("button", { name: "画参考轨迹", exact: true }).click();
    box = await canvas.boundingBox();
    await page.mouse.move(box.x + 160, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 260, box.y + 350, { steps: 5 });
    await canvas.press("Escape");
    await page.mouse.up();
    check(await frame.evaluate(() => window.__editorDebug.session.project.blocking.paths.length === 2 && window.__editorDebug.session.engineOrNull.orbit.enabled), "Esc 取消未提交笔画并恢复观察控制");
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectBlocking({ kind: "marker", id: session.project.blocking.markers[0].id });
    });
    await canvas.focus();
    await canvas.press("Delete");
    await canvas.press("Delete");
    check(await frame.evaluate((count) => window.__editorDebug.session.project.entities.length === count && window.__editorDebug.session.project.blocking.markers.length === 1, originalCount), "连续 Delete 只删除所选空间参考，不误删场景实体");
    await frame.evaluate(() => window.__editorDebug.session.undo());
    const memory = await frame.evaluate(() => {
        const engine = window.__editorDebug.session.engineOrNull;
        const read = () => [engine.editorRenderer.info.memory.geometries, engine.editorRenderer.info.memory.textures, engine.shotRenderer.info.memory.geometries, engine.shotRenderer.info.memory.textures];
        engine.render();
        const before = read();
        for (let i = 0; i < 20; i++) {
            engine.sample(i / 10);
            engine.render();
        }
        return { before, after: read() };
    });
    check(JSON.stringify(memory.before) === JSON.stringify(memory.after), "空间参考重复采样后双视口几何和纹理计数稳定");
    await frame.getByText("已保存到服务端", { exact: true }).waitFor({ timeout: 60000 });
    const saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes.find((item) => item.id === scene.id);
    check(saved.markers.length === 2 && saved.paths.length === 2 && saved.directorDocument.scenes[0].state.blocking.markers.length === 2, "空间参考写入服务端原生文档及画布读取视图");
    await page.reload();
    await page.getByTitle("打开世界引擎", { exact: true }).click({ timeout: 60000 });
    await page.frameLocator('iframe[title="V3 导演编辑器"]').locator("#director-inspector").waitFor({ timeout: 60000 });
    frame = page.frames().find((item) => item.url().includes("director-desk.html"));
    await frame.waitForFunction(() => window.__editorDebug?.session.project.blocking?.paths.length === 2);
    check(await frame.evaluate((id) => window.__editorDebug.session.project.blocking.paths.some((item) => item.id === id), reference.id), "刷新重开后恢复空间参考身份与编辑主数据");
    check(errors.length === 0, `空间参考流程无未捕获异常：${errors.join("；")}`);
    await page.screenshot({ path: resolve(artifacts, "blocking.png") });
    writeFileSync(resolve(artifacts, "blocking-result.json"), JSON.stringify({ canvasId, passed: results.length, results, originalCount, reference, memory }, null, 2));
    console.log(`V3 空间参考验收通过：${results.length} 项`);
} finally {
    await browser.close();
}
