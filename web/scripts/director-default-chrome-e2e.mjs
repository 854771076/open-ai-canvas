/** 默认入口必须使用原生导演台；失败回退只针对尚未迁移且未编辑的旧工程。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { createPrevisSceneFromTemplate } from "../src/lib/canvas/previs/previs-templates.ts";
import { PREVIS_DEFAULT_WORLD } from "../src/lib/canvas/previs/previs-world.ts";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const artifacts = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifacts, { recursive: true });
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
    const response = await page.request.fetch(`${origin}/api${path}`, { method, data });
    const body = await response.json();
    assert.ok(response.ok() && body.code === 0, `${path}: ${body.msg}`);
    return body.data;
};
const create = async (scene) => {
    const id = `director-default-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${id}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id, patch: { title: "默认导演台验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "default-shot",
                    type: "video",
                    title: "默认导演台镜头",
                    position: { x: 0, y: 0 },
                    width: 520,
                    height: 340,
                    metadata: { workflowKind: "shot", previsSceneId: scene.id, previsShotId: scene.activeShotId, generationMode: "video", status: "idle" },
                },
            },
        ],
    });
    return id;
};
const open = async (canvasId, query = "") => {
    await page.goto(`${origin}/canvas/${canvasId}${query}`);
    await page.getByTitle("打开世界引擎", { exact: true }).click({ timeout: 60000 });
    await page.frameLocator('iframe[title="V3 导演编辑器"]').locator("#director-inspector").waitFor({ timeout: 60000 });
    return page.frames().find((item) => item.url().includes("director-desk.html"));
};
try {
    const scene = { ...createPrevisSceneFromTemplate("empty", "新建空场景"), world: { ...PREVIS_DEFAULT_WORLD } };
    scene.shots[0].cameraMove = "orbit_left";
    const canvasId = await create(scene);
    let frame = await open(canvasId);
    await frame.waitForFunction((id) => window.__editorDebug?.session.project.entities.some((item) => item.id === id), scene.cameras[0].id);
    check(await frame.getByRole("button", { name: "空间标记与参考轨迹", exact: true }).isVisible(), "普通画布地址默认打开完整 V3 导演台，无需试用参数");
    await frame.getByText("已保存到服务端", { exact: true }).waitFor({ timeout: 60000 });
    const saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes[0];
    check(Boolean(saved.directorDocument), "首次打开后原生工程真实保存到服务端");
    check(saved.shots[0].cameraMove === "orbit_left" && saved.directorDocument.scenes[0].previsShot.cameraMove === "orbit_left", "旧左环绕设计标签不阻止默认迁移，服务端同时保留标签和原生来源");
    check(
        await frame.evaluate(() => {
            const camera = window.__editorDebug.session.project.entities.find((item) => item.kind === "camera");
            return camera.path === null && !camera.camera.worldMoves?.length;
        }),
        "仅有设计标签不凭空新增路径或重复运镜",
    );
    frame = await open(canvasId, "?director=legacy");
    await frame.waitForFunction((id) => window.__editorDebug?.session.project.entities.some((item) => item.id === id), scene.cameras[0].id);
    check((await page.getByRole("button", { name: "使用原世界引擎继续编辑", exact: true }).count()) === 0 && (await page.getByRole("navigation", { name: "世界引擎工具", exact: true }).count()) === 0, "已迁入原生工程不能通过旧入口参数退回并丢失原生轨道");

    const legacy = createPrevisReproScene();
    legacy.objects[0].keyframes = [0, 1].map((time) => ({ id: `unmigrated-lift-${time}`, time, lift: time, transform: structuredClone(legacy.objects[0].transform) }));
    const legacyId = await create(legacy);
    await open(legacyId);
    await page.getByRole("button", { name: "使用原世界引擎继续编辑", exact: true }).waitFor({ timeout: 60000 });
    const before = (await api("GET", `/canvas-projects/${legacyId}`)).project.previsScenes[0];
    check(!before.directorDocument && JSON.stringify(before.objects[0].keyframes) === JSON.stringify(legacy.objects[0].keyframes), "不支持的旧运动显示具体错误，尚未转换或改写源工程");
    await page.getByRole("button", { name: "使用原世界引擎继续编辑", exact: true }).click();
    await page.getByRole("navigation", { name: "世界引擎工具", exact: true }).waitFor({ timeout: 60000 });
    check((await page.locator('iframe[title="V3 导演编辑器"]').count()) === 0, "主动选择回退后卸载原生会话并打开真实旧编辑器");
    await page.getByRole("button", { name: "关闭世界引擎", exact: true }).click();
    await page.getByTitle("打开世界引擎", { exact: true }).click();
    await page.getByRole("button", { name: "使用原世界引擎继续编辑", exact: true }).waitFor({ timeout: 60000 });
    check((await page.getByRole("navigation", { name: "世界引擎工具", exact: true }).count()) === 0, "关闭后重新进入恢复默认 V3 检查，临时回退不泄漏到下一会话");
    await page.getByRole("button", { name: "使用原世界引擎继续编辑", exact: true }).click();
    await page.getByRole("navigation", { name: "世界引擎工具", exact: true }).waitFor({ timeout: 60000 });
    const otherId = await create(createPrevisReproScene());
    frame = await open(otherId);
    await frame.waitForFunction(() => window.__editorDebug?.session.project.entities.some((item) => item.id === "repro-box-1"));
    check((await frame.getByRole("button", { name: "空间标记与参考轨迹", exact: true }).count()) === 1, "跨画布进入同名场景及节点时不沿用另一画布的回退选择");
    check(errors.length === 0, `默认入口与回退流程无未捕获异常：${errors.join("；")}`);
    writeFileSync(resolve(artifacts, "default-result.json"), JSON.stringify({ canvasId, legacyId, passed: results.length, results }, null, 2));
    console.log(`V3 默认入口验收通过：${results.length} 项`);
} finally {
    await browser.close();
}
