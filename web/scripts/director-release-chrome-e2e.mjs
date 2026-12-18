/** 发布产物独立启动验收，捕获共享分块误执行主应用入口的问题。 */
import assert from "node:assert/strict";
import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const origin = process.env.DIRECTOR_RELEASE_ORIGIN || "http://127.0.0.1:3118";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((path) => path && existsSync(path));
assert.ok(executablePath);
const artifacts = resolve("../.local/cache/verify/director-v3/release-startup");
mkdirSync(artifacts, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.setDefaultTimeout(15000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
try {
    await page.goto(`${origin}/director-desk.html`);
    await page.locator("#director-inspector").waitFor();
    const entry = await page.locator('script[type="module"]').getAttribute("src");
    assert.match(entry, /^\/assets\/.+\.js$/);
    assert.equal(await page.evaluate(() => "__editorDebug" in window), false);
    const timeline = page.getByRole("button", { name: "动画时间轴", exact: true });
    if ((await timeline.getAttribute("aria-pressed")) !== "true") await timeline.click();
    const loop = page.getByRole("switch", { name: "循环", exact: true });
    if ((await loop.getAttribute("aria-checked")) !== "true") await loop.click();
    await page.getByRole("button", { name: "播放", exact: true }).click();
    // 等待真实动画帧，跨过主应用异步加载可能覆盖编辑器的窗口。
    const frames = await page.evaluate(async () => {
        const codes = new Set();
        for (let index = 0; index < 90; index++) {
            await new Promise(requestAnimationFrame);
            codes.add(document.querySelector(".timecode")?.textContent);
        }
        return codes.size;
    });
    assert.ok(frames > 2, "发布页播放头应持续推进");
    await page.getByRole("button", { name: "暂停", exact: true }).click();
    await page.locator("#director-inspector").waitFor();
    assert.deepEqual(errors, []);
    await page.screenshot({ path: resolve(artifacts, "standalone.png") });
    writeFileSync(resolve(artifacts, "result.json"), JSON.stringify({ entry, distinctTimecodes: frames, errors, checks: ["真实哈希发布入口", "不含开发调试句柄", "独立导演页不被主路由覆盖", "循环播放与暂停持续可用"] }, null, 2));
    console.log("发布导演页独立启动与播放验收通过：4项");
} catch (error) {
    await page.screenshot({ path: resolve(artifacts, "failure.png") });
    throw error;
} finally {
    await browser.close();
}
