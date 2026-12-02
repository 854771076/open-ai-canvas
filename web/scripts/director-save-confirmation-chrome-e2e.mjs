/** 延迟真实服务端回执，验证等待确认与重复写入边界，不伪造保存成功。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";

const origin = process.env.DIRECTOR_SAVE_ORIGIN || "http://127.0.0.1:3118";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((path) => path && existsSync(path));
assert.ok(executablePath);
const artifacts = resolve("../.local/cache/verify/director-v3/save-confirmation");
mkdirSync(artifacts, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const page = await context.newPage();
page.setDefaultTimeout(35000);
const errors = [],
    mutations = [];
page.on("pageerror", (error) => errors.push(error.message));
const canvasId = `director-save-confirmation-${randomUUID()}`;
const api = async (method, path, data) => {
    const response = await page.request.fetch(`${origin}/api${path}`, { method, data });
    const body = await response.json();
    assert.ok(response.ok() && body.code === 0, body.msg);
    return body.data;
};
const open = async () => {
    await page.goto(`${origin}/canvas/${canvasId}`);
    await page.getByTitle("打开世界引擎", { exact: true }).click();
    await page.frameLocator('iframe[title="V3 导演编辑器"]').locator("#director-inspector").waitFor();
    return page.frames().find((frame) => frame.url().includes("director-desk.html"));
};
try {
    const scene = createPrevisReproScene();
    scene.world = { timeOfDay: 12, weather: "clear", ground: "grass", groundSize: 1000, horizon: true };
    const native = projectPrevisScene(migratePrevisDocument(scene));
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "导演台延迟确认验收", previsScenes: [native], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "world-shot",
                    type: "video",
                    title: "光影保存",
                    position: { x: 0, y: 0 },
                    width: 520,
                    height: 340,
                    metadata: { workflowKind: "shot", previsSceneId: scene.id, previsShotId: scene.activeShotId, generationMode: "video", status: "idle" },
                },
            },
        ],
    });
    let frame = await open();
    await frame.getByText("已保存到服务端", { exact: true }).waitFor();
    let delayed = false;
    await page.route(`**/api/canvas-projects/${canvasId}/operations`, async (route) => {
        const body = route.request().postDataJSON();
        mutations.push(body.mutationId);
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        assert.equal((await response.json()).code, 0);
        if (!delayed) {
            delayed = true;
            // 写入发生在真实后端，仅将其HTTP回执延迟至调用方15秒等待期限之后。
            await new Promise((resolve) => setTimeout(resolve, 20000));
        }
        await route.fulfill({ response });
    });
    await frame.getByRole("button", { name: "回到场景", exact: true }).click();
    const time = frame.getByRole("spinbutton", { name: "世界时刻", exact: true });
    await time.fill("18");
    await time.press("Enter");
    await page.getByRole("status").filter({ hasText: "云端仍在处理" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "重试保存", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "放弃草稿并载入画布", exact: true }).count(), 0);
    await page.screenshot({ path: resolve(artifacts, "01-waiting.png") });
    await frame.getByText("已保存到服务端", { exact: true }).waitFor();
    assert.equal(mutations.length, 1, "等待原事务不应再次写入场景");
    const saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes[0];
    assert.equal(saved.directorDocument.scenes[0].state.world.timeOfDay, 18);
    await page.screenshot({ path: resolve(artifacts, "02-confirmed.png") });
    await page.unroute(`**/api/canvas-projects/${canvasId}/operations`);
    frame = await open();
    await frame.getByText("已保存到服务端", { exact: true }).waitFor();
    await frame.getByRole("button", { name: "回到场景", exact: true }).click();
    assert.equal(Number(await frame.getByRole("spinbutton", { name: "世界时刻", exact: true }).inputValue()), 18);
    assert.deepEqual(errors, []);
    writeFileSync(
        resolve(artifacts, "result.json"),
        JSON.stringify({ canvasId, delayMs: 20000, writes: mutations.length, errors, checks: ["超时显示等待确认", "等待期间不提供重复写入或放弃入口", "原回执完成后自动确认服务端保存", "只产生一笔真实场景写入", "刷新重开光影时刻保持18点"] }, null, 2),
    );
    console.log("导演台真实延迟回执验收通过：5项");
} catch (error) {
    await page.screenshot({ path: resolve(artifacts, "failure.png") });
    throw error;
} finally {
    await browser.close();
}
