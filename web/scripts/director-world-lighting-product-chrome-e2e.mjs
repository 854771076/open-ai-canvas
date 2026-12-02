/** 真实画布验收七套布景、材质、灯光与天气，并接入正式Agent存储写路径。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { PREVIS_LAYOUT_TEMPLATES, resolvePrevisCatalogProp } from "../src/lib/canvas/previs/previs-prop-catalog.ts";
import { PREVIS_WEATHER_OPTIONS, resolvePrevisWorldLighting } from "../src/lib/canvas/previs/previs-world.ts";
import { migratePrevisDocument } from "../director-desk/src/integration/previs-document.ts";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((p) => p && existsSync(p));
assert.ok(executablePath);
const artifacts = resolve("../.local/cache/verify/director-v3/world-lighting-product");
mkdirSync(artifacts, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const page = await context.newPage();
page.setDefaultTimeout(30000);
const results = [],
    errors = [],
    layouts = [],
    materials = [],
    weather = [];
page.on("pageerror", (e) => errors.push(e.message));
const check = (ok, label) => {
    assert.ok(ok, label);
    results.push(label);
    console.log(`PASS ${label}`);
};
const api = async (method, path, data) => {
    const r = await page.request.fetch(`${origin}/api${path}`, { method, data }),
        body = await r.json();
    assert.ok(r.ok() && body.code === 0, body.msg);
    return body.data;
};
let frame, canvasId;
const choose = async (name, label) => {
    const control = frame.getByRole("combobox", { name, exact: true });
    if (name === "资产分组") await control.fill(label);
    else await control.click();
    await frame
        .locator(".ant-select-dropdown:visible .ant-select-item-option-content")
        .filter({ hasText: new RegExp(`^${label}$`) })
        .click();
    await frame.locator(".ant-select-dropdown:visible").waitFor({ state: "hidden" });
};
const environment = async () => {
    const button = frame.getByRole("button", { name: "回到场景", exact: true });
    if (await button.isEnabled()) await button.click();
    await frame.getByRole("switch", { name: "开启世界环境", exact: true }).waitFor();
};
const assets = async () => {
    if (!(await frame.getByRole("combobox", { name: "资产分组", exact: true }).count())) await frame.getByRole("button", { name: "资产", exact: true }).click();
};
const number = async (name, value) => {
    const input = frame.getByRole("spinbutton", { name, exact: true });
    await input.fill(String(value));
    await input.press("Enter");
};
const saved = async () =>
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
    frame = page.frames().find((f) => f.url().includes("director-desk.html"));
    await frame.waitForFunction(() => window.__editorDebug?.store.getState().engineReady, undefined, { timeout: 60000 });
};
const layoutState = () =>
    frame.evaluate(() => {
        const { session, store } = window.__editorDebug,
            id = store.getState().selected,
            entity = session.project.entities.find((e) => e.id === id),
            engine = session.engineOrNull,
            root = engine.models.get(id);
        let meshes = 0,
            instances = 0,
            hash = 2166136261;
        const hashValues = (values) => {
            for (const value of values) hash = Math.imul(hash ^ Math.round(value * 1e5), 16777619) >>> 0;
        };
        root.traverse((node) => {
            if (node.isMesh) {
                meshes++;
                hashValues(node.geometry.attributes.position.array);
                if (node.isInstancedMesh) {
                    instances += node.count;
                    hashValues(node.instanceMatrix.array);
                }
            }
        });
        const bounds = engine.worldBounds(id);
        engine.render(true);
        return {
            id,
            layout: entity.worldAsset.layout,
            meshes,
            instances,
            hash,
            bounds: { min: bounds.min.toArray(), max: bounds.max.toArray() },
            displayed: session.entityBounds(id).size,
            elevation: engine.editorCamera.position.clone().sub(engine.orbit.target).normalize().y,
            memory: { ...engine.editorRenderer.info.memory },
            calls: engine.editorRenderer.info.render.calls,
        };
    });
try {
    if (process.env.DIRECTOR_WORLD_LIGHTING_QUALITY === "1") {
        canvasId = JSON.parse(readFileSync(resolve(artifacts, "result.json"), "utf8")).canvasId;
        assert.match(canvasId, /^director-world-lighting-[a-z0-9-]+$/);
        await open();
        const original = await frame.evaluate(() => window.__editorDebug.session.history.document());
        const originalPreview = await frame.evaluate(() => window.__editorDebug.session.engineOrNull.previewQuality);
        const target = await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            const wall = session.project.entities.find((e) => e.worldAsset?.propId === "wall"),
                light = session.project.entities.find((e) => e.asset === "light-spot");
            return { wallId: wall.id, lightId: light.id, position: wall.position };
        });
        const quality = [];
        const luminance = () =>
            frame.evaluate(() => {
                const engine = window.__editorDebug.session.engineOrNull;
                engine.render(true);
                const canvas = document.createElement("canvas");
                canvas.width = canvas.height = 128;
                const drawing = canvas.getContext("2d");
                drawing.drawImage(engine.editorRenderer.domElement, 0, 0, 128, 128);
                const data = drawing.getImageData(0, 0, 128, 128).data;
                let sum = 0;
                for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
                return sum / (128 * 128 * 3);
            });
        try {
            await frame.evaluate((id) => {
                const { session } = window.__editorDebug;
                session.selectEntity(id);
                session.focusSelected();
            }, target.wallId);
            await environment();
            await choose("世界天气", "晴");
            await number("世界时刻", 23);
            await frame.evaluate((id) => {
                const { session } = window.__editorDebug;
                session.selectEntity(id);
                session.setInspectorTab("base");
            }, target.lightId);
            const positions = frame.locator(".field-row").filter({ has: frame.locator(".field-row__label", { hasText: /^位置 · 米$/ }) });
            for (const [axis, value] of [
                ["X", target.position[0]],
                ["Y", target.position[1] + 5],
                ["Z", target.position[2] + 5],
            ]) {
                const input = positions.getByRole("spinbutton", { name: axis, exact: true });
                await input.fill(String(value));
                await input.press("Enter");
            }
            const rotation = frame
                .locator(".field-row")
                .filter({ has: frame.locator(".field-row__label", { hasText: /^旋转 · 度$/ }) })
                .getByRole("spinbutton", { name: "X", exact: true });
            await rotation.fill("-22");
            await rotation.press("Enter");
            await frame.evaluate(() => window.__editorDebug.session.setInspectorTab("light"));
            await number("强度", 0);
            const dark = await luminance();
            await page.screenshot({ path: resolve(artifacts, "night-lamp-off.png") });
            await number("强度", 200);
            const lit = await luminance();
            await page.screenshot({ path: resolve(artifacts, "night-lamp-on.png") });
            check(lit > dark * 1.2 && lit > dark + 1, "夜间手工聚光灯实际照亮目标，真实像素亮度随开关改变");
            await environment();
            for (const [value, label] of [
                ["low", "低 · 512"],
                ["high", "高 · 4096"],
                ["medium", "中 · 2048"],
                ["off", "关闭阴影"],
            ]) {
                await choose("阴影质量", label);
                const item = await frame.evaluate(
                    ({ id, value }) => {
                        const engine = window.__editorDebug.session.engineOrNull;
                        engine.render(true);
                        const sun = engine.worldEnvironment.root.children.find((n) => n.isDirectionalLight),
                            light = engine.models.get(id).getObjectByName("director-light");
                        return {
                            value,
                            sun: { cast: sun.castShadow, size: sun.shadow.mapSize.x, map: !!sun.shadow.map },
                            lamp: { cast: light.castShadow, size: light.shadow.mapSize.x, map: !!light.shadow.map },
                            memory: { ...engine.editorRenderer.info.memory },
                        };
                    },
                    { id: target.lightId, value },
                );
                quality.push(item);
                check(
                    value === "off" ? !item.sun.cast && !item.lamp.cast && !item.sun.map && !item.lamp.map : item.sun.cast && item.lamp.cast && item.sun.size === { low: 512, medium: 2048, high: 4096 }[value] && item.lamp.size === item.sun.size,
                    `${label}同时作用于世界太阳和手工灯，关闭时释放阴影贴图`,
                );
            }
            let draftReport;
            if (process.env.DIRECTOR_WORLD_LIGHTING_DRAFT === "1") {
                await choose("阴影质量", "中 · 2048");
                const documentBefore = await frame.evaluate(() => JSON.stringify(window.__editorDebug.session.history.document()));
                await frame.getByRole("button", { name: "视图选项", exact: true }).click();
                const toggle = frame.getByRole("switch", { name: "草稿预览", exact: true });
                if ((await toggle.getAttribute("aria-checked")) !== "true") await toggle.click();
                await page.screenshot({ path: resolve(artifacts, "draft-preview.png") });
                await frame.getByRole("button", { name: "视图选项", exact: true }).click();
                const read = () =>
                    frame.evaluate((id) => {
                        const { session } = window.__editorDebug,
                            e = session.engineOrNull,
                            sun = e.worldEnvironment.root.children.find((n) => n.isDirectionalLight),
                            lamp = e.models.get(id).getObjectByName("director-light");
                        e.render(true);
                        return {
                            quality: session.project.lighting.quality,
                            preview: e.previewQuality,
                            enabled: e.editorRenderer.shadowMap.enabled,
                            sun: { cast: sun.castShadow, map: !!sun.shadow.map, size: sun.shadow.mapSize.x },
                            lamp: { cast: lamp.castShadow, map: !!lamp.shadow.map, size: lamp.shadow.mapSize.x },
                            memory: { ...e.editorRenderer.info.memory },
                            document: JSON.stringify(session.history.document()),
                        };
                    }, target.lightId);
                const draft = await read();
                check(draft.preview === "draft" && !draft.enabled && !draft.sun.cast && !draft.lamp.cast && !draft.sun.map && !draft.lamp.map && draft.document === documentBefore, "草稿开关关闭两种预览灯光阴影并释放贴图，工程质量和文档保持不变");
                await frame.evaluate(async () => {
                    const e = window.__editorDebug.session.engineOrNull;
                    await e.prepareOutput(0);
                });
                const prepared = await frame.evaluate((id) => {
                    const e = window.__editorDebug.session.engineOrNull;
                    return e.editorRenderer.shadowMap.enabled && e.worldEnvironment.root.children.find((n) => n.isDirectionalLight).castShadow && e.models.get(id).getObjectByName("director-light").castShadow;
                }, target.lightId);
                check(prepared, "草稿模式的输出准备仍启用工程阴影质量");
                const output = await frame.evaluate((id) => {
                    const e = window.__editorDebug.session.engineOrNull,
                        canvas = e.renderOutput(0, 512, 512, "program"),
                        sun = e.worldEnvironment.root.children.find((n) => n.isDirectionalLight),
                        lamp = e.models.get(id).getObjectByName("director-light");
                    return { png: canvas.toDataURL("image/png"), sun: { cast: sun.castShadow, size: sun.shadow.mapSize.x }, lamp: { cast: lamp.castShadow, size: lamp.shadow.mapSize.x }, enabled: e.shotRenderer.shadowMap.enabled };
                }, target.lightId);
                writeFileSync(resolve(artifacts, "draft-mode-output.png"), Buffer.from(output.png.split(",")[1], "base64"));
                delete output.png;
                check(output.enabled && output.sun.cast && output.lamp.cast && output.sun.size === 2048 && output.lamp.size === 2048, "草稿中实际输出恢复世界太阳与人工灯的2048阴影，保留工程设置");
                await frame.evaluate(() => window.__editorDebug.session.engineOrNull.restorePreview(0));
                const restored = await read();
                check(!restored.enabled && !restored.sun.cast && !restored.lamp.cast && !restored.sun.map && !restored.lamp.map && restored.document === documentBefore, "输出结束恢复草稿预览并再次释放阴影贴图");
                await frame.evaluate(() => window.__editorDebug.session.setPreviewQuality("full"));
                const full = await read();
                check(full.enabled && full.sun.cast && full.lamp.cast && full.quality === "medium" && full.document === documentBefore, "关闭草稿恢复完整预览，工程光影和编辑文档保持不变");
                draftReport = { draft, output, restored, full };
                for (const value of [draft, restored, full]) delete value.document;
            }
            writeFileSync(resolve(artifacts, "quality-result.json"), JSON.stringify({ canvasId, results, dark, lit, quality, draftReport }, null, 2));
        } finally {
            await frame.evaluate((value) => window.__editorDebug.session.setPreviewQuality(value), originalPreview);
            await frame.evaluate((document) => window.__editorDebug.session.replaceSceneDocument(document, "恢复光影验收前工程"), original);
            const retry = page.getByRole("button", { name: "重试保存", exact: true });
            if (await retry.count()) await retry.click();
            await saved();
        }
        console.log(`光影质量与夜间手工灯验收通过：${results.length}项`);
    } else {
        const scene = createPrevisReproScene();
        scene.lights = [];
        assert.ok(scene.objects.every((e) => e.kind !== "actor"));
        scene.shots.push({ ...scene.shots[0], id: "independent-world-shot" });
        canvasId = `director-world-lighting-${randomUUID()}`;
        await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
            mutationId: randomUUID(),
            operations: [
                { type: "create_canvas", id: canvasId, patch: { title: "布景与光影专项验收", previsScenes: [scene], chatSessions: [] } },
                {
                    type: "create_node",
                    node: {
                        id: "world-shot",
                        type: "video",
                        title: "布景光影",
                        position: { x: 0, y: 0 },
                        width: 520,
                        height: 340,
                        metadata: { workflowKind: "shot", previsSceneId: scene.id, previsShotId: scene.activeShotId, generationMode: "video", status: "idle" },
                    },
                },
            ],
        });
        await open();
        await environment();
        const worldToggle = frame.getByRole("switch", { name: "开启世界环境", exact: true });
        if ((await worldToggle.getAttribute("aria-checked")) !== "true") await worldToggle.click();
        await choose("阴影质量", "低 · 512");
        for (const template of PREVIS_LAYOUT_TEMPLATES) {
            const layoutsTab = frame.getByRole("button", { name: "布景", exact: true });
            if ((await layoutsTab.getAttribute("aria-expanded")) !== "true") await layoutsTab.click();
            await frame.getByRole("button", { name: `添加${template.name}布景`, exact: true }).click();
            await frame.getByRole("spinbutton", { name: "布景种子", exact: true }).waitFor();
            const initial = await layoutState();
            check(initial.layout.template === template.id && initial.meshes > 0 && initial.bounds.min.every(Number.isFinite) && initial.bounds.max[0] > initial.bounds.min[0], `${template.name}由真实UI创建，实际几何和尺寸有效`);
            await number("布景种子", 2);
            await number("布景种子", 1);
            const restored = await layoutState();
            check(restored.hash === initial.hash && restored.instances === initial.instances, `${template.name}换种子后恢复原结果`);
            check(initial.displayed.every((value, index) => Math.abs(value - (initial.bounds.max[index] - initial.bounds.min[index])) < 1e-6) && initial.elevation >= 0.55, `${template.name}面板尺寸覆盖整片实例，默认俯视可看清内部`);
            let undoSteps = 3;
            if (template.id === "forest") {
                await number("布景密度", 0.8);
                const dense = await layoutState();
                check(dense.instances > initial.instances, "森林密度提高会增加实际实例数量");
                await number("布景密度", 0.5);
                await number("布景尺寸", template.defaultSize + 20);
                const larger = await layoutState();
                check(larger.bounds.max[0] - larger.bounds.min[0] > initial.bounds.max[0] - initial.bounds.min[0], "森林尺寸修改扩大实际布景范围");
                await number("布景尺寸", template.defaultSize);
                undoSteps += 4;
            }
            if (template.id === "village") {
                await frame.getByRole("switch", { name: "生成路人", exact: true }).click();
                const empty = await layoutState();
                check(empty.instances < initial.instances, "关闭路人后移除实际群体实例");
                await frame.getByRole("switch", { name: "生成路人", exact: true }).click();
                undoSteps += 2;
            }
            const final = await layoutState();
            check(final.memory.geometries === initial.memory.geometries && final.memory.textures === initial.memory.textures, `${template.name}重复重生成后几何与纹理计数回到基线`);
            layouts.push({ template: template.id, initial, restored });
            await saved();
            await page.screenshot({ path: resolve(artifacts, `layout-${template.id}-overview.png`) });
            // 用原生撤销回到添加前，逐套检查且避免七套布景重叠遮挡。
            for (let i = 0; i < undoSteps; i++) await frame.evaluate(() => window.__editorDebug.session.undo());
            await saved();
        }
        await assets();
        await frame.getByRole("region", { name: "组件", exact: true }).locator('.asset-card[title="墙体"]').click();
        const wallId = await frame.evaluate(() => window.__editorDebug.store.getState().selected);
        await frame.evaluate(() => window.__editorDebug.session.focusSelected());
        for (const option of resolvePrevisCatalogProp("wall").params.find((p) => p.key === "material").options) {
            await choose("材质", option.label);
            const material = await frame.evaluate(() => {
                const { session, store } = window.__editorDebug,
                    e = session.project.entities.find((e) => e.id === store.getState().selected),
                    values = [];
                session.engineOrNull.models.get(e.id).traverse((n) => {
                    if (n.isMesh) for (const m of Array.isArray(n.material) ? n.material : [n.material]) values.push({ color: m.color.getHexString(), roughness: m.roughness, metalness: m.metalness });
                });
                return { recipe: e.worldAsset.params.material ?? "plaster", values };
            });
            check(material.recipe === option.value && material.values.length > 0 && material.values.every((v) => Number.isFinite(v.roughness)), `墙体${option.label}材质进入实际PBR网格`);
            materials.push(material);
            await page.screenshot({ path: resolve(artifacts, `material-${option.value}.png`) });
        }
        check(new Set(materials.map((m) => JSON.stringify(m.values))).size === materials.length, "五种墙体材质有实际渲染参数差异");
        await number("长度", 12);
        await choose("材质", "木");
        await assets();
        await choose("资产分组", "灯光");
        await frame.getByRole("region", { name: "灯光", exact: true }).locator('.asset-card[title="聚光灯"]').click();
        const lightId = await frame.evaluate(() => window.__editorDebug.store.getState().selected);
        await frame.evaluate(() => window.__editorDebug.session.setInspectorTab("light"));
        await number("强度", 12);
        await number("角度", 35);
        await number("半影", 0.4);
        check(
            await frame.evaluate((id) => {
                const e = window.__editorDebug.session.engineOrNull.models.get(id).getObjectByName("director-light");
                return e.isSpotLight && e.intensity === 12 && Math.abs(e.angle - (35 * Math.PI) / 180) < 1e-8 && e.penumbra === 0.4;
            }, lightId),
            "人工聚光灯强度、角度和半影进入实际灯光",
        );
        await environment();
        await number("曝光", 1.5);
        check(
            await frame.evaluate(() => {
                const e = window.__editorDebug.session.engineOrNull;
                return e.editorRenderer.toneMappingExposure === 1.5 && e.shotRenderer.toneMappingExposure === 1.5;
            }),
            "曝光同步主视口与机位监看",
        );
        for (const [hour, label] of [
            [12, "day"],
            [18, "sunset"],
            [23, "night"],
        ]) {
            await number("世界时刻", hour);
            await page.screenshot({ path: resolve(artifacts, `lighting-${label}.png`) });
            check(await frame.evaluate((hour) => window.__editorDebug.session.project.world.timeOfDay === hour, hour), `${hour}点光照由实际世界时刻控件驱动`);
        }
        await number("世界时刻", 12);
        for (const option of PREVIS_WEATHER_OPTIONS) {
            await choose("世界天气", option.label);
            const state = await frame.evaluate(() => {
                const { session } = window.__editorDebug;
                const sun = session.engineOrNull.worldEnvironment.root.children.find((n) => n.isDirectionalLight);
                session.engineOrNull.render(true);
                return { world: session.project.world, intensity: sun.intensity };
            });
            weather.push(state);
            check(state.world.weather === option.value && Math.abs(state.intensity - resolvePrevisWorldLighting(state.world).sunIntensity) < 1e-8, `${option.label}天气改变真实太阳光照`);
        }
        await saved();
        const current = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes[0];
        const contract = resolve(artifacts, `handoff-${randomUUID()}.json`);
        writeFileSync(contract, JSON.stringify({ scene: current, wallId, lightId }));
        const go = spawnSync("go", ["test", "./internal/app", "-run", "^TestCloudAgentDirectorWorldLightingRoundTrip$", "-count=1"], {
            cwd: resolve(import.meta.dirname, "../../backend"),
            env: { ...process.env, GOFLAGS: "-ldflags=-s", DIRECTOR_WORLD_LIGHTING_CONTRACT_PATH: contract },
            encoding: "utf8",
            timeout: 180000,
        });
        assert.equal(go.status, 0, `${go.stdout}\n${go.stderr}`);
        const received = JSON.parse(readFileSync(contract + ".agent.json", "utf8"));
        check(await frame.evaluate((document) => window.__editorDebug.session.replaceSceneDocument(document, "Agent接手布景与光影"), migratePrevisDocument(received)), "正式Agent存储写路径接手人工材质、灯光与天气，保护另一戏段和过期快照");
        await saved();
        await open();
        check(
            await frame.evaluate(
                ({ wallId, lightId }) => {
                    const { session } = window.__editorDebug,
                        wall = session.project.entities.find((e) => e.id === wallId),
                        light = session.engineOrNull.models.get(lightId).getObjectByName("director-light");
                    return (
                        wall.worldAsset.params.material === "wood" &&
                        wall.worldAsset.params.length === 12 &&
                        wall.worldAsset.params.height === 6 &&
                        light.intensity === 20 &&
                        session.project.world.weather === "storm" &&
                        session.project.world.timeOfDay === 16
                    );
                },
                { wallId, lightId },
            ),
            "刷新后保留人工墙长与木材质、Agent墙高与灯光天气",
        );
        check(errors.length === 0, `布景光影流程无未捕获异常：${errors.join("；")}`);
        await page.screenshot({ path: resolve(artifacts, "result.png") });
        writeFileSync(resolve(artifacts, "result.json"), JSON.stringify({ canvasId, results, layouts, materials, weather, renderer: "Chrome headless / SwiftShader" }, null, 2));
        console.log(`布景光影真实画布验收通过：${results.length}项`);
    }
} catch (error) {
    // 浏览器崩溃时截图也会失败，不能用二次截图错误覆盖最初的失败原因。
    console.error("布景光影原始失败：", error);
    await page.screenshot({ path: resolve(artifacts, "failure.png") }).catch(() => undefined);
    throw error;
} finally {
    await browser.close();
}
