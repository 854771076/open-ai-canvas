/** 真实画布复现路由中的 V3 宿主验收；只验证明确标为本地的回调，不冒充服务端保存。 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const origin = process.env.DIRECTOR_HOST_ORIGIN || "http://127.0.0.1:3107";
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath, "需要 Chrome；可通过 CHROME_BIN 指定");
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const artifactDir = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifactDir, { recursive: true });
const results = [];
const check = (condition, name) => {
    assert.ok(condition, name);
    results.push(name);
    console.log(`PASS ${name}`);
};
let page;
try {
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
    });
    await page.goto(`${origin}/dev/previs-repro?editor=v3`);
    const editor = async () => {
        const frame = await (await page.waitForSelector('iframe[title="V3 导演编辑器"]')).contentFrame();
        await frame.waitForFunction(() => window.__editorDebug?.store.getState().engineReady);
        await page.locator('iframe[title="V3 导演编辑器"]:not([inert])').waitFor();
        return frame;
    };
    const saved = async (frame) => {
        await frame.getByText("已保存到本地复现台", { exact: true }).waitFor();
    };
    let frame = await editor();
    await saved(frame);
    check(await frame.getByRole("button", { name: "立方体 A", exact: true }).isVisible(), "宿主载入真实画布 fixture，而非 V3 默认人物场景");
    check(await frame.getByRole("button", { name: "打开 Agent", exact: true }).isDisabled(), "未绑定真实 Agent 的复现台明确禁用入口");
    const position = frame.getByRole("spinbutton", { name: "X", exact: true }).first();
    await position.fill("3");
    await position.press("Enter");
    await saved(frame);
    check((await page.locator("body").innerText()).includes("本地 onFlush 次数\n2"), "人工编辑实际经过宿主保存队列");
    const oldTitle = await frame.locator(".inspector__header h2").innerText();
    await frame.evaluate(() => parent.postMessage({ type: "storyai:director-desk-project-changed", payload: { instanceId: "expired-session", revision: 999, scene: { id: "other-scene", title: "不应写入" } } }, location.origin));
    await page.evaluate(() => window.postMessage({ type: "storyai:director-desk-close", payload: { instanceId: "expired-session" } }, location.origin));
    await page.waitForTimeout(100);
    check((await frame.locator(".inspector__header h2").innerText()) === oldTitle && (await page.locator("iframe").count()) === 1, "旧实例和非 iframe 来源的消息不会修改或关闭工程");
    await frame.getByRole("button", { name: "返回画布", exact: true }).click();
    await page.locator("iframe").waitFor({ state: "detached" });
    await page.getByTestId("toggle-workbench").click();
    frame = await editor();
    await saved(frame);
    const reopened = await frame.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").position);
    check(reopened[0] === 3, "关闭并重新打开后保留原生编辑结果");
    const canvas = frame.locator(".viewport__panel--stage canvas");
    await canvas.click({ position: { x: 12, y: 12 } });
    const before = await frame.evaluate(() => window.__editorDebug.session.engineOrNull.editorCamera.position.toArray());
    await page.keyboard.down("w");
    try {
        await frame.waitForFunction(
            (before) => {
                const current = window.__editorDebug.session.engineOrNull.editorCamera.position.toArray();
                return Math.hypot(...before.map((value, i) => value - current[i])) > 0.1;
            },
            before,
            { timeout: 5000 },
        );
    } finally {
        await page.keyboard.up("w");
    }
    const after = await frame.evaluate(() => window.__editorDebug.session.engineOrNull.editorCamera.position.toArray());
    check(Math.hypot(...before.map((value, i) => value - after[i])) > 0.1, "嵌入真实宿主后 WASD 仍产生实际位移");
    await frame.getByRole("button", { name: "资产", exact: true }).click();
    await frame.locator('.asset-card[title="楼房"]').click();
    await saved(frame);
    check((await page.getByTestId("object-count").innerText()) === "对象数 4", "迁入的参数模型真正回写画布场景");
    await frame.getByRole("button", { name: "输出", exact: true }).click();
    await frame.getByRole("menuitem", { name: "截图", exact: true }).click();
    await page.waitForFunction(() => document.body.innerText.includes("本地 onApply 次数\n1"));
    check((await page.locator("body").innerText()).includes("本地 onApply 次数\n1"), "真实渲染截图通过宿主媒体通道交给画布回调");
    await frame.getByRole("button", { name: "返回画布", exact: true }).click();
    await page.locator("iframe").waitFor({ state: "detached" });
    await page.getByTestId("force-save-failure").click();
    await page.getByTestId("toggle-workbench").click();
    frame = await editor();
    await page.getByRole("alert").filter({ hasText: "repro forced flush failure" }).waitFor();
    check((await frame.locator(".save-status").innerText()) === "repro forced flush failure", "失败回执不会显示已保存");
    const x = frame.getByRole("spinbutton", { name: "X", exact: true }).first();
    await x.fill("4");
    await x.press("Enter");
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "下载工程草稿", exact: true }).click();
    const draft = JSON.parse(readFileSync(await (await downloaded).path(), "utf8"));
    check(draft.scenes[0].state.entities.find((item) => item.id === "repro-box-1").position[0] === 4, "保存失败时下载 iframe 的最新草稿，而非上次保存的旧副本");
    await page.waitForTimeout(300);
    await frame.getByRole("button", { name: "返回画布", exact: true }).click();
    await page.waitForTimeout(150);
    check((await page.locator("iframe").count()) === 1, "保存失败时关闭请求保留编辑器与草稿");
    // 这是复现台故障注入的解除，不是产品中绕过遮挡操作的替代验收。
    await page.getByTestId("force-save-failure").evaluate((button) => button.click());
    await page.getByRole("button", { name: "重试保存", exact: true }).click();
    await saved(frame);
    check((await page.getByRole("alert").count()) === 0, "解除故障并重试后恢复真实保存状态");
    await frame.getByRole("button", { name: "返回画布", exact: true }).click();
    await page.locator("iframe").waitFor({ state: "detached" });
    await page.getByTestId("toggle-workbench").click();
    frame = await editor();
    await saved(frame);
    check((await frame.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").position))[0] === 4, "失败期间的编辑在恢复后仍完整保留");
    await page.screenshot({ path: resolve(artifactDir, "host-desktop.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "宿主窄屏不产生页面横向溢出");
    check(await frame.getByRole("button", { name: "返回画布", exact: true }).isVisible(), "窄屏仍可返回画布");
    check(errors.length === 0, `宿主和 iframe 无浏览器异常：${errors.join("；")}`);
    writeFileSync(resolve(artifactDir, "host-result.json"), JSON.stringify({ origin, assertions: results.length, results, scope: "本地复现台回调，不包括真实账号远端持久化" }, null, 2));
    console.log(`V3 宿主验收通过：${results.length} 项`);
} catch (error) {
    if (page && !page.isClosed()) {
        await page.screenshot({ path: resolve(artifactDir, "host-failure.png") });
        writeFileSync(resolve(artifactDir, "host-failure.txt"), await page.locator("body").innerText());
    }
    throw error;
} finally {
    await browser.close();
}
