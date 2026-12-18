/** 真实编辑器验收左侧布景、右侧返回、滚动恢复和明暗／窄屏，不调用收费模型。 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
const url = process.env.DIRECTOR_URL || "http://127.0.0.1:3108/director-desk.html";
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath, "需要 Chrome");
const artifacts = resolve("../.local/cache/verify/director-v3/navigation");
mkdirSync(artifacts, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const results = [],
    errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const check = (value, name) => {
    assert.ok(value, name);
    results.push(name);
    console.log(`PASS ${name}`);
};
try {
    await page.goto(url);
    await page.waitForFunction(() => window.__editorDebug?.store.getState().engineReady);
    const inspector = page.getByRole("complementary", { name: "属性面板", exact: true });
    const actorId = await page.evaluate(() => {
        const { session } = window.__editorDebug;
        const entity = session.project.entities.find((item) => item.kind === "actor");
        session.selectEntity(entity.id);
        session.setInspectorTab("base");
        return entity.id;
    });
    await inspector.getByRole("tab", { name: "属性", exact: true }).waitFor();
    const scroll = await inspector.locator(".inspector__body").evaluate((node) => {
        node.scrollTop = 80;
        return node.scrollTop;
    });
    await inspector.getByRole("tab", { name: "走位", exact: true }).click();
    await page.getByRole("button", { name: "回到场景", exact: true }).click();
    check(await inspector.getByRole("heading", { name: "3D 场景" }).isVisible(), "场景按钮始终可回到根面板");
    await page.getByRole("button", { name: "返回上一级", exact: true }).click();
    check(
        await page.evaluate((id) => {
            const s = window.__editorDebug.store.getState();
            return s.selected === id && s.inspectorTab === "path";
        }, actorId),
        "返回恢复上一对象与走位页签",
    );
    await page.getByRole("button", { name: "返回上一级", exact: true }).click();
    check((await inspector.getByRole("tab", { name: "属性", exact: true }).getAttribute("aria-selected")) === "true", "继续返回恢复属性页签");
    check(await inspector.locator(".inspector__body").evaluate((node, top) => node.scrollTop === top, scroll), "返回恢复属性滚动位置");
    await page.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectScene();
        session.setInspectorTab("blocking");
    });
    await inspector.getByRole("tab", { name: "调度", exact: true }).waitFor();
    await page.getByRole("button", { name: "返回上一级", exact: true }).click();
    check(
        await page.evaluate((id) => {
            const s = window.__editorDebug.store.getState();
            return s.selected === id && s.inspectorTab === "base";
        }, actorId),
        "一次深层导航只需返回一步，不落入内部过渡页",
    );
    await page.getByRole("button", { name: "布景", exact: true }).click();
    const sidebar = page.getByRole("complementary", { name: "侧栏", exact: true });
    check((await sidebar.locator(".world-layout-card").count()) === 7, "左侧布景直接列出七种模板");
    await page.waitForFunction(() => {
        const images = [...document.querySelectorAll(".world-layout-preview img")];
        return images.length === 7 && images.every((image) => image.complete && image.naturalWidth === 192);
    });
    const thumbnails = await sidebar.locator(".world-layout-preview img").evaluateAll((images) => images.map((image) => image.src));
    check(new Set(thumbnails).size === 7, "七种模板均渲染真实且不同的布景缩略图");
    await page.getByRole("button", { name: "资产", exact: true }).click();
    await page.getByRole("button", { name: "布景", exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll(".world-layout-preview img").length === 7);
    check(JSON.stringify(await sidebar.locator(".world-layout-preview img").evaluateAll((images) => images.map((image) => image.src))) === JSON.stringify(thumbnails), "重复打开复用缩略图缓存");
    await sidebar.getByRole("button", { name: "添加乡村布景", exact: true }).click();
    await page.getByRole("spinbutton", { name: "布景种子", exact: true }).waitFor();
    check(
        await page.evaluate(() => {
            const { session, store } = window.__editorDebug;
            const e = session.current();
            return e.worldAsset?.type === "layout" && e.worldAsset.layout.template === "village" && store.getState().inspectorTab === "base";
        }),
        "模板生成真实布景并打开右侧参数",
    );
    const createdName = await inspector.getByRole("heading", { level: 2 }).textContent();
    await sidebar.getByRole("button", { name: `编辑${createdName}布景`, exact: true }).waitFor();
    check(await sidebar.getByRole("button", { name: `编辑${createdName}布景`, exact: true }).isVisible(), "已建布景可从左侧再次选中");
    for (const theme of ["light", "dark"]) {
        await page.getByRole("button", { name: "更多", exact: true }).click();
        await page.getByRole("menuitem", { name: theme === "light" ? "浅色" : "深色", exact: true }).click();
        await page.waitForFunction((value) => document.documentElement.dataset.editorTheme === value, theme);
        await page.waitForTimeout(300);
        check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${theme} 桌面无横向溢出`);
        await page.screenshot({ path: resolve(artifacts, `desktop-${theme}.png`) });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await page.getByRole("button", { name: "布景", exact: true }).click();
    await sidebar.getByRole("button", { name: `编辑${createdName}布景`, exact: true }).click();
    check(await page.getByRole("spinbutton", { name: "布景种子", exact: true }).isVisible(), "窄屏选中布景后切到参数面板");
    check(await page.getByRole("button", { name: "返回上一级", exact: true }).isVisible(), "窄屏返回入口可达");
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "窄屏无横向溢出");
    await page.screenshot({ path: resolve(artifacts, "narrow.png") });
    check(errors.length === 0, `真实浏览器无未捕获异常：${errors.join("；")}`);
    writeFileSync(resolve(artifacts, "result.json"), JSON.stringify({ url, results, errors }, null, 2));
} catch (error) {
    await page.screenshot({ path: resolve(artifacts, "failure.png") });
    console.error(await page.evaluate(() => ({ text: document.body.innerText, sidebar: window.__editorDebug?.store.getState().sidebarTab })));
    throw error;
} finally {
    await browser.close();
}
