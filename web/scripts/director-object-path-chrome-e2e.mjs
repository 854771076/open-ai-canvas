/** 真实画布验收旧道具、布景和正式模型路径迁入原生轨道。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { applyPrevisMotionPath } from "../src/lib/canvas/previs/previs-motion-path.ts";
import { interpolatePrevisTransform } from "../src/lib/canvas/previs/previs-scene.ts";
import { Euler, Quaternion } from "three";
import { spawnSync } from "node:child_process";
import { migratePrevisDocument } from "../director-desk/src/integration/previs-document.ts";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
const scaleMigration = process.env.DIRECTOR_OBJECT_SCALE === "1";
const rotationMigration = process.env.DIRECTOR_OBJECT_ROTATION === "1" || scaleMigration;
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath);
const artifacts = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifacts, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const page = await context.newPage();
page.setDefaultTimeout(30000);
const results = [],
    errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const check = (condition, name) => {
    assert.ok(condition, name);
    results.push(name);
    console.log(`PASS ${name}`);
};
const api = async (method, path, data) => {
    const response = await page.request.fetch(`${origin}/api${path}`, { method, data });
    const body = await response.json();
    assert.ok(response.ok() && body.code === 0, `${path}: ${body.msg}`);
    return body.data;
};
try {
    const uploaded = await page.request.post(`${origin}/api/resources`, { multipart: { kind: "file", file: { name: "director-path-model.glb", mimeType: "model/gltf-binary", buffer: readFileSync(resolve("public/previs/mannequin.glb")) } } });
    const uploadedBody = await uploaded.json();
    assert.ok(uploaded.ok() && uploadedBody.code === 0, uploadedBody.msg);
    const resourceId = uploadedBody.data.resource.id;
    const scene = createPrevisReproScene();
    scene.objects[1] = { ...scene.objects[1], name: "迁入木墙", kind: "prop", primitive: undefined, propId: "wall", params: { length: 4, height: 2, thickness: 0.2, material: "wood" } };
    scene.objects[2] = { ...scene.objects[2], name: "迁入正式模型", kind: "model", primitive: undefined, storageKey: `resource:${resourceId}`, url: `/api/resources/${resourceId}/file`, mimeType: "model/gltf-binary" };
    for (let index = 0; index < scene.objects.length; index++) {
        const object = scene.objects[index];
        object.transform.rotation = [0.2, -0.3, 0.4];
        object.transform.scale = [1.2, 0.8, 1.1];
        scene.objects[index] = applyPrevisMotionPath(
            object,
            {
                points: [
                    [index * 3, 2, 0],
                    [index * 3 + 2, 4, 1],
                    [index * 3 + 4, 2, 2],
                ],
                speed: "walk",
                startDelay: 0.4,
                orientToPath: false,
                duration: 3,
                easing: "smooth",
                curve: true,
                holds: [0.2, 0.3, 0],
                speeds: [0.6, 1.7],
            },
            5,
            false,
        );
        if (rotationMigration)
            scene.objects[index].keyframes.forEach((key, keyIndex, keys) => {
                const amount = keyIndex / Math.max(1, keys.length - 1);
                key.transform.rotation = [0.3 * Math.sin(amount * Math.PI), -0.4 * amount, ((170 - 340 * amount) * Math.PI) / 180];
                if (scaleMigration) key.transform.scale = [1.2 * (1 + amount * 0.5), 0.8 * (1 - amount * 0.3), 1.1 * (1 + amount * 0.2)];
            });
    }
    scene.shots.push({ ...scene.shots[0], id: "independent-shot", name: "独立第二镜头" });
    const samples = scene.objects.flatMap((object) =>
        [0, 0.4, 0.8, 1.2, 2.2, 3.4, 4.9, 1.1].map((time) => {
            const expected = interpolatePrevisTransform(object.transform, object.keyframes, time);
            return { id: object.id, time, ...expected, quaternion: new Quaternion().setFromEuler(new Euler(...expected.rotation)).toArray() };
        }),
    );
    const canvasId = `director-object-path-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "旧对象路径迁移验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "object-path-shot",
                    type: "video",
                    title: "旧对象运动镜头",
                    position: { x: 0, y: 0 },
                    width: 520,
                    height: 340,
                    metadata: { workflowKind: "shot", previsSceneId: scene.id, previsShotId: scene.activeShotId, generationMode: "video", status: "idle" },
                },
            },
        ],
    });
    const open = async () => {
        await page.goto(`${origin}/canvas/${canvasId}`);
        await page.getByTitle("打开世界引擎", { exact: true }).click({ timeout: 60000 });
        await page.frameLocator('iframe[title="V3 导演编辑器"]').locator("#director-inspector").waitFor({ timeout: 60000 });
        const frame = page.frames().find((item) => item.url().includes("director-desk.html"));
        await frame.waitForFunction(() => window.__editorDebug?.session.project.entities.find((item) => item.id === "repro-box-1")?.path?.points.length > 3, undefined, { timeout: 60000 });
        return frame;
    };
    let frame = await open();
    const sampled = await frame.evaluate(
        (samples) =>
            samples.map((sample) => {
                const { session } = window.__editorDebug;
                session.seek(sample.time);
                const root = session.engineOrNull.models.get(sample.id);
                return {
                    id: sample.id,
                    positionError: Math.max(...root.position.toArray().map((value, index) => Math.abs(value - sample.position[index]))),
                    rotationError: 1 - Math.abs(root.quaternion.toArray().reduce((sum, value, index) => sum + value * sample.quaternion[index], 0)),
                    scaleError: Math.max(...root.scale.toArray().map((value, index) => Math.abs(value - sample.scale[index]))),
                };
            }),
        samples,
    );
    check(
        sampled.every((item) => item.positionError < 1e-8 && item.rotationError < 1e-8 && item.scaleError < 1e-8),
        "旧道具、木墙及正式GLB的真实位置、旋转和缩放与旧求值一致，含等待变速和随机跳播",
    );
    check(
        await frame.evaluate((resourceId) => {
            const { session } = window.__editorDebug;
            return session.project.resources.some((item) => item.canvasResourceId === resourceId) && session.engineOrNull.models.get("repro-cylinder-1").children.length > 0;
        }, resourceId),
        "移动模型继续使用正式资源身份及真实GLB实例",
    );
    if (scaleMigration) {
        await frame.evaluate(() => {
            const { session } = window.__editorDebug,
                entity = session.project.entities.find((item) => item.id === "repro-box-1");
            session.selectEntity(entity.id);
            session.setInspectorTab("keys");
            session.seek(entity.scaleAnimation.keys[0].time);
        });
        const before = await frame.evaluate(() => {
            const entity = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1");
            return JSON.stringify({ path: entity.path, rotation: entity.rotationAnimation });
        });
        const scaleX = frame.getByRole("spinbutton", { name: "当前关键帧比例 X", exact: true });
        await scaleX.fill("1.8");
        await scaleX.press("Enter");
        check(
            await frame.evaluate((before) => {
                const { session } = window.__editorDebug,
                    entity = session.project.entities.find((item) => item.id === "repro-box-1");
                return entity.scaleAnimation.keys[0].scale[0] === 1.8 && JSON.stringify({ path: entity.path, rotation: entity.rotationAnimation }) === before && Math.abs(session.engineOrNull.models.get(entity.id).scale.x - 1.8) < 1e-8;
            }, before),
            "人工可编辑迁入缩放帧并实际改变模型，位置与旋转轨道保持不变",
        );
        await frame.evaluate(() => window.__editorDebug.session.undo());
        check(await frame.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").scaleAnimation.keys[0].scale[0] === 1.2), "缩放帧人工续改可独立撤销");
        await frame.evaluate(() => window.__editorDebug.session.redo());
        const count = await frame.evaluate(() => {
            const { session } = window.__editorDebug,
                entity = session.project.entities.find((item) => item.id === "repro-box-1");
            session.seek(entity.scaleAnimation.keys.at(-1).time + 0.25);
            return entity.scaleAnimation.keys.length;
        });
        await frame.getByRole("button", { name: "在播放头处记录缩放关键帧", exact: true }).click();
        check(await frame.evaluate((count) => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").scaleAnimation.keys.length === count + 1, count), "人工可录入当前缩放并生成新帧身份");
        await frame.getByRole("button", { name: "删除缩放帧", exact: true }).last().click();
        check(await frame.evaluate((count) => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").scaleAnimation.keys.length === count, count), "删除缩放帧保留对象和其他轨道");
        const sampled = await frame.evaluate(() => window.__editorDebug.session.engineOrNull.models.get("repro-box-1").scale.toArray());
        await frame.getByRole("button", { name: "冻结当前缩放", exact: true }).click();
        check(
            await frame.evaluate((sampled) => {
                const { session } = window.__editorDebug,
                    entity = session.project.entities.find((item) => item.id === "repro-box-1");
                return (
                    !entity.scaleAnimation &&
                    session.engineOrNull.models
                        .get(entity.id)
                        .scale.toArray()
                        .every((value, axis) => Math.abs(value - sampled[axis]) < 1e-8)
                );
            }, sampled),
            "冻结缩放保持当前模型比例并可撤销",
        );
        await frame.evaluate(() => window.__editorDebug.session.undo());
    }
    if (rotationMigration) {
        await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            const entity = session.project.entities.find((item) => item.id === "repro-box-1");
            session.selectEntity(entity.id);
            session.setInspectorTab("keys");
            session.seek(entity.rotationAnimation.keys[0].time);
        });
        const pathBefore = await frame.evaluate(() => JSON.stringify(window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").path));
        const roll = frame.getByRole("spinbutton", { name: "当前关键帧角度 · 度 Z", exact: true });
        await roll.fill("120");
        await roll.press("Enter");
        check(
            await frame.evaluate((path) => {
                const entity = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1");
                return entity.rotationAnimation.keys[0].degrees[2] === 120 && JSON.stringify(entity.path) === path;
            }, pathBefore),
            "人工旋转帧控件可修改迁入荷兰角，位置路径保持不变",
        );
        await frame.evaluate(() => window.__editorDebug.session.undo());
        check(await frame.evaluate(() => Math.abs(window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").rotationAnimation.keys[0].degrees[2] - 170) < 1e-8), "旋转续改可独立撤销并恢复原帧身份");
        await frame.evaluate(() => window.__editorDebug.session.redo());
        const recorded = await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            const entity = session.project.entities.find((item) => item.id === "repro-box-1");
            const keys = entity.rotationAnimation.keys;
            let gap = 0,
                at = 0;
            keys.slice(1).forEach((key, index) => {
                if (key.time - keys[index].time > gap) {
                    gap = key.time - keys[index].time;
                    at = (key.time + keys[index].time) / 2;
                }
            });
            session.seek(Math.round(at * session.project.fps) / session.project.fps);
            return { ids: keys.map((key) => key.id), path: JSON.stringify(entity.path), quaternion: session.engineOrNull.models.get(entity.id).quaternion.toArray() };
        });
        await frame.getByRole("button", { name: "在播放头处记录旋转关键帧", exact: true }).click();
        check(
            await frame.evaluate((before) => {
                const { session } = window.__editorDebug;
                const entity = session.project.entities.find((item) => item.id === "repro-box-1");
                const keys = entity.rotationAnimation.keys,
                    q = session.engineOrNull.models.get(entity.id).quaternion.toArray();
                return (
                    keys.length === before.ids.length + 1 &&
                    new Set(keys.map((key) => key.id)).size === keys.length &&
                    JSON.stringify(entity.path) === before.path &&
                    Math.abs(q.reduce((sum, value, index) => sum + value * before.quaternion[index], 0)) > 1 - 1e-8
                );
            }, recorded),
            "人工录入短弧帧保留实际姿态并生成新身份，不重建位置路径",
        );
        await frame.evaluate(() => window.__editorDebug.session.undo());
        const frozen = await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            session.seek(1.2);
            const entity = session.project.entities.find((item) => item.id === "repro-box-1");
            return { path: JSON.stringify(entity.path), quaternion: session.engineOrNull.models.get(entity.id).quaternion.toArray() };
        });
        await frame.getByRole("button", { name: "冻结当前旋转", exact: true }).click();
        check(
            await frame.evaluate((before) => {
                const { session } = window.__editorDebug;
                const entity = session.project.entities.find((item) => item.id === "repro-box-1"),
                    q = session.engineOrNull.models.get(entity.id).quaternion.toArray();
                return !entity.rotationAnimation && JSON.stringify(entity.path) === before.path && Math.abs(q.reduce((sum, value, index) => sum + value * before.quaternion[index], 0)) > 1 - 1e-8;
            }, frozen),
            "冻结当前短弧旋转保持真实姿态与位置路径，并可撤销",
        );
        await frame.evaluate(() => window.__editorDebug.session.undo());
        const toggle = frame.getByRole("button", { name: "动画时间轴", exact: true });
        if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
        const row = frame.locator(".timeline__object").filter({ has: frame.locator(".track-label__name", { hasText: "立方体 A" }) });
        await row.locator(".clip--rotation__key").first().click();
        const stage = frame.locator(".viewport__panel--stage canvas").first();
        await stage.focus();
        await stage.press("Delete");
        await stage.press("Delete");
        check(
            (await frame.getByRole("dialog").count()) === 0 && (await frame.evaluate(() => Boolean(window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1")))),
            "明确点选旋转时间线后连续Delete不降级删除整个对象或打开实体删除确认",
        );
        const count = await frame.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").rotationAnimation.keys.length);
        await frame.getByRole("button", { name: "删除旋转帧", exact: true }).first().click();
        check(await frame.evaluate((count) => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").rotationAnimation.keys.length === count - 1, count), "人工可删除迁入旋转帧并保留对象与位置轨道");
        await frame.evaluate(() => window.__editorDebug.session.undo());
        if (scaleMigration) {
            const scaleLane = row.locator(".clip--scale");
            await scaleLane.scrollIntoViewIfNeeded();
            const before = await frame.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").scaleAnimation.keys.map((key) => ({ id: key.id, time: key.time })));
            const box = await scaleLane.boundingBox();
            assert.ok(box);
            await page.mouse.move(box.x + Math.max(15, box.width * 0.4), box.y + 2);
            await page.mouse.down();
            await page.mouse.move(box.x + Math.max(15, box.width * 0.4) + 30, box.y + 2, { steps: 5 });
            await page.mouse.up();
            check(
                await frame.evaluate((before) => {
                    const keys = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").scaleAnimation.keys;
                    return keys.every((key, index) => key.id === before[index].id) && keys[0].time > before[0].time;
                }, before),
                "缩放时间线真实拖动保留帧身份并移动时间",
            );
            await frame.evaluate(() => window.__editorDebug.session.undo());
            await row.locator(".clip--scale__key").first().click();
            await stage.focus();
            await stage.press("Delete");
            await stage.press("Delete");
            check((await frame.getByRole("dialog").count()) === 0 && (await frame.evaluate(() => Boolean(window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1")))), "点选缩放帧后连续Delete不降级删除模型");
        }
        if ((await toggle.getAttribute("aria-pressed")) === "true") await toggle.click();
    }
    const beforeShift = await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("repro-box-1");
        session.seek(1.2);
        session.setInspectorTab("base");
        const entity = session.project.entities.find((item) => item.id === "repro-box-1");
        return { x: session.engineOrNull.models.get(entity.id).position.x, points: entity.path.points.map((point) => [...point.position]) };
    });
    const baseX = frame.locator(".transform-matrix .field-row").filter({ hasText: "位置 · 米" }).getByRole("spinbutton").first();
    check(Math.abs(Number(await baseX.inputValue()) - beforeShift.x) <= 0.0005, "属性坐标显示当前播放头实际位置，不再显示失效的初始基座");
    const targetX = Number((beforeShift.x + 1).toFixed(3));
    await baseX.fill(String(targetX));
    await baseX.press("Enter");
    check(
        await frame.evaluate(
            ({ before, target }) => {
                const { session } = window.__editorDebug;
                const entity = session.project.entities.find((item) => item.id === "repro-box-1");
                return Math.abs(session.engineOrNull.models.get(entity.id).position.x - target) < 1e-8 && entity.path.points.every((point, index) => Math.abs(point.position[0] - before.points[index][0] - (target - before.x)) < 1e-8);
            },
            { before: beforeShift, target: targetX },
        ),
        "属性坐标修改将整条路线平移到输入位置，保留点间节奏",
    );
    await frame.evaluate(() => window.__editorDebug.session.undo());
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("repro-box-1");
        session.selectPathPoint(0);
        session.setInspectorTab("path");
    });
    const x = frame.locator(".field-row").filter({ hasText: "位置 · 米" }).getByRole("spinbutton").first();
    await x.fill("1");
    await x.press("Enter");
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").path.points[0].position[0] === 1), "迁入对象路径可通过真实坐标控件继续编辑");
    await frame.evaluate(() => window.__editorDebug.session.undo());
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").path.points[0].position[0] === 0), "一次撤销恢复迁入位置点，路径身份不变");
    await frame.evaluate(() => window.__editorDebug.session.redo());
    await frame.getByText("已保存到服务端", { exact: true }).waitFor({ timeout: 60000 });
    const saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes.find((item) => item.id === scene.id);
    const state = saved.directorDocument.scenes[0].state;
    check(
        state.entities.filter((item) => scene.objects.some((object) => object.id === item.id)).every((item) => item.path && !item.previs.extra.keyframes && !item.previs.extra.motionPath) &&
            saved.objects.every((item) => item.keyframes.length === 0 && !item.motionPath),
        "保存仅保留原生对象路径，不重复保存旧轨道或旧路径配方",
    );
    check(saved.directorDocument.scenes[1].state.entities.find((item) => item.id === "repro-box-1").path.points[0].position[0] === 0, "当前镜头路径续改不覆盖另一镜头");
    const contractPath = resolve(artifacts, `object-path-manual-${randomUUID()}.json`);
    writeFileSync(contractPath, JSON.stringify(saved));
    const agent = spawnSync("go", ["test", "./internal/app", "-run", "^TestCloudAgentDirectorMigratedObjectPathRoundTrip$", "-count=1"], {
        cwd: resolve(import.meta.dirname, "../../backend"),
        env: { ...process.env, DIRECTOR_OBJECT_ROTATION: rotationMigration ? "1" : "0", DIRECTOR_OBJECT_PATH_CONTRACT_PATH: contractPath },
        encoding: "utf8",
        timeout: 180000,
    });
    assert.equal(agent.status, 0, `${agent.stdout}\n${agent.stderr}\n${agent.error ?? ""}`);
    const afterAgent = JSON.parse(readFileSync(contractPath + ".agent.json", "utf8"));
    check(await frame.evaluate((document) => window.__editorDebug.session.replaceSceneDocument(document, "接收正式Agent路径接手结果"), migratePrevisDocument(afterAgent.scene)), "正式Agent可接手人工续改后的迁入路径，清除模型运动并复制道具曲线");
    const agentSamples = await frame.evaluate(
        (samples) =>
            samples.map((sample) => {
                const { session } = window.__editorDebug;
                session.seek(sample.time);
                return Math.max(
                    ...session.engineOrNull.models
                        .get(sample.id)
                        .position.toArray()
                        .map((value, axis) => Math.abs(value - sample.position[axis])),
                );
            }),
        afterAgent.samples,
    );
    check(
        agentSamples.every((error) => error < 1e-8),
        "Agent清除与复制的14个位置样本实际驱动正式GLB和木墙，与服务端求值一致",
    );
    if (rotationMigration) {
        check(
            await frame.evaluate(
                (samples) =>
                    samples.every((sample) => {
                        const { session } = window.__editorDebug;
                        session.seek(sample.time);
                        const root = session.engineOrNull.models.get(sample.id);
                        return (
                            root.position.toArray().every((value, axis) => Math.abs(value - sample.position[axis]) < 1e-8) &&
                            root.scale.toArray().every((value, axis) => Math.abs(value - sample.scale[axis]) < 1e-8) &&
                            Math.abs(root.quaternion.toArray().reduce((sum, value, axis) => sum + value * sample.quaternion[axis], 0)) > 1 - 1e-8
                        );
                    }),
                afterAgent.objectSamples,
            ),
            "Agent原生双通道写帧实际驱动模型，与服务端完整朝向及位置一致",
        );
        const preserved = await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            const entity = session.project.entities.find((item) => item.id === "repro-sphere-1");
            session.selectEntity(entity.id);
            session.setInspectorTab("keys");
            session.seek(1.111);
            return JSON.stringify(entity.path);
        });
        const roll = frame.getByRole("spinbutton", { name: "当前关键帧角度 · 度 Z", exact: true });
        await roll.fill("55");
        await roll.press("Enter");
        check(
            await frame.evaluate((path) => {
                const entity = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-sphere-1");
                return entity.rotationAnimation.keys.find((key) => key.id === "agent-object-rotation").degrees[2] === 55 && JSON.stringify(entity.path) === path;
            }, preserved),
            "人工可通过正式控件接着修改Agent旋转帧，保留走位轨道",
        );
        await frame.evaluate(() => window.__editorDebug.session.undo());
        check(
            await frame.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-sphere-1").rotationAnimation.keys.find((key) => key.id === "agent-object-rotation").degrees[2] !== 55),
            "Agent帧的人工续改可独立撤销",
        );
        await frame.evaluate(() => window.__editorDebug.session.redo());
    }
    if (scaleMigration) {
        const before = await frame.evaluate(() => {
            const { session } = window.__editorDebug,
                entity = session.project.entities.find((item) => item.id === "repro-sphere-1");
            session.seek(1.333);
            return JSON.stringify({ path: entity.path, rotation: entity.rotationAnimation });
        });
        const scaleX = frame.getByRole("spinbutton", { name: "当前关键帧比例 X", exact: true });
        await scaleX.fill("1.7");
        await scaleX.press("Enter");
        check(
            await frame.evaluate((before) => {
                const entity = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-sphere-1");
                return entity.scaleAnimation.keys.find((key) => key.id === "agent-object-scale").scale[0] === 1.7 && JSON.stringify({ path: entity.path, rotation: entity.rotationAnimation }) === before;
            }, before),
            "人工可继续编辑正式Agent写入的缩放帧，保留位置与旋转",
        );
        await frame.evaluate(() => window.__editorDebug.session.undo());
        check(await frame.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-sphere-1").scaleAnimation.keys.find((key) => key.id === "agent-object-scale").scale[0] === 1.4), "Agent缩放帧人工续改可独立撤销");
        await frame.evaluate(() => window.__editorDebug.session.redo());
    }
    let persisted;
    for (let attempt = 0; attempt < 40; attempt++) {
        persisted = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes.find((item) => item.id === scene.id);
        const entities = persisted.directorDocument?.scenes[0].state.entities;
        if (
            entities?.find((item) => item.id === "repro-cylinder-1").path === null &&
            entities?.find((item) => item.id === "repro-sphere-1").path.points[0].position[0] === 1 &&
            (!rotationMigration || entities.find((item) => item.id === "repro-sphere-1").rotationAnimation.keys.find((key) => key.id === "agent-object-rotation")?.degrees[2] === 55) &&
            (!scaleMigration || entities.find((item) => item.id === "repro-sphere-1").scaleAnimation.keys.find((key) => key.id === "agent-object-scale")?.scale[0] === 1.7)
        )
            break;
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    check(
        persisted.directorDocument.scenes[0].state.entities.find((item) => item.id === "repro-cylinder-1").path === null && persisted.directorDocument.scenes[0].state.entities.find((item) => item.id === "repro-sphere-1").path.points[0].position[0] === 1,
        "Agent路径续改经真实宿主正式保存到本地服务端",
    );
    frame = await open();
    check(
        await frame.evaluate(() => {
            const entities = window.__editorDebug.session.project.entities;
            return (
                entities.find((item) => item.id === "repro-box-1").path.points[0].position[0] === 1 &&
                entities.find((item) => item.id === "repro-cylinder-1").path === null &&
                entities.find((item) => item.id === "repro-sphere-1").path.points[0].position[0] === 1
            );
        }),
        "刷新重开恢复人工与Agent续改结果，路径保持可编辑",
    );
    if (rotationMigration)
        check(
            await frame.evaluate(() => {
                const entity = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1");
                return entity.rotationAnimation.interpolation === "quaternion" && entity.rotationAnimation.keys.every((key) => key.id) && entity.rotationAnimation.keys[0].degrees[2] === 120;
            }),
            "正式Agent路径接手及刷新后保留人工旋转帧和短弧模式",
        );
    if (rotationMigration)
        check(
            await frame.evaluate(() => {
                const entity = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-sphere-1");
                return entity.rotationAnimation.keys.find((key) => key.id === "agent-object-rotation")?.degrees[2] === 55 && entity.path.points.some((point) => point.id === "agent-object-position");
            }),
            "正式保存及刷新后保留Agent双通道帧身份与人工角度续改",
        );
    await frame.evaluate(() => window.__editorDebug.session.setView("split"));
    if (scaleMigration)
        check(
            await frame.evaluate(() => {
                const entity = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-sphere-1");
                return entity.scaleAnimation.keys.find((key) => key.id === "agent-object-scale")?.scale[0] === 1.7;
            }),
            "正式保存与刷新重开保留Agent缩放帧身份及人工比例",
        );
    await frame.locator(".viewport__panel--shot canvas").waitFor({ state: "visible" });
    const memory = await frame.evaluate(() => {
        const engine = window.__editorDebug.session.engineOrNull;
        const read = () => [engine.editorRenderer.info.memory.geometries, engine.editorRenderer.info.memory.textures, engine.shotRenderer.info.memory.geometries, engine.shotRenderer.info.memory.textures];
        engine.render();
        const before = read(),
            start = performance.now();
        for (let index = 0; index < 40; index++) {
            engine.sample(index / 8);
            engine.render();
        }
        return { before, after: read(), samples: 40, cpuSubmitMs: performance.now() - start };
    });
    check(memory.before[2] > 0 && JSON.stringify(memory.before) === JSON.stringify(memory.after), "道具与正式模型40次路径采样后双视口几何和纹理计数稳定");
    check(errors.length === 0, `旧对象路径迁移无未捕获异常：${errors.join("；")}`);
    await page.screenshot({ path: resolve(artifacts, "object-path.png") });
    writeFileSync(resolve(artifacts, scaleMigration ? "object-scale-result.json" : rotationMigration ? "object-rotation-result.json" : "object-path-result.json"), JSON.stringify({ canvasId, results, sampled, agentSamples, memory }, null, 2));
    console.log(`V3旧对象路径迁移验收通过：${results.length}项`);
} catch (error) {
    await page.screenshot({ path: resolve(artifacts, "object-path-failure.png") });
    for (const [index, frame] of page.frames().entries())
        writeFileSync(
            resolve(artifacts, `object-path-failure-${index}.txt`),
            await frame
                .locator("body")
                .innerText()
                .catch(() => "无法读取"),
        );
    throw error;
} finally {
    await browser.close();
}
