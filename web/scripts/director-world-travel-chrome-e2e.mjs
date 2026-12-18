/** 真实画布迁入八种位移，并核对蒙皮、人工高度、保存重开和资源释放。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Group, Vector3, Quaternion } from "three";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { createPrevisActor, interpolatePrevisTransform } from "../src/lib/canvas/previs/previs-scene.ts";
import { PREVIS_TRAVEL_STYLES, applyPrevisActorTravel } from "../src/lib/canvas/previs/previs-travel.ts";
import { evaluatePrevisActorPose } from "../src/lib/canvas/previs/previs-motion.ts";
import { buildPrevisMannequin } from "../src/lib/canvas/previs/previs-mannequin.ts";
import { resolvePrevisMannequinProfile } from "../src/lib/canvas/previs/previs-mannequin-profile.ts";
import { migratePrevisDocument } from "../director-desk/src/integration/previs-document.ts";
import { exerciseTravelTimeline } from "./director-travel-timeline-steps.mjs";
import { exerciseActorTravel } from "./director-actor-travel-steps.mjs";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname));
const withTimeline = process.env.DIRECTOR_TRAVEL_TIMELINE === "1";
const withActorTravel = process.env.DIRECTOR_ACTOR_TRAVEL === "1";
const withAgent = process.env.DIRECTOR_TRAVEL_AGENT === "1" || withTimeline;
const out = resolve(`../.local/cache/verify/director-v3/${withActorTravel ? "world-actor-travel" : withTimeline ? "world-travel-timeline" : withAgent ? "world-travel-agent" : "world-travel"}`);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const errors = [],
    checks = [];
page.on("pageerror", (e) => errors.push(e.message));
const check = (value, label) => {
    assert.ok(value, label);
    checks.push(label);
    console.log(`PASS ${label}`);
};
const api = async (method, path, data) => {
    const response = await page.request.fetch(`${origin}/api${path}`, { method, data });
    const body = await response.json();
    assert.ok(response.ok() && body.code === 0, body.msg);
    return body.data;
};
let frame;
const flightTime = () =>
    frame.evaluate(() => {
        const actor = window.__editorDebug.session.project.entities.find((e) => e.id === "travel-sword_fly"),
            travel = actor.worldActor.travels[0];
        const source = travel.start + travel.duration / 2;
        const section = actor.path?.sections?.find((section) => source >= section.from && source <= section.to);
        return section ? section.start + ((source - section.from) / (section.to - section.from)) * (section.end - section.start) : source;
    });
try {
    if (withAgent || withActorTravel) {
        const { skill } = await api("GET", "/skills/yingce-short-drama-workflow");
        check(skill.instruction.includes("director_travel_add/update/remove") && skill.instruction.includes("travelHeight=0..1000") && skill.instruction.includes("path.points/sections"), "运行中后端的内置skill已同步原生位移工具、独立高度及源时间合同");
        if (withTimeline) check(skill.instruction.includes("拖动及两端裁剪换算回共享源段") && skill.instruction.includes("Esc取消手势"), "运行中内置skill已同步位移时间线与取消合同");
        if (withActorTravel) check(skill.instruction.includes("actor_travel") && skill.instruction.includes("替换区间内源点与重叠姿态"), "运行中内置skill已公布A→B源时间与区间替换合同");
    }
    const scene = createPrevisReproScene();
    scene.shots.push({ ...scene.shots[0], id: "independent-travel-shot" });
    scene.objects = PREVIS_TRAVEL_STYLES.map((style, index) => {
        const actor = createPrevisActor();
        actor.id = `travel-${style.value}`;
        actor.name = style.label;
        actor.archetype = "child";
        actor.actorProfile = resolvePrevisMannequinProfile("child");
        actor.transform.position = [(index - 3.5) * 3, 0, 0];
        return applyPrevisActorTravel(actor, { to: [actor.transform.position[0], 0, 6], start: 0.25, duration: 2.5, style: style.value });
    });
    const bytes = readFileSync(resolve("public/previs/mannequin.glb"));
    const template = (await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), "")).scene;
    const expected = [];
    for (const actor of scene.objects) {
        const model = buildPrevisMannequin({ template, archetype: actor.archetype, profile: resolvePrevisMannequinProfile(actor.archetype, actor.actorProfile), color: actor.color, castShadow: true, receiveShadow: true });
        const outer = new Group();
        outer.add(model.root);
        for (const time of [0, 0.25, 0.875, 1.5, 2.749, 2.751, 3.2, 1.5, 0]) {
            const transform = interpolatePrevisTransform(actor.transform, actor.keyframes, time);
            outer.position.fromArray(transform.position);
            outer.rotation.set(...transform.rotation);
            outer.scale.fromArray(transform.scale);
            model.applyPose(evaluatePrevisActorPose(actor, time));
            outer.updateMatrixWorld(true);
            expected.push({ id: actor.id, time, joints: Object.values(model.joints).map((joint) => ({ name: joint.name, position: joint.getWorldPosition(new Vector3()).toArray(), rotation: joint.getWorldQuaternion(new Quaternion()).toArray() })) });
        }
        model.dispose();
    }
    const canvasId = `director-world-travel-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "八种位移迁移验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "travel-shot",
                    type: "video",
                    title: "位移验收",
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
        frame = page.frames().find((f) => f.url().includes("director-desk.html"));
        await frame.waitForFunction(() => window.__editorDebug?.store.getState().engineReady, undefined, { timeout: 60000 });
    };
    await open();
    const differences = await frame.evaluate((expected) => {
        const { session } = window.__editorDebug;
        const failures = [];
        for (const sample of expected) {
            session.seek(sample.time);
            const root = session.engineOrNull.models.get(sample.id);
            root.updateMatrixWorld(true);
            for (const joint of sample.joints) {
                const actual = root.getObjectByName(joint.name);
                const position = actual.getWorldPosition(actual.position.clone());
                const rotation = actual.getWorldQuaternion(actual.quaternion.clone());
                const error = Math.hypot(position.x - joint.position[0], position.y - joint.position[1], position.z - joint.position[2]);
                const dot = Math.abs(rotation.x * joint.rotation[0] + rotation.y * joint.rotation[1] + rotation.z * joint.rotation[2] + rotation.w * joint.rotation[3]);
                if (error > 1e-6 || Math.abs(1 - dot) > 1e-6) failures.push({ id: sample.id, time: sample.time, bone: joint.name, error, dot });
            }
        }
        return failures;
    }, expected);
    writeFileSync(resolve(out, "skin-differences.json"), JSON.stringify(differences, null, 2));
    check(differences.length === 0, "真实画布八种位移、九次正反跳播的19根可见蒙皮关节保持原姿态");
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("travel-sword_fly");
        session.seek(1.5);
        session.focusSelected();
        session.setInspectorTab("actions");
    });
    const section = frame.getByRole("region", { name: "世界人偶特殊位移", exact: true });
    await section.scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(out, "01-sword.png") });
    const before = await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        const root = session.engineOrNull.models.get("travel-sword_fly");
        return { root: root.uuid, sword: root.getObjectByName("previs-flying-sword").uuid };
    });
    const height = section.getByRole("spinbutton", { name: "位移离地高度", exact: true });
    await height.fill("4");
    await height.press("Enter");
    check(
        await frame.evaluate((before) => {
            const { session } = window.__editorDebug;
            const actor = session.project.entities.find((e) => e.id === "travel-sword_fly");
            const root = session.engineOrNull.models.get(actor.id);
            return actor.worldActor.travels[0].height === 4 && root.uuid === before.root && root.getObjectByName("previs-flying-sword").uuid === before.sword;
        }, before),
        "人工修改御剑高度保持原蒙皮与飞剑实例",
    );
    await frame.evaluate(() => window.__editorDebug.session.focusSelected());
    await page.screenshot({ path: resolve(out, "02-height-edited.png") });
    const pathBefore = await frame.evaluate(() => JSON.stringify(window.__editorDebug.session.project.entities.find((e) => e.id === "travel-sword_fly").path));
    await section.getByRole("button", { name: "删除位移姿态", exact: true }).click();
    check(
        await frame.evaluate((pathBefore) => {
            const { session } = window.__editorDebug,
                actor = session.project.entities.find((e) => e.id === "travel-sword_fly");
            return actor.worldActor.travels.length === 0 && JSON.stringify(actor.path) === pathBefore && !session.engineOrNull.models.get(actor.id).getObjectByName("previs-flying-sword").visible;
        }, pathBefore),
        "人工删除位移姿态隐藏飞剑，保留原走位路径",
    );
    await section.getByRole("button", { name: "为当前路径添加位移姿态", exact: true }).click();
    check(
        await frame.evaluate((pathBefore) => {
            const actor = window.__editorDebug.session.project.entities.find((e) => e.id === "travel-sword_fly");
            return actor.worldActor.travels.length === 1 && actor.worldActor.travels[0].style === "fly" && JSON.stringify(actor.path) === pathBefore;
        }, pathBefore),
        "人工为已有路径添加飞行姿态，不重写位置曲线",
    );
    await frame.evaluate(() => {
        window.__editorDebug.session.undo();
        window.__editorDebug.session.undo();
    });
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug,
                actor = session.project.entities.find((e) => e.id === "travel-sword_fly");
            return actor.worldActor.travels[0].style === "sword_fly" && actor.worldActor.travels[0].height === 4 && session.engineOrNull.models.get(actor.id).getObjectByName("previs-flying-sword").visible;
        }),
        "撤销添加及删除恢复原御剑段与人工高度",
    );
    if (withTimeline) await exerciseTravelTimeline({ page, frame, check, out });
    await frame.waitForFunction(
        () => {
            const s = window.__editorDebug.store.getState();
            return s.hostSavePhase === "saved" && s.hostSaveRevision >= s.revision;
        },
        undefined,
        { timeout: 60000 },
    );
    const saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes[0];
    const entity = saved.directorDocument.scenes[0].state.entities.find((e) => e.id === "travel-sword_fly");
    check(entity.worldActor.travels[0].height === 4 && entity.previs.extra.travels === undefined, "服务端只保存一份权威位移，人工高度已落库");
    let expectedHeight = 4;
    if (withAgent) {
        const contract = resolve(out, `handoff-${randomUUID()}.json`);
        writeFileSync(contract, JSON.stringify(saved));
        const go = spawnSync("go", ["test", "./internal/app", "-run", "^TestCloudAgentDirectorTravelPoseRoundTrip$", "-count=1"], {
            cwd: resolve(import.meta.dirname, "../../backend"),
            env: { ...process.env, GOFLAGS: "-ldflags=-s", DIRECTOR_WORLD_TRAVEL_CONTRACT_PATH: contract },
            encoding: "utf8",
            timeout: 180000,
        });
        assert.equal(go.status, 0, `${go.stdout}\n${go.stderr}`);
        const received = JSON.parse(readFileSync(contract + ".agent.json", "utf8"));
        check(await frame.evaluate((document) => window.__editorDebug.session.replaceSceneDocument(document, "Agent接手位移姿态"), migratePrevisDocument(received)), "正式Agent工具接手人工位移，保护其他轨道、戏段、过期快照及失败批次原子性");
        await frame.waitForFunction(() => window.__editorDebug.store.getState().engineReady);
        await frame.evaluate(
            (time) => {
                const { session } = window.__editorDebug;
                session.selectEntity("travel-sword_fly");
                session.seek(time);
                session.focusSelected();
                session.setInspectorTab("actions");
            },
            await flightTime(),
        );
        check(
            await frame.evaluate(() => {
                const { session } = window.__editorDebug,
                    actor = session.project.entities.find((e) => e.id === "travel-sword_fly"),
                    walk = session.project.entities.find((e) => e.id === "travel-walk");
                const sword = session.engineOrNull.models.get(actor.id).getObjectByName("previs-flying-sword");
                return actor.worldActor.travels[0].height === 6 && sword.visible && Math.abs(sword.position.y - 5.98) < 1e-7 && walk.worldActor.travels[0].id === "agent-floating" && walk.worldActor.travels[0].style === "float";
            }),
            "Agent修改御剑高度与新增悬浮姿态进入实际模型",
        );
        await page.screenshot({ path: resolve(out, "03-agent-height.png") });
        await height.fill("7");
        await height.press("Enter");
        check(await frame.evaluate(() => window.__editorDebug.session.project.entities.find((e) => e.id === "travel-sword_fly").worldActor.travels[0].height === 7), "人工可在Agent修改后继续编辑位移高度");
        await frame.evaluate(() => window.__editorDebug.session.focusSelected());
        await page.screenshot({ path: resolve(out, "04-manual-after-agent.png") });
        await frame.waitForFunction(
            () => {
                const s = window.__editorDebug.store.getState();
                return s.hostSavePhase === "saved" && s.hostSaveRevision >= s.revision;
            },
            undefined,
            { timeout: 60000 },
        );
        expectedHeight = 7;
    }
    if (withActorTravel) expectedHeight = await exerciseActorTravel({ page, frame, api, canvasId, check, out });
    await open();
    check(await frame.evaluate((expected) => window.__editorDebug.session.project.entities.find((e) => e.id === "travel-sword_fly").worldActor.travels[0].height === expected, expectedHeight), "重开导演台恢复御剑高度");
    const memory = await frame.evaluate(
        (activeTime) => {
            const { session } = window.__editorDebug,
                engine = session.engineOrNull;
            const read = () => ({ geometry: engine.editorRenderer.info.memory.geometries, textures: engine.editorRenderer.info.memory.textures, nodes: engine.scene.getObjectByName("previs-flying-sword")?.children.length });
            session.seek(activeTime);
            engine.render(true);
            const before = read();
            for (let i = 0; i < 50; i++) {
                session.seek(i % 2 ? activeTime : 0);
                engine.render(true);
            }
            const after = read();
            return { before, after };
        },
        await flightTime(),
    );
    check(JSON.stringify(memory.before) === JSON.stringify(memory.after), "50次飞行起落跳播后实际渲染几何与纹理计数稳定");
    check(errors.length === 0, "真实画布位移验收无未捕获异常");
    writeFileSync(resolve(out, "result.json"), JSON.stringify({ canvasId, checks, memory, errors }, null, 2));
} catch (error) {
    await page.screenshot({ path: resolve(out, "failure.png") });
    throw error;
} finally {
    await browser.close();
}
