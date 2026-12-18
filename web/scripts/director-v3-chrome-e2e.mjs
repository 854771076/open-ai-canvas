/** V3 原生编辑器的真实浏览器验收；复用已启动的本地 Vite，不启动第二份服务。 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const url = process.env.DIRECTOR_URL || "http://127.0.0.1:3107/director-desk.html";
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath, "需要 Chrome；可通过 CHROME_BIN 指定");
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const results = [];
const check = (condition, name) => {
    assert.ok(condition, name);
    results.push(name);
    console.log(`PASS ${name}`);
};
const artifactDir = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifactDir, { recursive: true });
let page;
try {
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
        if (message.type() === "error") errors.push(`${message.text()} ${message.location().url}`);
    });
    page.on("response", (response) => {
        if (response.status() >= 400) errors.push(`${response.status()} ${new URL(response.url()).pathname}`);
    });
    await page.goto(url);
    await page.waitForFunction(() => window.__editorDebug?.store.getState().engineReady);
    check(!(await page.getByRole("navigation", { name: "侧栏面板" }).isVisible()), "真实 V3 编辑器默认收起左侧导航");
    await page.getByRole("button", { name: "展开侧栏", exact: true }).click();
    check(await page.getByRole("navigation", { name: "侧栏面板" }).isVisible(), "顶部入口展开侧栏导航");
    await page.getByRole("button", { name: "收起侧栏", exact: true }).click();
    check(!(await page.getByRole("navigation", { name: "侧栏面板" }).isVisible()), "收起侧栏同时隐藏导航");
    await page.locator(".viewport__panel--stage canvas").hover();
    await page.getByRole("tooltip", { name: "展开侧栏", exact: true }).waitFor({ state: "hidden" });
    for (const [key, mode, label] of [
        ["1", "select", "选择"],
        ["2", "translate", "移动"],
        ["3", "rotate", "旋转"],
        ["4", "scale", "缩放物体"],
    ]) {
        await page.locator(".viewport__panel--stage canvas").focus();
        await page.keyboard.press(key);
        check((await page.getByRole("button", { name: label, exact: true }).getAttribute("aria-pressed")) === "true", `${key} 切换${label}`);
        const gizmo = await page.evaluate(() => {
            const engine = window.__editorDebug.session.engineOrNull;
            return { attached: Boolean(engine.gizmo.object), mode: engine.gizmo.getMode() };
        });
        check(mode === "select" ? !gizmo.attached : gizmo.mode === mode, `${label}实际控制变换手柄`);
    }
    const readNavigation = () => page.evaluate(() => ({ position: window.__editorDebug.session.engineOrNull.editorCamera.position.toArray(), document: JSON.stringify(window.__editorDebug.session.history.document()) }));
    await page.locator(".viewport__panel--stage canvas").click({ position: { x: 12, y: 12 } });
    const before = await readNavigation();
    await page.keyboard.down("w");
    await page.waitForTimeout(500);
    await page.keyboard.up("w");
    const after = await readNavigation();
    const distance = Math.hypot(...before.position.map((value, index) => value - after.position[index]));
    check(distance > 0.1, "WASD 使观察相机实际移动");
    check(before.document === after.document, "自由观察不修改摄影机或工程");
    // OrbitControls 的阻尼可以继续衰减，先等稳定，再验证松键不会持续移动。
    await page.waitForTimeout(500);
    const stopped = await readNavigation();
    await page.waitForTimeout(250);
    const idle = await readNavigation();
    check(Math.hypot(...stopped.position.map((value, index) => value - idle.position[index])) < 0.001, "松键后停止漫游");
    await page.keyboard.down("w");
    await page.waitForTimeout(100);
    await page.getByRole("button", { name: "选择", exact: true }).focus();
    await page.waitForTimeout(200);
    const unfocused = await readNavigation();
    await page.waitForTimeout(250);
    const unfocusedLater = await readNavigation();
    await page.keyboard.up("w");
    check(Math.hypot(...unfocused.position.map((value, index) => value - unfocusedLater.position[index])) < 0.001, "焦点离开视口后停止漫游");
    check(await page.getByRole("button", { name: "选择", exact: true }).evaluate((button) => button === document.activeElement), "键盘焦点保留在控件");
    await page.getByRole("button", { name: "展开侧栏", exact: true }).click();
    await page.getByRole("button", { name: "资产", exact: true }).click();
    await page.locator('.asset-card[title="楼房"]').click();
    const floors = page.getByRole("spinbutton", { name: "层数", exact: true });
    await floors.fill("3");
    await floors.press("Enter");
    await page.getByRole("combobox", { name: "屋顶", exact: true }).click();
    await page.locator(".ant-select-dropdown").getByText("中式飞檐", { exact: true }).click();
    const building = await page.evaluate(() => {
        const debug = window.__editorDebug;
        const entity = debug.session.project.entities.find((entity) => entity.id === debug.store.getState().selected);
        const bounds = debug.session.engineOrNull.worldBounds(entity.id);
        return { asset: entity.worldAsset, height: bounds.max.y - bounds.min.y };
    });
    check(building.asset?.params.floors === 3 && building.asset.params.roof === "chinese" && building.height > 9, "建筑参数控件修改真实模型并保留枚举参数");
    await page.getByRole("button", { name: "回到场景", exact: true }).click();
    const worldSwitch = page.getByRole("switch", { name: "开启世界环境", exact: true });
    if (!(await worldSwitch.isChecked())) await worldSwitch.click();
    check((await page.evaluate(() => window.__editorDebug.store.getState().selected)) === "", "修改世界设置保留环境检查器上下文");
    await page.getByRole("combobox", { name: "世界天气", exact: true }).click();
    await page.locator(".ant-select-dropdown").getByText("雪", { exact: true }).click();
    const weather = await page.evaluate(() => ({ world: window.__editorDebug.session.project.world, far: window.__editorDebug.session.engineOrNull.editorCamera.far }));
    check(weather.world.weather === "snow" && weather.far === 12000, "天气进入工程并扩展世界观察范围");
    await page.getByRole("button", { name: "布景", exact: true }).click();
    await page.getByRole("button", { name: "添加森林布景", exact: true }).click();
    await page.getByRole("spinbutton", { name: "布景种子", exact: true }).waitFor();
    const layout = await page.evaluate(() => {
        const debug = window.__editorDebug;
        const selected = debug.store.getState().selected;
        return { asset: debug.session.project.entities.find((entity) => entity.id === selected)?.worldAsset, instances: debug.session.engineOrNull.models.get(selected)?.children.length };
    });
    check(layout.asset?.type === "layout" && layout.asset.layout.template === "forest" && layout.instances > 1, "布景模板生成真实实例并打开参数编辑");
    const reload = await page.evaluate(() => {
        const session = window.__editorDebug.session;
        const saved = JSON.parse(JSON.stringify(session.history.document()));
        const applied = session.importSceneDocument(saved, "验收保存重开");
        const project = session.project;
        return {
            applied,
            snow: project.world?.weather === "snow",
            building: project.entities.find((entity) => entity.asset === "world:building")?.worldAsset?.params,
            layout: project.entities.find((entity) => entity.asset === "world:layout")?.worldAsset?.layout,
        };
    });
    check(reload.applied && reload.snow && reload.building?.roof === "chinese" && reload.building.floors === 3 && reload.layout?.template === "forest", "文档保存重开后天气、建筑及布景仍可编辑");
    await page.screenshot({ path: resolve(artifactDir, "native-desktop.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "窄屏无页面横向溢出");
    await page.screenshot({ path: resolve(artifactDir, "native-narrow.png") });
    check(errors.length === 0, `浏览器无异常或失败资源：${errors.join("；")}`);
    writeFileSync(resolve(artifactDir, "native-result.json"), JSON.stringify({ url, assertions: results.length, results, navigationMeters: distance }, null, 2));
    console.log(`V3 原生编辑器验收通过：${results.length} 项`);
} catch (error) {
    if (page && !page.isClosed()) {
        await page.screenshot({ path: resolve(artifactDir, "failure.png") });
        const state = await page.evaluate(() => ({ text: document.body.innerText, status: window.__editorDebug?.store.getState().status, busy: window.__editorDebug?.store.getState().busy, world: window.__editorDebug?.session.project.world }));
        writeFileSync(resolve(artifactDir, "failure.json"), JSON.stringify(state, null, 2));
        console.error("浏览器失败状态：", state);
    }
    throw error;
} finally {
    await browser.close();
}
