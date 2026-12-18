/** 使用真实 Agent 生成的工程验收原生精修，不用静态仿制页面。 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { Color } from "three";
import { directorAgentContract } from "./director-agent-contract.mjs";
import { projectPrevisScene, migratePrevisDocument } from "../director-desk/src/integration/previs-document.ts";

const url = process.env.DIRECTOR_URL || "http://127.0.0.1:3108/director-desk.html?theme=light";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(url).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath, "需要 Chrome");
const native = directorAgentContract();
const artifactDir = resolve(import.meta.dirname, "../../.local/cache/verify/director-v3");
mkdirSync(artifactDir, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    const known = new WeakSet();
    window.__modelingContexts = { created: 0, active: 0, lost: 0, previewCreated: 0, previewActive: 0, previewLost: 0 };
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        const context = original.call(this, type, ...args);
        if (context && (type === "webgl" || type === "webgl2") && !known.has(this)) {
            known.add(this);
            window.__modelingContexts.created++;
            window.__modelingContexts.active++;
            const preview = Boolean(this.closest(".previs-modeling__preview"));
            if (preview) {
                window.__modelingContexts.previewCreated++;
                window.__modelingContexts.previewActive++;
            }
            this.addEventListener(
                "webglcontextlost",
                () => {
                    window.__modelingContexts.active--;
                    window.__modelingContexts.lost++;
                    if (preview) {
                        window.__modelingContexts.previewLost++;
                        window.__modelingContexts.previewActive--;
                    }
                },
                { once: true },
            );
        }
        return context;
    };
});
page.setDefaultTimeout(60_000);
const errors = [];
page.on("pageerror", (error) => {
    errors.push(error.message);
    console.log("BROWSER_ERROR", error.message);
});
const results = [];
const check = (condition, name) => {
    assert.ok(condition, name);
    results.push(name);
    console.log(`PASS ${name}`);
};
const select = (id) =>
    page.evaluate((id) => {
        window.__editorDebug.session.selectEntity(id);
        window.__editorDebug.store.getState().patch({ inspectorTab: "base" });
    }, id);
const sculpt = () => page.getByRole("dialog", { name: "自由造型", exact: true });
const mesh = () => page.getByRole("dialog", { name: "三角网格建模", exact: true });
const settleDialog = async (dialog) => {
    await dialog.evaluate(async (node) => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await Promise.all(
            node
                .getAnimations({ subtree: true })
                .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
                .map((animation) => animation.finished.catch(() => {})),
        );
    });
};
try {
    await page.goto(url);
    await page.waitForFunction(() => window.__editorDebug?.store.getState().engineReady);
    check(await page.evaluate((document) => window.__editorDebug.session.importSceneDocument(document), native), "服务端 Agent 工程在真实 V3 页面打开");
    const baselineContexts = await page.evaluate(() => window.__modelingContexts.active);
    await select("agent-sculpt-new");
    const before = await page.evaluate(() => ({ project: JSON.stringify(window.__editorDebug.session.project), count: window.__editorDebug.session.history.undoStack.length }));
    let releasePreview;
    const previewGate = new Promise((resolve) => {
        releasePreview = resolve;
    });
    const previewRoute = "**/src/components/canvas/previs/previs-sculpt-editor.tsx*";
    const pendingPreviewRoutes = [];
    await page.route(previewRoute, async (route) => {
        const task = previewGate.then(() => route.continue());
        pendingPreviewRoutes.push(task);
        await task;
    });
    await page.getByRole("button", { name: "精修自由造型", exact: true }).click();
    await sculpt()
        .getByRole("button", { name: /^取\s*消$/ })
        .click();
    await sculpt().waitFor({ state: "hidden" });
    check(await page.evaluate(() => !window.__editorDebug.store.getState().busy && !window.__editorDebug.store.getState().worldModeling), "预览模块仍在加载时可取消，并释放编辑占用");
    releasePreview();
    await Promise.all(pendingPreviewRoutes);
    await page.unroute(previewRoute);
    await page.getByRole("button", { name: "精修自由造型", exact: true }).click();
    await sculpt().getByRole("button", { name: "确认造型", exact: true }).waitFor();
    await sculpt().getByRole("textbox", { name: "名称", exact: true }).fill("取消时不保存");
    check(await page.evaluate(() => window.__editorDebug.store.getState().busy), "精修打开时暂停场景编辑，加载预览后仍保持操作隔离");
    await sculpt()
        .getByRole("button", { name: /取\s*消/ })
        .click();
    await sculpt().waitFor({ state: "hidden" });
    check(
        await page.evaluate((before) => JSON.stringify(window.__editorDebug.session.project) === before.project && window.__editorDebug.session.history.undoStack.length === before.count && !window.__editorDebug.store.getState().busy, before),
        "取消造型精修不改变工程或撤销历史，并恢复操作",
    );
    await page.getByRole("button", { name: "精修自由造型", exact: true }).click();
    const recipe = await page.evaluate(() => structuredClone(window.__editorDebug.session.project.entities.find((item) => item.id === "agent-sculpt-new").worldAsset.recipe));
    recipe.parts[0].size[1] = 4;
    await sculpt().locator("summary").click();
    await sculpt().getByRole("textbox", { name: "高级配方 JSON", exact: true }).fill(JSON.stringify(recipe));
    await sculpt().getByRole("button", { name: "校验并应用配方", exact: true }).click();
    await sculpt().getByRole("textbox", { name: "名称", exact: true }).fill("人工精修造型");
    await sculpt().getByRole("button", { name: "确认造型", exact: true }).click();
    await sculpt().waitFor({ state: "hidden" });
    check(
        await page.evaluate((count) => {
            const { session } = window.__editorDebug;
            const object = session.project.entities.find((item) => item.id === "agent-sculpt-new");
            const box = session.engineOrNull.worldBounds(object.id);
            return object.name === "人工精修造型" && object.worldAsset.recipe.parts[0].size[1] === 4 && Math.abs(box.max.y - box.min.y - 4) < 1e-6 && session.history.undoStack.length === count + 1;
        }, before.count),
        "人工精修 Agent 造型更新真实几何，保留身份并仅新增一次撤销",
    );
    await page.evaluate(() => window.__editorDebug.session.undo());
    check(await page.evaluate((before) => JSON.stringify(window.__editorDebug.session.project) === before.project, before), "一次撤销恢复完整造型工程");
    await page.evaluate(() => window.__editorDebug.session.redo());
    check(await page.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "agent-sculpt-new").worldAsset.recipe.parts[0].size[1] === 4), "重做恢复精修配方");
    await page.getByRole("button", { name: "精修自由造型", exact: true }).click();
    await sculpt().getByRole("button", { name: "确认造型", exact: true }).waitFor();
    await page.evaluate(() => window.__editorDebug.session.undo());
    await sculpt().getByRole("button", { name: "确认造型", exact: true }).click();
    await sculpt().getByRole("alert").filter({ hasText: "工程已变化" }).waitFor();
    check(await page.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "agent-sculpt-new").worldAsset.recipe.parts[0].size[1] !== 4), "工程更换后旧精修结果明确拒绝，不覆盖当前工程");
    await sculpt()
        .getByRole("button", { name: /取\s*消/ })
        .click();
    await page.evaluate(() => window.__editorDebug.session.redo());
    await select("agent-mesh-new");
    const meshBefore = await page.evaluate(() => ({ source: JSON.stringify(window.__editorDebug.session.project.entities.find((item) => item.id === "agent-mesh-new")), count: window.__editorDebug.session.history.undoStack.length }));
    await page.getByRole("button", { name: "编辑顶点／边／面", exact: true }).click();
    await mesh().getByText("面", { exact: true }).click();
    await mesh().getByRole("button", { name: "全选", exact: true }).click();
    await mesh().getByRole("button", { name: "挤出选中面", exact: true }).click();
    await mesh().getByRole("button", { name: "保存网格修改", exact: true }).click();
    await mesh().waitFor({ state: "hidden" });
    await page.waitForFunction(() => !window.__editorDebug.store.getState().busy);
    await page.locator(".viewport__panel--stage canvas").click({ position: { x: 12, y: 12 } });
    const navigationBefore = await page.evaluate(() => ({ position: window.__editorDebug.session.engineOrNull.editorCamera.position.toArray(), document: JSON.stringify(window.__editorDebug.session.history.document()) }));
    await page.keyboard.down("w");
    await page.waitForTimeout(500);
    await page.keyboard.up("w");
    const navigationAfter = await page.evaluate(() => ({ position: window.__editorDebug.session.engineOrNull.editorCamera.position.toArray(), document: JSON.stringify(window.__editorDebug.session.history.document()) }));
    check(Math.hypot(...navigationBefore.position.map((value, index) => value - navigationAfter.position[index])) > 0.05, "精修关闭后 WASD 恢复实际观察移动");
    check(navigationBefore.document === navigationAfter.document, "精修后的自由观察不修改工程");
    check(
        await page.evaluate((before) => {
            const { session } = window.__editorDebug;
            const object = session.project.entities.find((item) => item.id === "agent-mesh-new");
            return object.worldAsset.mesh.vertices.length > 3 && object.worldAsset.mesh.triangles.length > 1 && session.history.undoStack.length === before.count + 1 && Boolean(session.engineOrNull.worldBounds(object.id));
        }, meshBefore),
        "Agent 三角网格可人工选面挤出，原生拓扑驱动实际模型并一次提交",
    );
    await page.evaluate(() => window.__editorDebug.session.undo());
    check(await page.evaluate((before) => JSON.stringify(window.__editorDebug.session.project.entities.find((item) => item.id === "agent-mesh-new")) === before.source, meshBefore), "一次撤销恢复网格原拓扑与颜色");
    await page.evaluate(() => window.__editorDebug.session.redo());
    await select("agent-primitive-new");
    const copyBefore = await page.evaluate(() => ({ source: JSON.stringify(window.__editorDebug.session.project.entities.find((item) => item.id === "agent-primitive-new")), count: window.__editorDebug.session.project.entities.length }));
    await page.getByRole("button", { name: "复制为可编辑网格", exact: true }).click();
    await mesh().getByRole("textbox", { name: "名称", exact: true }).fill("静态网格副本");
    await mesh().getByRole("button", { name: "加入场景", exact: true }).click();
    await mesh().waitFor({ state: "hidden" });
    check(
        await page.evaluate((before) => {
            const { session } = window.__editorDebug;
            return (
                JSON.stringify(session.project.entities.find((item) => item.id === "agent-primitive-new")) === before.source &&
                session.project.entities.length === before.count + 1 &&
                session.project.entities.some((item) => item.name === "静态网格副本" && item.worldAsset?.type === "mesh")
            );
        }, copyBefore),
        "世界静态资产复制为可编辑网格，源对象保留",
    );
    const saved = await page.evaluate(() => window.__editorDebug.session.exportSceneDocument());
    const contractPath = resolve(artifactDir, "modeling-manual-scene.json");
    writeFileSync(contractPath, JSON.stringify(projectPrevisScene(saved)));
    if (existsSync(contractPath + ".agent.json")) unlinkSync(contractPath + ".agent.json");
    const agent = spawnSync("go", ["test", "./internal/app", "-run", "^TestCloudAgentDirectorManualModelingRoundTrip$", "-count=1"], {
        cwd: resolve(import.meta.dirname, "../../backend"),
        env: { ...process.env, DIRECTOR_MODELING_CONTRACT_PATH: contractPath },
        encoding: "utf8",
        timeout: 180000,
    });
    assert.equal(agent.status, 0, `${agent.stdout}\n${agent.stderr}\n${agent.error ?? ""}`);
    const afterAgent = migratePrevisDocument(JSON.parse(readFileSync(contractPath + ".agent.json", "utf8")));
    check(await page.evaluate((document) => window.__editorDebug.session.importSceneDocument(document), afterAgent), "人工精修后经正式 Agent 写路径接手，结果通过 V3 校验并重新载入");
    const expectedPaint = new Color("#336699").toArray();
    check(
        await page.evaluate((expectedPaint) => {
            const { session } = window.__editorDebug;
            const sculpt = session.project.entities.find((item) => item.id === "agent-sculpt-new");
            const mesh = session.project.entities.find((item) => item.id === "agent-mesh-new");
            const bounds = session.engineOrNull.worldBounds(sculpt.id);
            let paint = null;
            session.engineOrNull.models.get(mesh.id).traverse((node) => {
                const color = node.geometry?.getAttribute("color");
                if (!paint && color) paint = [color.getX(0), color.getY(0), color.getZ(0)];
            });
            return (
                sculpt.worldAsset.recipe.parts[0].size[1] === 5 && mesh.worldAsset.mesh.colors[0] === "#336699" && Math.abs(bounds.max.y - bounds.min.y - 5) < 1e-6 && paint && paint.every((value, index) => Math.abs(value - expectedPaint[index]) < 1e-6)
            );
        }, expectedPaint),
        "Agent 修改人工配方和网格颜色后驱动真实几何与材质",
    );
    await select("agent-sculpt-new");
    await page.getByRole("button", { name: "精修自由造型", exact: true }).click();
    check((await sculpt().getByRole("textbox", { name: "名称", exact: true }).inputValue()) === "人工精修造型", "重开后仍可继续编辑造型配方");
    await sculpt()
        .getByRole("button", { name: /取\s*消/ })
        .click();
    const gpuBefore = await page.evaluate(() => {
        const engine = window.__editorDebug.session.engineOrNull;
        engine.render(true);
        return engine.editorRenderer.info.memory.geometries;
    });
    for (let index = 0; index < 5; index++) {
        const created = await page.evaluate(() => window.__modelingContexts.previewCreated);
        await page.getByRole("button", { name: "精修自由造型", exact: true }).click();
        await page.waitForFunction((created) => window.__modelingContexts.previewCreated > created, created);
        await sculpt()
            .getByRole("button", { name: /取\s*消/ })
            .click();
        await page.waitForFunction(() => window.__modelingContexts.previewActive === 0);
    }
    const previewResources = await page.evaluate(() => ({ ...window.__modelingContexts, geometries: window.__editorDebug.session.engineOrNull.editorRenderer.info.memory.geometries }));
    check(previewResources.previewCreated >= 5 && previewResources.previewActive === 0 && previewResources.active <= baselineContexts && previewResources.geometries === gpuBefore, "五次精修预览关闭后释放 WebGL 上下文，主视口几何资源不增长");
    await page.getByRole("button", { name: "更多", exact: true }).click();
    await page.getByRole("menuitem", { name: "深色", exact: true }).click();
    await page.getByRole("button", { name: "精修自由造型", exact: true }).click();
    await settleDialog(sculpt());
    const dark = await sculpt()
        .locator(".previs-modeling")
        .evaluate((node) => ({ background: getComputedStyle(node).backgroundColor, color: getComputedStyle(node).color }));
    check(dark.background !== "rgba(0, 0, 0, 0)" && dark.color !== "rgb(0, 0, 0)", "精修外壳在深色主题有明确背景和可读文字");
    await page.screenshot({ path: resolve(artifactDir, "modeling-dark-sculpt.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await settleDialog(sculpt());
    await page.waitForFunction(() => {
        const dialog = document.querySelector(".director-modeling-dialog");
        if (!dialog || getComputedStyle(dialog).transform !== "none") return false;
        const box = dialog.getBoundingClientRect();
        return box.left >= -1 && box.right <= window.innerWidth + 1;
    });
    const bounds = await sculpt().boundingBox();
    check(bounds && bounds.x >= -1 && bounds.x + bounds.width <= 391, "窄屏精修弹窗保持在视口宽度内");
    const cancelBounds = await sculpt()
        .getByRole("button", { name: /^取\s*消$/ })
        .boundingBox();
    check(cancelBounds && cancelBounds.y >= 0 && cancelBounds.y + cancelBounds.height <= 844, "窄屏精修的取消与确认区域保持可见");
    await page.screenshot({ path: resolve(artifactDir, "modeling-narrow-editor.png") });
    await sculpt()
        .getByRole("button", { name: /取\s*消/ })
        .click();
    await page.screenshot({ path: resolve(artifactDir, "modeling-narrow.png") });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await select("agent-mesh-new");
    await page.getByRole("button", { name: "编辑顶点／边／面", exact: true }).click();
    await mesh().locator(".previs-modeling__preview canvas").waitFor();
    await settleDialog(mesh());
    await page.waitForFunction(() => {
        const dialog = document.querySelector(".director-modeling-dialog");
        return dialog && getComputedStyle(dialog).transform === "none" && getComputedStyle(dialog).opacity === "1";
    });
    await page.screenshot({ path: resolve(artifactDir, "modeling-dark-mesh.png") });
    await mesh()
        .getByRole("button", { name: /^取\s*消$/ })
        .click();
    await mesh().waitFor({ state: "hidden" });
    check(!errors.length, `精修浏览器无运行异常：${errors.join("；")}`);
    writeFileSync(resolve(artifactDir, "modeling-result.json"), JSON.stringify({ results, passed: results.length, dark, previewResources }, null, 2));
    console.log(`V3 精修验收通过：${results.length} 项`);
} catch (error) {
    writeFileSync(
        resolve(artifactDir, "modeling-state.json"),
        JSON.stringify(
            await page.evaluate(() => ({
                request: window.__editorDebug?.store.getState().worldModeling,
                busy: window.__editorDebug?.store.getState().busy,
                status: window.__editorDebug?.store.getState().status,
                contexts: window.__modelingContexts,
                modals: [...document.querySelectorAll('[role="dialog"]')].map((node) => ({ text: node.textContent?.slice(-120), connected: node.isConnected })),
            })),
            null,
            2,
        ),
    );
    await page.screenshot({ path: resolve(artifactDir, "modeling-failure.png") }).catch(() => {});
    writeFileSync(
        resolve(artifactDir, "modeling-failure.txt"),
        await page
            .locator("body")
            .innerText()
            .catch(() => ""),
    );
    throw error;
} finally {
    await browser.close();
}
