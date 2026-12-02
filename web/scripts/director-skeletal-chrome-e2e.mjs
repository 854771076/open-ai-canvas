/** 真实画布、蒙皮文件、人工骨骼编辑与正式Agent工具的交接验收。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { directorAnimatedModelBytes } from "../test/fixtures/director-animated-model.ts";
import { migratePrevisDocument } from "../director-desk/src/integration/previs-document.ts";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((path) => path && existsSync(path));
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
try {
    const uploaded = await page.request.post(`${origin}/api/resources`, { multipart: { kind: "file", file: { name: "director-skeletal.glb", mimeType: "model/gltf-binary", buffer: Buffer.from(directorAnimatedModelBytes(true)) } } });
    const body = await uploaded.json();
    assert.ok(uploaded.ok() && body.code === 0, body.msg);
    const scene = createPrevisReproScene();
    scene.shots[0].duration = 6;
    Object.assign(scene.objects[0], {
        kind: "model",
        primitive: undefined,
        storageKey: `resource:${body.data.resource.id}`,
        pose: "sit",
        rig: { status: "ready", boneMap: { leftUpperArm: "ArmActual" }, animationNames: ["Actual animation"] },
        boneOverrides: { leftUpperArm: [0, 0, 0, 1] },
        boneTracks: [
            {
                bone: "leftUpperArm",
                keyframes: [
                    { id: "bone-a", time: 0, rotation: [0, 0, Math.sin(0.05), Math.cos(0.05)], easing: "smooth" },
                    { id: "bone-b", time: 2, rotation: [0, 0, Math.sin(0.55), Math.cos(0.55)] },
                ],
            },
        ],
        motionClips: [{ id: "file-motion", name: "文件动作", sourceAnimation: "Actual animation", start: 0, duration: 2, playbackRate: 1, loop: true }],
        activeMotionClipId: "file-motion",
    });
    scene.shots.push({ ...scene.shots[0], id: "independent", duration: 3 });
    const canvasId = `director-skeletal-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "骨骼迁移验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "skeleton-shot",
                    type: "video",
                    title: "骨骼文件",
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
        await frame.waitForFunction(() => window.__editorDebug?.session.project.entities.find((item) => item.id === "repro-box-1")?.external?.skeletalAnimation, undefined, { timeout: 60000 });
        return frame;
    };
    let frame = await open();
    const samples = await frame.evaluate(() =>
        [0, 0.25, 0.75, 1, 1.7, 2, 2.5, 5, 0.5].map((time) => {
            const { session } = window.__editorDebug;
            session.seek(time);
            const root = session.engineOrNull.models.get("repro-box-1"),
                bone = root.getObjectByName("ArmActual");
            let skin = false;
            root.traverse((node) => {
                if (node.isSkinnedMesh && node.skeleton.bones.includes(bone)) skin = true;
            });
            return { time, rotation: bone.quaternion.toArray(), x: bone.position.x, bone: bone.isBone, skin };
        }),
    );
    check(
        samples.every(({ time, rotation, x, bone, skin }) => {
            const t = Math.min(time / 2, 1),
                angle = 0.1 + t * t * (3 - 2 * t);
            return bone && skin && Math.abs(rotation[2] - Math.sin(angle / 2)) < 1e-8 && Math.abs(rotation[3] - Math.cos(angle / 2)) < 1e-8 && Math.abs(x - (time % 2)) < 1e-8;
        }),
        "实际蒙皮骨骼保留短弧缓动、源文件位移和随机跳播",
    );
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("repro-box-1");
        session.setInspectorTab("pose");
        session.seek(1);
    });
    const uuid = await frame.evaluate(() => window.__editorDebug.session.engineOrNull.models.get("repro-box-1").uuid);
    const z = frame.getByRole("spinbutton", { name: "文件骨骼旋转Z", exact: true });
    await z.fill("45");
    await z.press("Enter");
    check(
        await frame.evaluate((uuid) => {
            const { session } = window.__editorDebug,
                root = session.engineOrNull.models.get("repro-box-1"),
                track = session.project.entities[0].external.skeletalAnimation.tracks[0];
            return root.uuid === uuid && track.keys.length === 3 && Math.abs(root.getObjectByName("ArmActual").quaternion.z - Math.sin(Math.PI / 8)) < 1e-8;
        }, uuid),
        "人工播放头改角度录入原始骨骼帧，实际生效且不重建模型",
    );
    await frame.evaluate(() => window.__editorDebug.session.undo());
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities[0].external.skeletalAnimation.tracks[0].keys.length === 2), "骨骼编辑可独立撤销");
    await frame.evaluate(() => window.__editorDebug.session.redo());
    await frame.getByRole("button", { name: "冻结当前骨骼", exact: true }).click();
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug,
                track = session.project.entities[0].external.skeletalAnimation.tracks[0];
            session.seek(2);
            return track.keys.length === 0 && Math.abs(session.engineOrNull.models.get("repro-box-1").getObjectByName("ArmActual").quaternion.z - Math.sin(Math.PI / 8)) < 1e-8;
        }),
        "冻结实际姿态后跳播保持骨骼覆盖，文件位移继续播放",
    );
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.undo();
        session.seek(1.5);
    });
    await frame.getByRole("button", { name: "录入骨骼关键帧", exact: true }).click();
    const keytime = frame.getByRole("spinbutton", { name: "文件骨骼帧时间", exact: true });
    await keytime.fill("1.4");
    await keytime.press("Enter");
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities[0].external.skeletalAnimation.tracks[0].keys.some((key) => key.time === 1.4)), "人工录帧并编辑时间，保留原有骨骼身份");
    await frame.getByRole("button", { name: "删除所选骨骼帧", exact: true }).click();
    const toggle = frame.getByRole("button", { name: "动画时间轴", exact: true });
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
    const lane = frame.getByLabel("骨骼 · 左上臂轨道", { exact: true });
    await lane.scrollIntoViewIfNeeded();
    const timing = await frame.evaluate(() => window.__editorDebug.session.project.entities[0].external.skeletalAnimation.tracks[0].keys.map((key) => ({ id: key.id, time: key.time })));
    const laneBox = await lane.boundingBox();
    assert.ok(laneBox);
    await page.mouse.move(laneBox.x + Math.max(15, laneBox.width * 0.4), laneBox.y + 2);
    await page.mouse.down();
    await page.mouse.move(laneBox.x + Math.max(15, laneBox.width * 0.4) + 30, laneBox.y + 2, { steps: 5 });
    await page.mouse.up();
    check(
        await frame.evaluate((before) => {
            const keys = window.__editorDebug.session.project.entities[0].external.skeletalAnimation.tracks[0].keys;
            return keys.every((key, index) => key.id === before[index].id && key.time > before[index].time);
        }, timing),
        "骨骼时间线可真实拖动整轨并保留所有帧身份",
    );
    await frame.evaluate(() => window.__editorDebug.session.undo());
    await frame.getByRole("button", { name: "骨骼 · 左上臂 · 0.000s", exact: true }).click();
    await frame.getByRole("spinbutton", { name: "文件骨骼帧时间", exact: true }).waitFor();
    check(Number(await frame.getByRole("spinbutton", { name: "文件骨骼帧时间", exact: true }).inputValue()) === 0, "点击骨骼时间线帧定位姿态页及对应帧");
    const middle = frame.getByRole("button", { name: "骨骼 · 左上臂 · 1.000s", exact: true });
    await middle.scrollIntoViewIfNeeded();
    const middleBox = await middle.boundingBox();
    assert.ok(middleBox);
    await page.mouse.move(middleBox.x + middleBox.width / 2, middleBox.y + middleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(middleBox.x + middleBox.width / 2 + 15, middleBox.y + middleBox.height / 2, { steps: 5 });
    await page.mouse.up();
    check(
        await frame.evaluate((before) => {
            const keys = window.__editorDebug.session.project.entities[0].external.skeletalAnimation.tracks[0].keys;
            return keys[0].time === before[0].time && keys[2].time === before[2].time && keys[1].id === before[1].id && keys[1].time > before[1].time && keys[1].time < keys[2].time;
        }, timing),
        "骨骼时间线单帧拖动保留身份和相邻帧",
    );
    await frame.evaluate(() => window.__editorDebug.session.undo());
    await frame.getByRole("button", { name: "骨骼 · 左上臂 · 0.000s", exact: true }).click();
    const stage = frame.locator(".viewport__panel--stage canvas").first();
    await stage.focus();
    await stage.press("Delete");
    await stage.press("Delete");
    check((await frame.evaluate(() => !!window.__editorDebug.session.project.entities.find((entity) => entity.id === "repro-box-1"))) && (await frame.getByRole("dialog").count()) === 0, "骨骼帧选择后连续Delete不误删整个模型");
    let saved;
    for (let attempt = 0; attempt < 100; attempt++) {
        saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes[0];
        if (saved.directorDocument?.scenes[0].state.entities[0].external?.skeletalAnimation?.tracks[0].keys.length === 3) break;
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
    check(
        saved.directorDocument.scenes[0].state.entities[0].external.skeletalAnimation.tracks[0].keys.length === 3 && !saved.objects[0].boneTracks?.length && !saved.objects[0].boneOverrides && !saved.objects[0].rig,
        "宿主保存权威骨骼轨道，不保留第二份旧骨骼主数据",
    );
    const contract = resolve(artifacts, `skeletal-${randomUUID()}.json`);
    writeFileSync(contract, JSON.stringify(saved));
    const agent = spawnSync("go", ["test", "./internal/app", "-run", "^TestCloudAgentDirectorSkeletalRoundTrip$", "-count=1"], {
        cwd: resolve(import.meta.dirname, "../../backend"),
        env: { ...process.env, GOFLAGS: "-ldflags=-s", DIRECTOR_SKELETAL_CONTRACT_PATH: contract },
        encoding: "utf8",
        timeout: 180000,
    });
    assert.equal(agent.status, 0, `${agent.stdout}\n${agent.stderr}\n${agent.error ?? ""}`);
    const result = JSON.parse(readFileSync(contract + ".agent.json", "utf8"));
    check(await frame.evaluate((document) => window.__editorDebug.session.replaceSceneDocument(document, "接收正式Agent骨骼编排"), migratePrevisDocument(result.scene)), "正式存储工具可接手人工骨骼关键帧");
    check(
        await frame.evaluate((rotation) => {
            const { session } = window.__editorDebug;
            session.seek(1.5);
            const bone = session.engineOrNull.models.get("repro-box-1").getObjectByName("ArmActual");
            return bone.quaternion.toArray().every((value, index) => Math.abs(value - rotation[index]) < 1e-8);
        }, result.rotation),
        "正式Agent局部弧度在真实蒙皮骨骼上得到相同四元数",
    );
    for (let attempt = 0; attempt < 100; attempt++) {
        saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes[0];
        if (saved.directorDocument.scenes[0].state.entities[0].external.skeletalAnimation.tracks[0].keys.some((key) => key.id === "agent-bone")) break;
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
    frame = await open();
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities[0].external.skeletalAnimation.tracks[0].keys.some((key) => key.id === "agent-bone")), "刷新重开保留人工与Agent骨骼编辑及源文件绑定");
    const memory = await frame.evaluate(() => {
        const { session } = window.__editorDebug,
            engine = session.engineOrNull;
        const read = () => [engine.editorRenderer.info.memory.geometries, engine.editorRenderer.info.memory.textures];
        engine.render();
        const before = read();
        for (let i = 0; i < 50; i++) {
            session.seek((i % 19) * 0.19);
            engine.render();
        }
        return { before, after: read() };
    });
    check(JSON.stringify(memory.before) === JSON.stringify(memory.after), "50次蒙皮动画跳播后几何与纹理计数稳定");
    check(errors.length === 0, `骨骼迁移无未捕获异常：${errors.join("；")}`);
    await frame.evaluate(() => {
        window.__editorDebug.session.selectEntity("repro-box-1");
        window.__editorDebug.session.setInspectorTab("pose");
    });
    await page.screenshot({ path: resolve(artifacts, "skeletal.png") });
    writeFileSync(resolve(artifacts, "skeletal-result.json"), JSON.stringify({ canvasId, results, samples, memory }, null, 2));
    console.log(`骨骼验收通过：${results.length}项`);
} catch (error) {
    await page.screenshot({ path: resolve(artifacts, "skeletal-failure.png") });
    throw error;
} finally {
    await browser.close();
}
