/** 正式 Agent 角色卡绑定经过真实画布加载、人工修改、保存和刷新后仍能使用。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { directorAgentContract } from "./director-agent-contract.mjs";

const artifactDir = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifactDir, { recursive: true });
const fixturePath = resolve(artifactDir, "character-contract.json");
process.env.DIRECTOR_CHARACTER_ARTIFACT = fixturePath;
directorAgentContract();
const scene = JSON.parse(readFileSync(fixturePath, "utf8"));
const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath);
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const page = await context.newPage();
const results = [],
    errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const check = (value, label) => {
    assert.ok(value, label);
    results.push(label);
    console.log(`PASS ${label}`);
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
    const canvasId = `director-character-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "导演角色卡验收", previsScenes: [scene], chatSessions: [] } },
            { type: "create_node", node: { id: "hero-card", type: "text", title: "主角", position: { x: 0, y: 0 }, width: 300, height: 200, metadata: { workflowKind: "character", characterAssetId: "hero-asset", characterVersionId: "hero-v1" } } },
            {
                type: "create_node",
                node: {
                    id: "character-shot",
                    type: "video",
                    title: "角色镜头",
                    position: { x: 400, y: 0 },
                    width: 520,
                    height: 340,
                    metadata: { workflowKind: "shot", previsSceneId: scene.id, previsShotId: scene.activeShotId, generationMode: "video", status: "idle" },
                },
            },
        ],
    });
    const open = async () => {
        await page.goto(`${origin}/canvas/${canvasId}?director=v3`);
        await page.getByTitle("打开世界引擎", { exact: true }).first().click({ timeout: 60000 });
        const frame = page.frameLocator('iframe[title="V3 导演编辑器"]');
        await frame.locator("#director-inspector").waitFor({ timeout: 60000 });
        await page
            .frames()
            .find((item) => item.url().includes("director-desk.html"))
            .evaluate(() => {
                window.__editorDebug.session.selectEntity("native-hero");
                window.__editorDebug.session.setInspectorTab("base");
            });
        return frame;
    };
    let frame = await open();
    await frame.getByText("角色卡", { exact: true }).waitFor();
    check(await frame.getByText("主角", { exact: true }).isVisible(), "正式 Agent 绑定在真实属性面板显示角色身份与引用");
    const name = frame.locator("#director-inspector input").first();
    await name.fill("人工改名后的主角");
    await name.press("Enter");
    await frame.getByText("已保存到服务端", { exact: true }).waitFor({ timeout: 60000 });
    const saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes.find((item) => item.id === scene.id);
    const projected = saved.objects.find((item) => item.id === "native-hero");
    const native = saved.directorDocument.scenes[0].state.entities.find((item) => item.id === "native-hero");
    check(projected.name === "人工改名后的主角" && projected.characterBinding.characterVersionId === "hero-v1" && native.previs.extra.characterBinding.referenceNodeId === "hero-card", "人工编辑保存保留原生角色卡绑定与读取视图");
    frame = await open();
    await frame.getByText("角色卡", { exact: true }).waitFor();
    check(await frame.getByText("主角", { exact: true }).isVisible(), "刷新并重开真实导演台后角色卡身份仍可见");
    check(errors.length === 0, `角色绑定页面无未捕获异常：${errors.join("；")}`);
    await page.screenshot({ path: resolve(artifactDir, "character-binding.png") });
    writeFileSync(resolve(artifactDir, "character-result.json"), JSON.stringify({ canvasId, passed: results.length, results }, null, 2));
    console.log(`V3 角色卡验收通过：${results.length} 项`);
} finally {
    await browser.close();
}
