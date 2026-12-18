/** 正式画布中的文件动画迁移、实际节点求值、人工编辑和服务端保存验收。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { migratePrevisDocument } from "../director-desk/src/integration/previs-document.ts";
import { directorAnimatedModelBytes } from "../test/fixtures/director-animated-model.ts";

const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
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
const check = (value, label) => {
    assert.ok(value, label);
    results.push(label);
    console.log(`PASS ${label}`);
};
const api = async (method, path, data) => {
    const response = await page.request.fetch(`${origin}/api${path}`, { method, data }),
        body = await response.json();
    assert.ok(response.ok() && body.code === 0, `${path}: ${body.msg}`);
    return body.data;
};
try {
    const upload = await page.request.post(`${origin}/api/resources`, { multipart: { kind: "file", file: { name: "director-animated-model.glb", mimeType: "model/gltf-binary", buffer: Buffer.from(directorAnimatedModelBytes()) } } });
    const uploaded = await upload.json();
    assert.ok(upload.ok() && uploaded.code === 0, uploaded.msg);
    const resourceId = uploaded.data.resource.id;
    const scene = createPrevisReproScene();
    scene.shots[0].duration = 6;
    for (const [index, object] of scene.objects.entries())
        Object.assign(object, {
            kind: "model",
            primitive: undefined,
            name: ["循环模型", "非循环模型", "长周期模型"][index],
            storageKey: `resource:${resourceId}`,
            url: `/api/resources/${resourceId}/file`,
            mimeType: "model/gltf-binary",
            motionClips: [{ id: `file-motion-${index}`, name: "原有摆动", sourceAnimation: "Actual animation", start: 0.5, duration: index === 2 ? 3 : 1.3, playbackRate: 1.4, loop: index !== 1 }],
            activeMotionClipId: `file-motion-${index}`,
        });
    scene.shots.push({ ...scene.shots[0], id: "independent", name: "独立镜头", duration: 3 });
    const canvasId = `director-native-motion-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "文件动画迁移验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "native-motion-shot",
                    type: "video",
                    title: "模型文件动画",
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
        await frame.waitForFunction(() => window.__editorDebug?.session.project.entities.filter((item) => item.external).length === 3, undefined, { timeout: 60000 });
        return frame;
    };
    let frame = await open();
    const samples = scene.objects.flatMap((object, index) =>
        [0, 0.25, 0.5, 0.51, 1, 1.428571, 1.9, 2, 2.7, 3, 4, 4.9, scene.shots[0].duration, 1].map((time) => {
            const source = Math.max(0, time - 0.5) * 1.4,
                period = index === 2 ? 3 : 1.3,
                local = index === 1 ? source : source % period;
            return { id: object.id, time, x: index === 1 ? (local >= 2 ? 0 : local) : local % 2 };
        }),
    );
    const sampled = await frame.evaluate(
        (samples) =>
            samples.map((sample) => {
                const { session } = window.__editorDebug;
                session.seek(sample.time);
                return session.engineOrNull.models.get(sample.id).getObjectByName("AnimatedPart").position.x;
            }),
        samples,
    );
    const sampleErrors = sampled.map((value, index) => Math.abs(value - samples[index].x));
    writeFileSync(
        resolve(artifacts, "native-motion-samples.json"),
        JSON.stringify(
            samples.map((sample, index) => ({ ...sample, actual: sampled[index], error: sampleErrors[index] })),
            null,
            2,
        ),
    );
    check(
        sampleErrors.every((error) => error < 1e-7),
        "42个实际GLB节点样本保留起播等待、倍率、短／长循环周期、结束恢复与随机跳播",
    );
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities.every((item) => !item.external || item.clips[0].native.name === "Actual animation")), "文件动画按第二个真实源名称绑定，未猜用目录首项");
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("repro-box-1");
        session.setInspectorTab("actions");
        session.seek(2.1);
    });
    const original = await frame.evaluate(() => window.__editorDebug.session.engineOrNull.models.get("repro-box-1").uuid);
    const period = frame.getByRole("spinbutton", { name: "文件动画循环周期", exact: true });
    await period.fill("2.2");
    await period.press("Enter");
    check(
        await frame.evaluate((uuid) => {
            const { session } = window.__editorDebug,
                entity = session.project.entities.find((item) => item.id === "repro-box-1");
            return entity.clips[0].native.loopDuration === 2.2 && session.engineOrNull.models.get(entity.id).uuid === uuid && Math.abs(session.engineOrNull.models.get(entity.id).getObjectByName("AnimatedPart").position.x - 0.04) < 1e-7;
        }, original),
        "人工周期控件实际改变动画相位且不重建模型实例",
    );
    await frame.evaluate(() => window.__editorDebug.session.undo());
    check(await frame.evaluate(() => window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1").clips[0].native.loopDuration === 1.3), "文件动画参数编辑可独立撤销");
    await frame.evaluate(() => window.__editorDebug.session.redo());
    const delay = frame.getByRole("spinbutton", { name: "文件动画起播等待", exact: true });
    await delay.fill("0.25");
    await delay.press("Enter");
    check(
        await frame.evaluate(() => {
            const { session } = window.__editorDebug,
                entity = session.project.entities.find((item) => item.id === "repro-box-1");
            session.seek(1);
            return Math.abs(entity.clips[0].native.delay - 0.35) < 1e-8 && Math.abs(session.engineOrNull.models.get(entity.id).getObjectByName("AnimatedPart").position.x - 1.05) < 1e-7;
        }),
        "起播等待按播放秒编辑并实际进入源动画采样",
    );
    await frame.evaluate(() => {
        const { session } = window.__editorDebug;
        session.selectEntity("repro-sphere-1");
        session.seek(3);
    });
    await frame.getByRole("combobox", { name: "文件动画结束行为", exact: true }).click();
    await frame.getByText("保持末姿态", { exact: true }).click();
    check(await frame.evaluate(() => Math.abs(window.__editorDebug.session.engineOrNull.models.get("repro-sphere-1").getObjectByName("AnimatedPart").position.x - 2) < 1e-7), "非循环动画可人工切换为保持末姿态并实际生效");
    await frame.evaluate(() => window.__editorDebug.session.undo());
    let saved;
    for (let attempt = 0; attempt < 80; attempt++) {
        saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes.find((item) => item.id === scene.id);
        if (Math.abs((saved.directorDocument?.scenes[0].state.entities.find((item) => item.id === "repro-box-1").clips[0].native.delay ?? 0) - 0.35) < 1e-8) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    check(saved.directorDocument.scenes[0].state.entities[0].clips[0].native.loopDuration === 2.2 && saved.objects.every((item) => !item.activeMotionClipId && !item.motionClips?.length), "正式宿主保存原生片段和人工参数，不保存第二份旧活动动画");
    const contract = resolve(artifacts, `native-motion-${randomUUID()}.json`);
    writeFileSync(contract, JSON.stringify(saved));
    const agent = spawnSync("go", ["test", "./internal/app", "-run", "^TestCloudAgentDirectorNativeMotionRoundTrip$", "-count=1"], {
        cwd: resolve(import.meta.dirname, "../../backend"),
        env: { ...process.env, GOFLAGS: "-ldflags=-s", DIRECTOR_NATIVE_MOTION_CONTRACT_PATH: contract },
        encoding: "utf8",
        timeout: 180000,
    });
    assert.equal(agent.status, 0, `${agent.stdout}\n${agent.stderr}\n${agent.error ?? ""}`);
    const result = JSON.parse(readFileSync(contract + ".agent.json", "utf8"));
    check(await frame.evaluate((document) => window.__editorDebug.session.replaceSceneDocument(document, "接收正式Agent文件动画编排"), migratePrevisDocument(result.scene)), "正式Agent存储写路径可对人工续改片段变速并分割");
    const agentSamples = await frame.evaluate(
        (samples) =>
            samples.map((sample) => {
                const { session } = window.__editorDebug;
                session.seek(sample.time);
                return Math.abs(session.engineOrNull.models.get(sample.id).getObjectByName("AnimatedPart").position.x - sample.x);
            }),
        result.samples,
    );
    check(
        agentSamples.every((error) => error < 1e-7),
        "Agent分割／变速后的实际文件动画节点与服务端源时钟一致",
    );
    for (let attempt = 0; attempt < 80; attempt++) {
        saved = (await api("GET", `/canvas-projects/${canvasId}`)).project.previsScenes.find((item) => item.id === scene.id);
        if (saved.directorDocument?.scenes[0].state.entities[0].clips.some((item) => item.id === "agent-native-right")) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    frame = await open();
    check(
        await frame.evaluate(() => {
            const entity = window.__editorDebug.session.project.entities.find((item) => item.id === "repro-box-1");
            return entity.clips.some((clip) => clip.id === "agent-native-right") && entity.clips.every((clip) => clip.native.name === "Actual animation" && clip.native.loopDuration === 2.2 && Math.abs(clip.native.delay - 0.45) < 1e-8);
        }),
        "刷新重开保留Agent片段身份、真实源名称及人工动画时钟",
    );
    const memory = await frame.evaluate(() => {
        const { session } = window.__editorDebug,
            engine = session.engineOrNull;
        const read = () => [engine.editorRenderer.info.memory.geometries, engine.editorRenderer.info.memory.textures];
        engine.render();
        const before = read();
        for (let i = 0; i < 50; i++) {
            session.seek((i % 17) * 0.23);
            engine.render();
        }
        return { before, after: read(), samples: 50 };
    });
    check(JSON.stringify(memory.before) === JSON.stringify(memory.after), "50次文件动画跳播后几何与纹理计数稳定");
    check(errors.length === 0, `文件动画迁移无未捕获异常：${errors.join("；")}`);
    await page.screenshot({ path: resolve(artifacts, "native-motion.png") });
    writeFileSync(resolve(artifacts, "native-motion-result.json"), JSON.stringify({ canvasId, results, sampled, agentSamples, memory }, null, 2));
    console.log(`文件动画验收通过：${results.length}项`);
} catch (error) {
    await page.screenshot({ path: resolve(artifacts, "native-motion-failure.png") });
    throw error;
} finally {
    await browser.close();
}
