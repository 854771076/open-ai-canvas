/** 真实画布中的原始人偶、人工体型与骨骼、正式Agent交接及资源释放。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { createPrevisActor, interpolatePrevisTransform } from "../src/lib/canvas/previs/previs-scene.ts";
import { Euler, Quaternion } from "three";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { migratePrevisDocument } from "../director-desk/src/integration/previs-document.ts";
import { evaluatePrevisActorPose, PREVIS_MANNEQUIN_BONES } from "../src/lib/canvas/previs/previs-motion.ts";
import { actorLiftAt } from "../director-desk/src/core/world/actor-lift.ts";
import { worldActorLocomotion } from "../director-desk/src/core/world/actor-locomotion.ts";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((path) => path && existsSync(path));
assert.ok(executablePath);
const artifacts = resolve("../.local/cache/verify/director-v3");
const liftMigration = process.env.DIRECTOR_ACTOR_LIFT === "1";
const pathMigration = process.env.DIRECTOR_ACTOR_PATH === "1" || liftMigration;
let artifactPrefix = pathMigration ? "world-actor-path" : "world-actor";
if (liftMigration) artifactPrefix = "world-actor-lift";
const artifact = (suffix) => resolve(artifacts, `${artifactPrefix}${suffix}`);
mkdirSync(artifacts, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const page = await context.newPage();
page.setDefaultTimeout(30000);
const results = [],
    errors = [],
    saveResponses = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (path.includes("/api/canvas-projects/")) {
        saveResponses.push({ path, status: response.status() });
        if (saveResponses.length > 20) saveResponses.shift();
    }
});
const check = (value, label) => {
    assert.ok(value, label);
    results.push(label);
    console.log(`PASS ${label}`);
};
const api = async (method, path, data) => {
    const response = await page.request.fetch(`${origin}/api${path}`, { method, data }),
        body = await response.json();
    assert.ok(response.ok() && body.code === 0, body.msg);
    return body.data;
};
if (process.env.DIRECTOR_ACTOR_LIFT_UI_ONLY === "1") {
    let frame, original;
    try {
        const canvasId = JSON.parse(readFileSync(resolve(artifacts, "world-actor-lift-result.json"), "utf8")).canvasId;
        assert.match(canvasId, /^director-world-actor-[a-f0-9-]+$/);
        await page.goto(`${origin}/canvas/${canvasId}`);
        await page.getByTitle("打开世界引擎", { exact: true }).click();
        await page.frameLocator('iframe[title="V3 导演编辑器"]').locator("#director-inspector").waitFor();
        frame = page.frames().find((frame) => frame.url().includes("director-desk.html"));
        await frame.waitForFunction(() => window.__editorDebug?.store.getState().engineReady);
        original = await frame.evaluate(() => window.__editorDebug.session.history.document());
        await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            session.selectEntity("legacy-child");
            session.setInspectorTab("keys");
            session.seek(1.5);
        });
        const before = await frame.evaluate(() => {
            const e = window.__editorDebug.session.engineOrNull.models.get("legacy-child");
            return { uuid: e.uuid, y: e.children[0].position.y };
        });
        const section = frame.getByRole("region", { name: "世界人偶离地轨道", exact: true });
        await section.scrollIntoViewIfNeeded();
        await page.screenshot({ path: resolve(artifacts, "world-actor-lift-controls.png") });
        await section.getByRole("button", { name: "冻结当前离地高度", exact: true }).click();
        check(
            await frame.evaluate((before) => {
                const { session } = window.__editorDebug,
                    e = session.project.entities.find((e) => e.id === "legacy-child"),
                    root = session.engineOrNull.models.get(e.id);
                return e.worldActor.lift.keys.length === 0 && Math.abs(e.worldActor.lift.value - 1.2) < 1e-7 && root.uuid === before.uuid && Math.abs(root.children[0].position.y - before.y) < 1e-7;
            }, before),
            "人工冻结离地曲线保持当前实际高度和模型实例",
        );
        await section.getByRole("button", { name: "记录离地关键帧", exact: true }).click();
        check(
            await frame.evaluate(() => {
                const keys = window.__editorDebug.session.project.entities.find((e) => e.id === "legacy-child").worldActor.lift.keys;
                return keys.length === 1 && keys[0].time === 1.5 && Math.abs(keys[0].value - 1.2) < 1e-7;
            }),
            "人工录入播放头离地帧，保留当前高度",
        );
        await section.getByRole("button", { name: "删除离地帧", exact: true }).click();
        check(
            await frame.evaluate(() => {
                const lift = window.__editorDebug.session.project.entities.find((e) => e.id === "legacy-child").worldActor.lift;
                return lift.keys.length === 0 && Math.abs(lift.value - 1.2) < 1e-7;
            }),
            "人工删除末离地帧冻结高度，不降落或删除人偶",
        );
        writeFileSync(resolve(artifacts, "world-actor-lift-controls-result.json"), JSON.stringify({ canvasId, results }, null, 2));
    } catch (error) {
        await page.screenshot({ path: resolve(artifacts, "world-actor-lift-controls-failure.png") });
        throw error;
    } finally {
        if (frame && original) {
            await frame.evaluate((document) => window.__editorDebug.session.replaceSceneDocument(document, "恢复离地控件验收前工程"), original);
            await frame.waitForFunction(() => {
                const s = window.__editorDebug.store.getState();
                return s.hostSavePhase === "saved" && s.hostSaveRevision >= s.revision;
            });
        }
        await browser.close();
    }
    console.log(`离地控件真实画布验收通过：${results.length}项`);
    process.exit(0);
}
try {
    const scene = createPrevisReproScene();
    scene.shots[0].duration = 4;
    scene.objects = [createPrevisActor("原始小孩", [-1, 0, 0], "#2f7de1", "child"), createPrevisActor("原始女性", [1, 0, 0], "#d84949", "woman"), createPrevisActor("原始老人", [0, 0, -1.5], "#dfae3f", "elderly")];
    scene.objects.forEach((actor, index) => (actor.id = ["legacy-child", "legacy-woman", "legacy-elderly"][index]));
    scene.objects[0].pose = "sit";
    scene.objects[0].motions = [
        { id: "old-jump", motion: "jump", start: 0.25, duration: 2, intensity: 1.2 },
        { id: "old-talk", motion: "talk", start: 0.5, duration: 2, intensity: 0.7 },
    ];
    scene.objects[0].boneTracks = [
        {
            bone: "leftUpperArm",
            keyframes: [
                { id: "old-arm-a", time: 0, rotation: [0, 0, 0, 1], easing: "smooth" },
                { id: "old-arm-b", time: 2, rotation: [Math.sin(0.4), 0, 0, Math.cos(0.4)] },
            ],
        },
    ];
    if (pathMigration)
        scene.objects[0].keyframes = [
            { id: "path-a", time: 0, easing: "smooth", transform: { position: [-1, 0, 0], rotation: [0, 0.2, 0], scale: [1, 1, 1] } },
            { id: "path-b", time: 1.5, easing: "step", transform: { position: [0, 0.2, 1], rotation: [0.1, 2.9, 0.05], scale: [1.1, 0.9, 1] } },
            { id: "path-c", time: 3, easing: "linear", transform: { position: [1, 0, 0], rotation: [0.1, -2.9, 0], scale: [0.9, 1.05, 1.1] } },
        ];
    if (liftMigration)
        scene.objects[0].keyframes.forEach((key, index) => {
            key.lift = [0, 0.8, 0][index];
        });
    scene.shots.push({ ...scene.shots[0], id: "independent", duration: 3 });
    const canvasId = `director-world-actor-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "原始人偶迁移验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "world-actor-shot",
                    type: "video",
                    title: "原始人偶",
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
        await frame.waitForFunction(() => window.__editorDebug?.session.project.entities.filter((item) => item.worldActor).length === 3, undefined, { timeout: 60000 });
        return frame;
    };
    writeFileSync(artifact("-canvas.json"), JSON.stringify({ canvasId }, null, 2));
    let frame = await open();
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            return session.project.entities
                .filter((entity) => entity.worldActor)
                .every((entity) => {
                    let skin = 0,
                        bones = 0;
                    const root = session.engineOrNull.models.get(entity.id);
                    root.traverse((node) => {
                        if (node.isSkinnedMesh) skin++;
                        if (node.isBone) bones++;
                    });
                    return skin > 0 && bones >= 72 && entity.worldActor.skeletalAnimation.tracks.length === 19;
                });
        }),
        "原始小孩、女性和老人实际加载53根蒙皮骨骼及19根规范骨骼，没有替换为简化白模",
    );
    const poses = await frame.evaluate(() =>
        [0, 0.25, 0.5, 1, 2, 3, 0.5].map((time) => {
            const { session } = window.__editorDebug;
            session.seek(time);
            const root = session.engineOrNull.models.get("legacy-child"),
                bone = root.getObjectByName("leftUpperArm");
            return { time, rotation: bone.quaternion.toArray(), ground: root.getObjectByName("previs-mannequin").position.y };
        }),
    );
    check(
        poses.every(({ time, rotation, ground }) => {
            const t = Math.min(time / 2, 1),
                angle = 0.8 * t * t * (3 - 2 * t);
            return Number.isFinite(ground) && Math.abs(rotation[0] - Math.sin(angle / 2)) < 1e-8 && Math.abs(rotation[3] - Math.cos(angle / 2)) < 1e-8;
        }),
        "规范骨骼保留旧帧身份、起点缓动和往返跳播，贴地保持有限",
    );
    const layered = await frame.evaluate(
        (bones) =>
            [0, 0.25, 0.37, 0.6, 1.15, 2.2, 2.5, 3, 0.37].map((time) => {
                const { session } = window.__editorDebug;
                session.seek(time);
                const root = session.engineOrNull.models.get("legacy-child");
                return { time, rotations: Object.fromEntries(bones.map((name) => [name, root.getObjectByName(name).quaternion.toArray()])), position: root.position.toArray(), quaternion: root.quaternion.toArray(), scale: root.scale.toArray() };
            }),
        PREVIS_MANNEQUIN_BONES,
    );
    check(
        layered.every(({ time, rotations }) => {
            const expected = evaluatePrevisActorPose(scene.objects[0], time);
            return PREVIS_MANNEQUIN_BONES.every((bone) => Math.abs(rotations[bone].reduce((sum, value, index) => sum + value * expected.rotations[bone][index], 0)) > 1 - 1e-8);
        }),
        "旧重叠全身与上半身动作按原顺序混合，随机跳播的19根实际规范骨骼一致",
    );
    if (pathMigration)
        check(
            layered.every((sample) => {
                const expected = interpolatePrevisTransform(scene.objects[0].transform, scene.objects[0].keyframes, sample.time);
                const q = new Quaternion().setFromEuler(new Euler(...expected.rotation));
                return (
                    expected.position.every((value, index) => Math.abs(value - sample.position[index]) < 1e-8) &&
                    expected.scale.every((value, index) => Math.abs(value - sample.scale[index]) < 1e-8) &&
                    Math.abs(q.dot(new Quaternion(...sample.quaternion))) > 1 - 1e-8
                );
            }),
            "原始演员位置、完整朝向与缩放实际进入Three模型，包含短弧、保持跳变及首末夹持",
        );
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("legacy-child");
        session.setInspectorTab("base");
        session.seek(0.5);
    });
    const profile = frame.getByRole("spinbutton", { name: "世界人偶头部比例", exact: true });
    await profile.fill("1.4");
    await profile.press("Enter");
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug,
                actor = session.project.entities.find((entity) => entity.id === "legacy-child"),
                head = session.engineOrNull.models.get(actor.id).getObjectByName("DEF-head");
            return actor.worldActor.profile.headRatio === 1.4 && head.scale.x === 1.4 && actor.worldActor.skeletalAnimation.tracks.find((track) => track.id === "leftUpperArm").keys[0].id === "old-arm-a";
        }),
        "人工体型控件修改实际蒙皮头部，保留原有规范骨骼轨道",
    );
    await frame.evaluate(() => window.__editorDebug.session.undo());
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities.find((entity) => entity.id === "legacy-child").worldActor.profile.headRatio === 1.28), "原始体型修改可独立撤销");
    await frame.evaluate(() => window.__editorDebug.session.redo());
    if (pathMigration) {
        await frame.evaluate(() => {
            const { session } = window.__editorDebug;
            session.setInspectorTab("path");
            session.selectPathPoint(0);
            session.seek(0);
        });
        const x = frame.getByRole("spinbutton", { name: "X", exact: true });
        await x.fill("-1.25");
        await x.press("Enter");
        check(
            await frame.evaluate(() => {
                const { session } = window.__editorDebug;
                return session.project.entities.find((entity) => entity.id === "legacy-child").path.points[0].position[0] === -1.25 && Math.abs(session.engineOrNull.models.get("legacy-child").position.x + 1.25) < 1e-8;
            }),
            "人工路径控件修改原始演员实际位置",
        );
        await frame.evaluate(() => window.__editorDebug.session.undo());
        check(await frame.evaluate(() => window.__editorDebug.session.project.entities.find((entity) => entity.id === "legacy-child").path.points[0].position[0] === -1), "原始演员路径编辑可独立撤销");
        await frame.evaluate(() => window.__editorDebug.session.redo());
    }
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.seek(0.5);
        session.setInspectorTab("actions");
    });
    await frame.getByRole("combobox", { name: "世界人偶动作", exact: true }).fill("点头");
    await frame.locator(".ant-select-dropdown:visible").getByText("点头", { exact: true }).click();
    await frame.getByRole("button", { name: "添加原始动作", exact: true }).click();
    const intensity = frame.getByRole("spinbutton", { name: "点头幅度", exact: true });
    await intensity.fill("1.5");
    await intensity.press("Enter");
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug,
                actor = session.project.entities.find((entity) => entity.id === "legacy-child");
            return actor.worldActor.motions.length === 3 && actor.worldActor.motions[2].motion === "nod" && actor.worldActor.motions[2].intensity === 1.5;
        }),
        "人工新增与调整原始动作幅度，保留两个旧重叠动作及顺序",
    );
    const timelineToggle = frame.getByRole("button", { name: "动画时间轴", exact: true });
    if ((await timelineToggle.getAttribute("aria-pressed")) !== "true") await timelineToggle.click();
    const motionBar = frame.getByRole("button", { name: "原始动作 点头 0.500秒", exact: true });
    await motionBar.scrollIntoViewIfNeeded();
    const bar = await motionBar.boundingBox();
    assert.ok(bar);
    await page.mouse.move(bar.x + bar.width * 0.3, bar.y + bar.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(bar.x + bar.width * 0.3 + 45, bar.y + bar.height * 0.5, { steps: 8 });
    await page.mouse.up();
    check(
        await frame.evaluate(() => {
            const actor = window.__editorDebug.session.project.entities.find((entity) => entity.id === "legacy-child");
            return actor.worldActor.motions[2].start > 0.5 && actor.worldActor.motions[0].start === 0.25 && actor.worldActor.motions[1].start === 0.5;
        }),
        "真实时间线拖动原始动作，只移动所选层而不排序其他重叠层",
    );
    const movedMotion = frame.getByRole("button", { name: /^原始动作 点头 / });
    const handle = movedMotion.locator("[data-resize]");
    const handleBox = await handle.boundingBox();
    assert.ok(handleBox);
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(handleBox.x + handleBox.width / 2 + 25, handleBox.y + handleBox.height / 2, { steps: 8 });
    await page.mouse.up();
    check(
        await frame.evaluate(() => {
            const actor = window.__editorDebug.session.project.entities.find((entity) => entity.id === "legacy-child");
            return actor.worldActor.motions[2].duration > 2 && actor.worldActor.motions[0].duration === 2 && actor.worldActor.motions[1].duration === 2;
        }),
        "时间线时长手柄只调整所选动作，保留其余重叠层",
    );
    await frame.evaluate(() => window.__editorDebug.session.undo());
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities.find((entity) => entity.id === "legacy-child").worldActor.motions[2].duration === 2), "原始动作时长拖动可独立撤销");
    await frame.evaluate(() => window.__editorDebug.session.setInspectorTab("pose"));
    await frame.getByRole("combobox", { name: "世界人偶姿势", exact: true }).click();
    await frame.locator(".ant-select-dropdown:visible").getByText("双膝跪", { exact: true }).click();
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities.find((entity) => entity.id === "legacy-child").worldActor.pose === "kneel_double"), "人工姿势入口使用原始规范骨架而非简化关节配方");
    await frame.getByRole("combobox", { name: "规范骨骼", exact: true }).fill("头部");
    await frame.locator(".ant-select-dropdown:visible").getByText("头部", { exact: true }).click();
    const uuid = await frame.evaluate(() => window.__editorDebug.session.engineOrNull.models.get("legacy-child").uuid);
    const headX = frame.getByRole("spinbutton", { name: "规范骨骼旋转X", exact: true });
    await headX.fill("30");
    await headX.press("Enter");
    await frame.getByRole("button", { name: "录入骨骼关键帧", exact: true }).click();
    check(
        await frame.evaluate((uuid) => {
            const { session } = window.__editorDebug,
                root = session.engineOrNull.models.get("legacy-child"),
                track = session.project.entities.find((entity) => entity.id === "legacy-child").worldActor.skeletalAnimation.tracks.find((track) => track.id === "head");
            return root.uuid === uuid && track.keys.length === 1 && Math.abs(root.getObjectByName("head").quaternion.x - Math.sin(Math.PI / 12)) < 1e-8;
        }, uuid),
        "人工规范骨骼控件实际改变原始蒙皮并录帧，不重建模型",
    );
    const channels = await frame.evaluate(() => {
        const { session } = window.__editorDebug,
            engine = session.engineOrNull;
        const old = engine.time;
        engine.exporting = true;
        try {
            return ["pose", "clay", "normal", "depth"].map((mode) => {
                const source = engine.renderOutput(0.5, 256, 256, "program", { renderMode: mode }),
                    canvas = document.createElement("canvas");
                canvas.width = canvas.height = 256;
                const drawing = canvas.getContext("2d");
                drawing.drawImage(source, 0, 0);
                const pixels = drawing.getImageData(0, 0, 256, 256).data;
                let white = 0,
                    changed = 0;
                for (let i = 0; i < pixels.length; i += 4) {
                    if (pixels[i] > 220 && pixels[i + 1] > 220 && pixels[i + 2] > 220) white++;
                    if (pixels[i] !== pixels[0] || pixels[i + 1] !== pixels[1] || pixels[i + 2] !== pixels[2]) changed++;
                }
                return { mode, white, changed };
            });
        } finally {
            engine.exporting = false;
            engine.restorePreview(old);
        }
    });
    check(channels.find((item) => item.mode === "pose").white > 10 && channels.every((item) => item.changed > 10), "原始人偶实际进入姿态骨架、白模、法线和深度输出，通道不为空白");
    const proxyExcluded = await frame.evaluate(() => {
        const { session } = window.__editorDebug,
            engine = session.engineOrNull,
            time = engine.time;
        const render = () => {
            const source = engine.renderOutput(0.5, 256, 256, "program", { renderMode: "pose" }),
                canvas = document.createElement("canvas");
            canvas.width = canvas.height = 256;
            const drawing = canvas.getContext("2d");
            drawing.drawImage(source, 0, 0);
            const pixels = drawing.getImageData(0, 0, 256, 256).data;
            let hash = 0;
            for (const value of pixels) hash = (hash * 31 + value) >>> 0;
            return hash;
        };
        const proxies = session.project.entities.filter((entity) => entity.worldActor).map((entity) => engine.models.get(entity.id).getObjectByName("previs-mannequin-proxy")),
            positions = proxies.map((proxy) => proxy.position.clone());
        engine.exporting = true;
        try {
            const before = render();
            proxies.forEach((proxy) => (proxy.position.x += 1000));
            return before === render();
        } finally {
            proxies.forEach((proxy, index) => proxy.position.copy(positions[index]));
            engine.exporting = false;
            engine.restorePreview(time);
        }
    });
    check(proxyExcluded, "编辑用规范代理骨架不进入姿态输出，移动代理不改变实际骨架像素");
    if (liftMigration) {
        await frame.evaluate(() => {
            window.__editorDebug.session.selectEntity("legacy-child");
            window.__editorDebug.session.setInspectorTab("keys");
            window.__editorDebug.session.seek(1.5);
        });
        const before = await frame.evaluate(() => {
            const { session } = window.__editorDebug,
                root = session.engineOrNull.models.get("legacy-child");
            return { uuid: root.uuid, y: root.children[0].position.y };
        });
        const section = frame.getByRole("region", { name: "世界人偶离地轨道", exact: true });
        const height = section.getByRole("spinbutton", { name: "世界人偶离地高度", exact: true });
        await height.fill("1.2");
        await height.press("Enter");
        check(
            await frame.evaluate((before) => {
                const root = window.__editorDebug.session.engineOrNull.models.get("legacy-child");
                return root.uuid === before.uuid && Math.abs(root.children[0].position.y - before.y - 0.4) < 1e-7;
            }, before),
            "人工离地高度实际抬升原始蒙皮，不重建模型或改位置Y",
        );
        await frame.evaluate(() => window.__editorDebug.session.undo());
        check(await frame.evaluate(() => window.__editorDebug.session.project.entities.find((e) => e.id === "legacy-child").worldActor.lift.keys[1].value === 0.8), "离地高度编辑可独立撤销");
        await frame.evaluate(() => window.__editorDebug.session.redo());
        const laneKey = frame.getByRole("button", { name: "离地 · 1.50s · 1.200m", exact: true });
        await laneKey.scrollIntoViewIfNeeded();
        const box = await laneKey.boundingBox();
        assert.ok(box);
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 45, box.y + box.height / 2, { steps: 8 });
        await page.mouse.up();
        check(
            await frame.evaluate(() => {
                const entity = window.__editorDebug.session.project.entities.find((e) => e.id === "legacy-child");
                return entity.worldActor.lift.keys.find((k) => k.id === "path-b").time > 1.5 && entity.path.points[1].time === 1.5;
            }),
            "真实时间线可拖动单个离地帧，位置轨道保持独立",
        );
        await frame.evaluate(() => window.__editorDebug.session.undo());
        await page.screenshot({ path: artifact("-manual.png") });
    }
    let saved;
    for (let attempt = 0; attempt < 100; attempt++) {
        saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes[0];
        const actor = saved.directorDocument?.scenes[0].state.entities.find((entity) => entity.id === "legacy-child")?.worldActor;
        if (actor?.profile.headRatio === 1.4 && actor.skeletalAnimation.tracks.find((track) => track.id === "head").keys.length === 1) break;
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
    check(saved.directorDocument.scenes[0].state.entities.find((entity) => entity.id === "legacy-child").worldActor.profile.headRatio === 1.4, "原始体型、姿势和规范骨骼正式保存到画布宿主");
    const contract = artifact(`-${randomUUID()}.json`);
    writeFileSync(contract, JSON.stringify(saved));
    const go = spawnSync("go", ["test", "./internal/app", "-run", "^TestCloudAgentDirectorWorldActorRoundTrip$", "-count=1"], {
        cwd: resolve(import.meta.dirname, "../../backend"),
        env: { ...process.env, GOFLAGS: "-ldflags=-s", DIRECTOR_WORLD_ACTOR_CONTRACT_PATH: contract },
        encoding: "utf8",
        timeout: 180000,
    });
    assert.equal(go.status, 0, `${go.stdout}\n${go.stderr}\n${go.error ?? ""}`);
    const result = JSON.parse(readFileSync(contract + ".agent.json", "utf8"));
    check(await frame.evaluate((document) => window.__editorDebug.session.replaceSceneDocument(document, "接收正式Agent世界人偶续改"), migratePrevisDocument(result.scene)), "正式Agent存储写路径可接手人工体型、姿势及规范骨骼");
    check(
        await frame.evaluate((rotation) => {
            const { session } = window.__editorDebug;
            session.seek(1);
            const entity = session.project.entities.find((entity) => entity.id === "legacy-child"),
                root = session.engineOrNull.models.get(entity.id),
                bone = root.getObjectByName("leftShoulder");
            return (
                entity.worldActor.profile.headRatio === 1.4 &&
                entity.worldActor.profile.shoulderWidth === 1.25 &&
                entity.worldActor.profile.accessory === "crown" &&
                root.getObjectByName("DEF-head").scale.x === 1.4 &&
                bone.quaternion.toArray().every((value, index) => Math.abs(value - rotation[index]) < 1e-8)
            );
        }, result.rotation),
        "Agent局部修改保留人工头部比例，并实际驱动规范肩骨与配件",
    );
    for (let attempt = 0; attempt < 100; attempt++) {
        saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes[0];
        if (
            saved.directorDocument.scenes[0].state.entities
                .find((entity) => entity.id === "legacy-child")
                .worldActor.skeletalAnimation.tracks.find((track) => track.id === "leftShoulder")
                .keys.some((key) => key.id === "agent-shoulder")
        )
            break;
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
    frame = await open();
    check(
        await frame.evaluate(() => {
            const actor = window.__editorDebug.session.project.entities.find((entity) => entity.id === "legacy-child").worldActor;
            return actor.profile.headRatio === 1.4 && actor.profile.shoulderWidth === 1.25 && actor.skeletalAnimation.tracks.find((track) => track.id === "leftShoulder").keys.some((key) => key.id === "agent-shoulder");
        }),
        "刷新重开后保留原始体型和人工／Agent交替编辑的规范骨骼",
    );
    const restoredMotion = await frame.evaluate((bones) => {
        const { session } = window.__editorDebug;
        const actor = session.project.entities.find((entity) => entity.id === "legacy-child").worldActor;
        const samples = [0, 0.37, 0.8, 1.15, 2.3, 3, 0.8].map((time) => {
            session.seek(time);
            const root = session.engineOrNull.models.get("legacy-child");
            return { time, rotations: Object.fromEntries(bones.map((name) => [name, root.getObjectByName(name).quaternion.toArray()])), position: root.position.toArray(), quaternion: root.quaternion.toArray(), scale: root.scale.toArray() };
        });
        return { actor, samples, path: session.project.entities.find((entity) => entity.id === "legacy-child").path };
    }, PREVIS_MANNEQUIN_BONES);
    const restoredSource = {
        pose: restoredMotion.actor.pose,
        motions: restoredMotion.actor.motions,
        keyframes: pathMigration ? [0, 3].map((time, index) => ({ id: `agent-path-${index}`, time, easing: "linear", transform: { position: index === 0 ? [-1, 0.2, 0] : [1, 0.2, 0.5], rotation: [0, 0, 0], scale: [1, 1, 1] } })) : [],
        boneOverrides: Object.fromEntries(restoredMotion.actor.skeletalAnimation.tracks.filter((track) => track.override).map((track) => [track.id, track.override])),
        boneTracks: restoredMotion.actor.skeletalAnimation.tracks.map((track) => ({ bone: track.id, keyframes: track.keys.map((key) => ({ ...key, easing: key.easing === "hold" ? "step" : key.easing })) })),
    };
    check(
        restoredSource.motions.length === 4 &&
            restoredSource.motions[2].intensity === 1.5 &&
            restoredSource.motions[3].id === "agent-wave" &&
            restoredMotion.samples.every(({ time, rotations }) => {
                const expected = evaluatePrevisActorPose(restoredSource, time, liftMigration ? worldActorLocomotion(restoredMotion.path, time, actorLiftAt(restoredMotion.actor.lift, time)) : undefined);
                return PREVIS_MANNEQUIN_BONES.every((bone) => Math.abs(rotations[bone].reduce((sum, value, index) => sum + value * expected.rotations[bone][index], 0)) > 1 - 1e-8);
            }),
        "人工与Agent交替添加的四个动作保存重开后保留顺序、幅度及实际19骨骼混合",
    );
    if (pathMigration)
        check(
            restoredMotion.samples.every((sample) => {
                const expected = interpolatePrevisTransform(restoredSource.keyframes[0].transform, restoredSource.keyframes, sample.time);
                const original = interpolatePrevisTransform(scene.objects[0].transform, scene.objects[0].keyframes, sample.time);
                return (
                    expected.position.every((value, index) => Math.abs(value - sample.position[index]) < 1e-8) &&
                    original.scale.every((value, index) => Math.abs(value - sample.scale[index]) < 1e-8) &&
                    Math.abs(new Quaternion().setFromEuler(new Euler(...original.rotation)).dot(new Quaternion(...sample.quaternion))) > 1 - 1e-8
                );
            }),
            "Agent替换的位置走位在刷新后实际驱动模型，并保留原来的独立朝向和缩放",
        );
    if (liftMigration)
        check(
            restoredMotion.actor.lift.keys.some((key) => key.id === "agent-lift" && key.value === 2) && restoredMotion.actor.lift.keys.some((key) => key.id === "path-b" && key.value === 1.2),
            "保存重开保留人工高度与Agent离地帧，实际骨骼按同一离地轨道采样",
        );
    const memory = await frame.evaluate(async () => {
        const { session } = window.__editorDebug,
            engine = session.engineOrNull;
        const read = () => ({ editor: { ...engine.editorRenderer.info.memory }, shot: { ...engine.shotRenderer.info.memory }, children: engine.scene.children.length });
        const renderBoth = () => {
            const time = engine.time;
            engine.exporting = true;
            try {
                engine.renderOutput(time, 256, 256, "program");
            } finally {
                engine.exporting = false;
                engine.restorePreview(time);
            }
            engine.render();
        };
        const cold = read();
        renderBoth();
        const before = read();
        for (let i = 0; i < 6; i++) {
            session.change(() => {
                const actor = session.project.entities.find((entity) => entity.id === "legacy-child").worldActor;
                actor.profile.headRatio = i % 2 ? 1.4 : 1.2;
            });
            renderBoth();
            // 每次实际编辑后让宿主处理保存与回执，避免测试长循环阻塞整个页面。
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        for (let i = 0; i < 50; i++) {
            session.seek((i % 17) * 0.2);
            renderBoth();
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        const timings = [];
        for (let i = 0; i < 100; i++) {
            const start = performance.now();
            engine.sample((i % 17) * 0.2);
            timings.push(performance.now() - start);
        }
        timings.sort((a, b) => a - b);
        renderBoth();
        return { cold, before, after: read(), regenerations: 6, samples: 50, sampling: { scope: "3 actors and current scene,100 samples;excludes rendering", p50Ms: timings[49], p95Ms: timings[94] } };
    });
    writeFileSync(artifact("-memory.json"), JSON.stringify(memory, null, 2));
    check(JSON.stringify(memory.before) === JSON.stringify(memory.after), "六次体型重建与50次跳播后双视口几何、纹理及场景节点计数稳定");
    await frame.waitForFunction(
        () => {
            const state = window.__editorDebug.store.getState();
            return state.hostSavePhase === "saved" && state.hostSaveRevision >= state.revision;
        },
        undefined,
        { timeout: 60000 },
    );
    check(
        await frame.evaluate(() => {
            const state = window.__editorDebug.store.getState();
            return state.hostSavePhase === "saved" && state.hostSaveRevision >= state.revision;
        }),
        "连续重建与跳播结束后宿主保存队列恢复为服务端已保存",
    );
    check(errors.length === 0, `原始人偶迁移无未捕获异常：${errors.join("；")}`);
    await frame.evaluate(() => {
        window.__editorDebug.session.selectEntity("legacy-child");
        window.__editorDebug.session.setInspectorTab("base");
    });
    await page.screenshot({ path: artifact(".png") });
    writeFileSync(artifact("-result.json"), JSON.stringify({ canvasId, pathMigration, results, poses, layered, restoredMotion, channels, memory }, null, 2));
    console.log(`世界人偶验收通过：${results.length}项`);
} catch (error) {
    const active = page.frames().find((frame) => frame.url().includes("director-desk.html"));
    const saveState = active
        ? await active
              .evaluate(() => {
                  const state = window.__editorDebug?.store.getState();
                  return state && { revision: state.revision, hostSaveRevision: state.hostSaveRevision, phase: state.hostSavePhase, message: state.hostSaveMessage, busy: state.busy, playing: state.playing };
              })
              .catch(() => null)
        : null;
    writeFileSync(artifact("-failure.json"), JSON.stringify({ error: String(error), saveState, saveResponses }, null, 2));
    await page.screenshot({ path: artifact("-failure.png") });
    throw error;
} finally {
    await browser.close();
}
