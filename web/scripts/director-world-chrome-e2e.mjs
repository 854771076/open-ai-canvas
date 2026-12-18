/** 真实 V3 入口验收 Agent 工程、天气、材质及布景资源；软件渲染耗时不代表实体显卡性能。 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { directorAgentContract } from "./director-agent-contract.mjs";

const url = process.env.DIRECTOR_URL || "http://127.0.0.1:3108/director-desk.html";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(url).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath, "需要 Chrome");
const native = directorAgentContract();
const artifacts = resolve(import.meta.dirname, "../../.local/cache/verify/director-v3");
mkdirSync(artifacts, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const results = [];
const check = (condition, name) => {
    assert.ok(condition, name);
    results.push(name);
    console.log(`PASS ${name}`);
};
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
try {
    await page.goto(url);
    await page.waitForFunction(() => window.__editorDebug?.store.getState().engineReady);
    check(await page.evaluate((document) => window.__editorDebug.session.importSceneDocument(document, "载入服务端 Agent 修改结果"), native), "服务端 Agent 工程通过真实编辑器载入");
    const loaded = await page.evaluate(() => {
        const { session } = window.__editorDebug;
        const box = session.project.entities.find((item) => item.id === "repro-box-1");
        const light = session.engineOrNull.models.get("repro-light-1").getObjectByName("director-light");
        return {
            position: box.position,
            color: box.color,
            light: { type: light.type, intensity: light.intensity, angle: light.angle, shadow: light.castShadow },
            weather: session.project.world.weather,
            focal: session.project.entities.find((item) => item.camera).camera.focal,
        };
    });
    check(loaded.position[0] === 3 && loaded.color === "#123456" && loaded.focal === 85, "Agent 摆位、颜色与焦距进入真实工程");
    check(loaded.light.type === "SpotLight" && loaded.light.intensity === 12 && Math.abs(loaded.light.angle - 0.5) < 1e-8 && !loaded.light.shadow, "Agent 聚光灯类型、半角、强度和阴影进入真实 Three 灯光");
    check(loaded.weather === "snow", "Agent 天气进入真实世界环境");
    check(
        await page.evaluate(() => {
            const { session } = window.__editorDebug;
            const other = session.history.document().scenes.find((item) => item.id === "second-shot");
            return !session.engineOrNull.models.has("repro-cylinder-1") && !session.project.entities.some((item) => item.id === "repro-cylinder-1") && other.state.entities.some((item) => item.id === "repro-cylinder-1");
        }),
        "Agent 删除活动戏段对象后实际模型消失，其他戏段保留同名实体",
    );
    const created = await page.evaluate(() => {
        const { session } = window.__editorDebug;
        const engine = session.engineOrNull;
        const ids = ["agent-actor-new", "agent-prop-new", "agent-primitive-new", "agent-layout-new", "agent-sculpt-new", "agent-mesh-new", "agent-camera-new", "agent-light-new"];
        return ids.map((id) => {
            let meshes = 0;
            engine.models.get(id)?.traverse((item) => {
                if (item.isMesh) meshes++;
            });
            return { id, loaded: engine.models.has(id), meshes, asset: session.project.entities.find((item) => item.id === id)?.asset };
        });
    });
    check(created.every((item) => item.loaded) && created.slice(0, 6).every((item) => item.meshes > 0) && created[0].asset === "woman", "Agent 新增角色、道具、基础形状、布景、造型、网格、机位与灯光实际生成模型");
    const motion = await page.evaluate(() => {
        const { session } = window.__editorDebug;
        const rig = session.engineOrNull.rigs.get("agent-actor-new");
        const pose = (time) => {
            session.seek(time);
            return Object.values(rig.joints).flatMap((joint) => [joint.rotation.x, joint.rotation.y, joint.rotation.z]);
        };
        const first = pose(0.25);
        const second = pose(0.75);
        session.selectEntity("agent-actor-new");
        return { delta: Math.max(...first.map((value, index) => Math.abs(value - second[index]))), clips: session.project.entities.find((item) => item.id === "agent-actor-new").clips };
    });
    check(motion.delta > 0.01 && motion.clips.length === 4 && motion.clips.some((item) => item.action === "kick"), "Agent 原生动作实际驱动人物关节，并显示分割、变速和旧动作映射结果");
    const pathPlayback = await page.evaluate(() => {
        const { session } = window.__editorDebug;
        return [0, 2, 4].map((time) => {
            session.seek(time);
            session.engineOrNull.render(true);
            return session.engineOrNull.models.get("agent-actor-new").position.toArray();
        });
    });
    check(pathPlayback[0][0] === 0 && pathPlayback[1][0] === 1.5 && pathPlayback[2][0] === 3 && pathPlayback[1][1] >= 2.5, "Agent 路径在真实 Three 模型播放中产生位移与悬空，结束后停在终点");
    check(
        await page.evaluate(() => {
            const { session } = window.__editorDebug;
            session.seek(2);
            session.engineOrNull.render(true);
            const prop = session.engineOrNull.models.get("agent-prop-new");
            const camera = session.project.entities.find((item) => item.id === "agent-camera-new");
            return prop.position.x === 1.5 && prop.position.y === 1 && camera.path.points.every((point) => point.position[1] === 4) && camera.path.sections[0].end === 4;
        }),
        "Agent 复制机位保留基础路径重定时与高度，清除道具路径后实际模型停在冻结位置",
    );
    const cameraMotion = await page.evaluate(() => {
        const { session } = window.__editorDebug;
        const sample = (time) => {
            session.seek(time);
            const primary = session.engineOrNull.shotCameraFor("repro-camera-1");
            const follow = session.engineOrNull.shotCameraFor("agent-camera-new");
            return { position: primary.position.toArray(), fov: primary.fov, follow: follow.position.toArray() };
        };
        return [sample(0), sample(3), sample(4), sample(0)];
    });
    check(
        Math.abs(Math.hypot(...cameraMotion[1].position.map((value, axis) => value - cameraMotion[0].position[axis])) - 2) < 1e-6 && cameraMotion[1].fov < cameraMotion[0].fov && JSON.stringify(cameraMotion[0]) === JSON.stringify(cameraMotion[3]),
        "Agent 世界推镜与变焦进入实际摄影机，随机跳播不累积误差",
    );
    check(Math.abs(cameraMotion[2].follow[0] - cameraMotion[0].follow[0] - 3) < 1e-6 && Math.abs(cameraMotion[2].follow[1] - cameraMotion[0].follow[1] - 1) < 1e-6, "世界跟拍实时读取 V3 人物路径与悬空高度");
    const beforeManualRoll = await page.evaluate(() => {
        const { session } = window.__editorDebug;
        session.seek(2);
        const quaternion = session.engineOrNull.shotCameraFor("repro-camera-1").quaternion.toArray();
        window.__editorDebug.session.seek(0);
        window.__editorDebug.session.selectEntity("repro-camera-1");
        return quaternion;
    });
    await page.getByRole("button", { name: "运镜", exact: true }).click();
    const worldMoves = page.getByRole("region", { name: "世界运镜轨道", exact: true });
    await worldMoves.getByRole("combobox", { name: "世界运镜手法", exact: true }).click();
    await worldMoves.getByRole("combobox", { name: "世界运镜手法", exact: true }).fill("旋转");
    await page.locator(".ant-select-dropdown").getByText("旋转", { exact: true }).click();
    await worldMoves.getByRole("spinbutton", { name: "世界运镜角度", exact: true }).fill("30");
    await worldMoves.getByRole("spinbutton", { name: "世界运镜用时秒数", exact: true }).fill("2");
    await worldMoves.getByRole("button", { name: "添加世界运镜", exact: true }).click();
    check(
        await page.evaluate((before) => {
            const { session } = window.__editorDebug;
            session.seek(2);
            const camera = session.project.entities.find((item) => item.id === "repro-camera-1");
            return (
                camera.camera.worldMoves.length === 3 &&
                session.engineOrNull
                    .shotCameraFor(camera.id)
                    .quaternion.toArray()
                    .some((value, index) => Math.abs(value - before[index]) > 0.1)
            );
        }, beforeManualRoll),
        "人工入口可在 Agent 运镜后追加荷兰角并实际旋转画面",
    );
    await worldMoves.getByRole("button", { name: "删除片段", exact: true }).last().click();
    check(
        await page.evaluate((before) => {
            const { session } = window.__editorDebug;
            session.seek(2);
            return (
                session.project.entities.find((item) => item.id === "repro-camera-1").camera.worldMoves.length === 2 &&
                session.engineOrNull
                    .shotCameraFor("repro-camera-1")
                    .quaternion.toArray()
                    .every((value, index) => Math.abs(value - before[index]) < 1e-6)
            );
        }, beforeManualRoll),
        "人工可删除追加的世界运镜段并恢复原始画面方向，保留 Agent 原有段",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "运镜", exact: true }).first().click();
    await worldMoves.scrollIntoViewIfNeeded();
    await worldMoves.waitFor({ state: "visible" });
    const narrowPanel = await worldMoves.boundingBox();
    check(narrowPanel && narrowPanel.x >= 0 && narrowPanel.x + narrowPanel.width <= 390 + 1, "窄屏可重新打开世界运镜并完整显示编辑控件");
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "窄屏世界运镜面板不造成页面横向溢出");
    await page.screenshot({ path: resolve(artifacts, "world-camera-mobile.png") });
    await page.setViewportSize({ width: 1440, height: 1000 });
    check(
        await page.evaluate(() => {
            const { session } = window.__editorDebug;
            session.seek(2);
            const live = session.engineOrNull.shotCameraFor("repro-camera-1");
            const before = { position: live.position.toArray(), focal: live.getFocalLength() };
            const applied = session.applyCameraPreset("fixed", "repro-camera-1");
            session.seek(2);
            const entity = session.project.entities.find((item) => item.id === "repro-camera-1");
            const valid = applied && !entity.camera.worldMoves && live.position.toArray().every((value, index) => Math.abs(value - before.position[index]) < 1e-6) && Math.abs(live.getFocalLength() - before.focal) < 1e-6;
            session.undo();
            return valid;
        }),
        "应用原生预设接续当前机位与焦距，清除已替换的世界段并支持撤销",
    );
    await page.evaluate(() => window.__editorDebug.session.selectEntity("agent-actor-new"));
    await page.getByRole("button", { name: "动画时间轴", exact: true }).click();
    await page.locator('.timeline .clip[title="分割后挥手"]').click();
    await page.evaluate(() => window.__editorDebug.session.seek(2));
    await page.getByRole("button", { name: "在播放头分割", exact: true }).click();
    check(await page.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "agent-actor-new").clips.length === 5), "人工可在时间线继续分割 Agent 动作片段");
    await page.locator(".viewport__panel--stage canvas").focus();
    await page.keyboard.press("Delete");
    await page.keyboard.press("Delete");
    await page.waitForTimeout(150);
    check(
        (await page.locator(".delete-confirm").count()) === 0 && (await page.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "agent-actor-new")?.clips.length === 4)),
        "连续 Delete 只删除所选片段，不降级为删除整个人物",
    );
    await page.locator('.timeline .track-label__name[title="新角色 · 角色"]').click();
    await page.locator(".viewport__panel--stage canvas").focus();
    await page.keyboard.press("Delete");
    await page.locator(".delete-confirm").waitFor();
    check(await page.locator(".delete-confirm").isVisible(), "重新明确选择人物后，实体删除入口仍正常可用");
    await page
        .locator(".delete-confirm")
        .getByRole("button", { name: /取\s*消/ })
        .click();
    await page.getByRole("button", { name: "资产", exact: true }).click();
    await page.getByRole("region", { name: "组件", exact: true }).locator('.asset-card[title="墙体"]').click();
    await page.getByRole("combobox", { name: "材质", exact: true }).click();
    await page.locator(".ant-select-dropdown").getByText("木", { exact: true }).click();
    const material = await page.evaluate(() => {
        const { session, store } = window.__editorDebug;
        const entity = session.project.entities.find((item) => item.id === store.getState().selected);
        const materials = [];
        session.engineOrNull.models.get(entity.id).traverse((item) => {
            if (item.isMesh) for (const material of Array.isArray(item.material) ? item.material : [item.material]) materials.push({ color: material.color.getHexString(), roughness: material.roughness });
        });
        return { recipe: entity.worldAsset.params.material, materials };
    });
    check(material.recipe === "wood" && material.materials.some((item) => item.roughness === 0.8), "材质枚举修改真实墙体 PBR 材质");
    await page.getByRole("button", { name: "回到场景", exact: true }).click();
    const exposure = page.getByRole("spinbutton", { name: "曝光", exact: true });
    await exposure.fill("1.5");
    await exposure.press("Enter");
    check(await page.evaluate(() => window.__editorDebug.session.engineOrNull.editorRenderer.toneMappingExposure === 1.5 && window.__editorDebug.session.engineOrNull.shotRenderer.toneMappingExposure === 1.5), "曝光同步主视口与机位监看");
    const report = await page.evaluate(async () => {
        const { session } = window.__editorDebug;
        const engine = session.engineOrNull;
        const read = () => ({ geometries: engine.editorRenderer.info.memory.geometries, textures: engine.editorRenderer.info.memory.textures, calls: engine.editorRenderer.info.render.calls, triangles: engine.editorRenderer.info.render.triangles });
        const weather = [];
        for (const value of ["clear", "cloudy", "overcast", "fog", "rain", "storm", "snow"]) {
            const ok = session.change(() => {
                session.project.world.weather = value;
            });
            engine.render(true);
            weather.push({ value, ok, resources: read() });
            await new Promise(requestAnimationFrame);
        }
        return { weather, memory: read() };
    });
    check(
        report.weather.every((item) => item.ok),
        "七种天气通过原生文档校验并完成渲染",
    );
    const shadowReport = [];
    for (const [quality, label] of [
        ["low", "低 · 512"],
        ["off", "关闭阴影"],
        ["medium", "中 · 2048"],
    ]) {
        await page.getByRole("combobox", { name: "阴影质量", exact: true }).click();
        await page.locator(".ant-select-dropdown").getByText(label, { exact: true }).click();
        shadowReport.push(
            await page.evaluate((quality) => {
                const engine = window.__editorDebug.session.engineOrNull;
                engine.render(true);
                const sun = engine.worldEnvironment.root.children.find((item) => item.isDirectionalLight);
                return { quality, casts: sun.castShadow, size: sun.shadow.mapSize.x, allocated: Boolean(sun.shadow.map), textures: engine.editorRenderer.info.memory.textures };
            }, quality),
        );
    }
    check(shadowReport[0].casts && shadowReport[0].size === 512 && shadowReport[2].casts && shadowReport[2].size === 2048, "阴影质量控件实际调整世界太阳分辨率");
    check(!shadowReport[1].casts && !shadowReport[1].allocated && shadowReport[1].textures < shadowReport[0].textures, "关闭阴影停止世界太阳投影并释放 GPU 贴图");
    await page.getByRole("button", { name: "布景", exact: true }).click();
    await page.getByRole("button", { name: "添加森林布景", exact: true }).click();
    await page.getByRole("spinbutton", { name: "布景种子", exact: true }).waitFor();
    const performanceReport = await page.evaluate(async () => {
        const { session, store } = window.__editorDebug;
        const engine = session.engineOrNull;
        const id = store.getState().selected;
        const read = () => ({ geometries: engine.editorRenderer.info.memory.geometries, textures: engine.editorRenderer.info.memory.textures, calls: engine.editorRenderer.info.render.calls, triangles: engine.editorRenderer.info.render.triangles });
        const signature = () =>
            engine.models
                .get(id)
                .children.filter((item) => item.isInstancedMesh)
                .map((item) => ({ count: item.count, matrix: Array.from(item.instanceMatrix.array) }));
        session.change(() => {
            session.project.world.weather = "clear";
        });
        engine.render(true);
        const initial = signature();
        const baseline = read();
        const rebuilds = [];
        for (const seed of [2, 3, 1, 4, 5, 1]) {
            const start = performance.now();
            const ok = session.change(() => {
                session.project.entities.find((item) => item.id === id).worldAsset.layout.seed = seed;
            });
            engine.render(true);
            rebuilds.push({ seed, ok, milliseconds: performance.now() - start, ...read() });
            await new Promise(requestAnimationFrame);
        }
        const deterministic = JSON.stringify(initial) === JSON.stringify(signature());
        const afterRebuilds = read();
        const samples = [];
        for (let index = 0; index < 20; index++) {
            const start = performance.now();
            engine.render(true);
            samples.push(performance.now() - start);
            await new Promise(requestAnimationFrame);
        }
        samples.sort((a, b) => a - b);
        const gl = engine.editorRenderer.getContext();
        const extension = gl.getExtension("WEBGL_debug_renderer_info");
        return {
            instances: initial.reduce((count, item) => count + item.count, 0),
            batches: initial.length,
            deterministic,
            baseline,
            afterRebuilds,
            rebuilds,
            renderSubmissionMs: { p50: samples[9], p95: samples[18], max: samples[19] },
            renderer: extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : "unknown",
        };
    });
    check(performanceReport.instances > performanceReport.batches && performanceReport.batches > 0, "森林使用实例化批次，避免每棵树独立绘制");
    check(performanceReport.deterministic && performanceReport.rebuilds.every((item) => item.ok), "相同种子重建得到相同实例与矩阵");
    check(performanceReport.afterRebuilds.geometries === performanceReport.baseline.geometries && performanceReport.afterRebuilds.textures === performanceReport.baseline.textures, "六次布景重生成后 GPU 几何与纹理计数回到基线");
    check(errors.length === 0, `浏览器无运行异常：${errors.join("；")}`);
    await page.screenshot({ path: resolve(artifacts, "world-agent-desktop.png") });
    writeFileSync(
        resolve(artifacts, "world-result.json"),
        JSON.stringify({ results, loaded, created, motion, material, report, shadowReport, performanceReport, environment: "本机 Chrome headless / SwiftShader 软件渲染；renderSubmissionMs 为 CPU 提交耗时，不含完整 GPU 执行时间" }, null, 2),
    );
    console.log(`世界能力验收通过：${results.length} 项`);
} catch (error) {
    await page.screenshot({ path: resolve(artifacts, "world-failure.png") });
    writeFileSync(resolve(artifacts, "world-failure.txt"), await page.locator("body").innerText());
    throw error;
} finally {
    await browser.close();
}
