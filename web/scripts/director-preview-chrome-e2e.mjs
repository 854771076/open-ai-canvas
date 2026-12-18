/** 正式 Go 预演请求经真实 Agent 事件归约、V3 编码、正式素材上传及刷新重读验收。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { requireDirectorStorageState } from "./director-browser-state.mjs";
const directorAuthState = requireDirectorStorageState();
import { directorPreviewContract } from "./director-preview-contract.mjs";

const liveWorkflowPath = process.env.DIRECTOR_PREVIEW_LIVE_WORKFLOW;
const fixture = liveWorkflowPath ? JSON.parse(readFileSync(resolve(liveWorkflowPath), "utf8")) : await directorPreviewContract();
const expectedDuration = fixture.request.duration;
let resultName = "native-preview-result.json",
    frameName = "native-preview-video-frame.png";
if (liveWorkflowPath) {
    resultName = fixture.manualRoundtrip ? "native-preview-live-roundtrip-result.json" : "native-preview-live-result.json";
    frameName = fixture.manualRoundtrip ? "native-live-roundtrip-video-frame.png" : "native-live-video-frame.png";
}
const origin = process.env.DIRECTOR_PRODUCT_ORIGIN || "http://127.0.0.1:3108";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const executablePath = [process.env.CHROME_BIN, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((path) => path && existsSync(path));
assert.ok(executablePath);
const browser = await chromium.launch({ executablePath, headless: true, args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: directorAuthState });
const page = await context.newPage();
const errors = [],
    results = [];
page.on("pageerror", (error) => errors.push(error.message));
const artifactDir = resolve("../.local/cache/verify/director-v3");
mkdirSync(artifactDir, { recursive: true });
const check = (condition, message) => {
    assert.ok(condition, message);
    results.push(message);
    console.log(`PASS ${message}`);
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
const request = async (result) =>
    page.evaluate(async (result) => {
        const { applyAgentEvent } = await import("/src/components/canvas/canvas-cloud-agent-events.ts");
        let messages = [];
        applyAgentEvent(
            { eventId: crypto.randomUUID(), runId: "native-preview-contract", type: "tool_completed", seq: 1, payload: { toolName: "previs_preview", callId: result.previewRequestId, result, text: result.text } },
            (change) => {
                messages = typeof change === "function" ? change(messages) : change;
            },
            () => {},
            () => {},
        );
    }, result);
try {
    await page.goto(origin);
    const scene = fixture.scene;
    const canvasId = `director-native-preview-${randomUUID()}`;
    await api("PATCH", `/canvas-projects/${canvasId}/operations`, {
        mutationId: randomUUID(),
        operations: [
            { type: "create_canvas", id: canvasId, patch: { title: "Agent 原生预演验收", previsScenes: [scene], chatSessions: [] } },
            {
                type: "create_node",
                node: {
                    id: "preview-shot",
                    type: "video",
                    title: "原生预演镜头",
                    position: { x: 0, y: 0 },
                    width: 520,
                    height: 340,
                    metadata: { workflowKind: "shot", previsSceneId: scene.id, previsShotId: scene.activeShotId, generationMode: "video", status: "idle" },
                },
            },
        ],
    });
    await page.goto(`${origin}/canvas/${canvasId}`);
    await page.getByTitle("打开世界引擎", { exact: true }).waitFor({ timeout: 60000 });
    await page.evaluate(() => {
        window.__nativeCaptures = 0;
        window.addEventListener("message", (event) => {
            if (event.origin === location.origin && event.data?.type === "storyai:director-desk-captures-sent") window.__nativeCaptures++;
        });
    });
    await request({ ...fixture.request, canvasId: "other-canvas" });
    check((await page.locator('iframe[title="V3 导演编辑器"]').count()) === 0, "其他画布的原生预演请求不会打开或录制当前工程");
    const native = { ...fixture.request, canvasId };
    await request(native);
    const frame = await (await page.waitForSelector('iframe[title="V3 导演编辑器"]', { timeout: 60000 })).contentFrame();
    await Promise.race([
        page.getByText("Agent 原生白模预演已上传并保存到画布", { exact: true }).waitFor({ timeout: 180000 }),
        page
            .getByRole("alert")
            .first()
            .waitFor({ timeout: 180000 })
            .then(async () => {
                throw Error(await page.getByRole("alert").first().innerText());
            }),
    ]);
    check(await frame.evaluate(() => !window.__editorDebug.store.getState().busy && !window.__editorDebug.session.engineOrNull.exporting), "Agent 请求自动打开当前镜头，真实编码并收到正式保存确认后释放编辑占用");
    check(await frame.evaluate(() => window.__editorDebug.store.getState().view === "shot" && window.__editorDebug.store.getState().preview === "program"), "原生预演展示实际节目机位，避免完成后停在被布景遮挡的自由观察位置");
    const saved = (await api("GET", `/canvas-projects/${canvasId}`)).project;
    const source = saved.nodes.find((item) => item.id === "preview-shot");
    const video = saved.nodes.find((item) => item.id === source.metadata.previsClayVideoNodeId);
    check(
        video?.metadata?.assetId &&
            video.metadata.storageKey?.startsWith("resource:") &&
            video.metadata.previsDirectorOutput?.renderMode === "clay" &&
            video.metadata.previsDirectorOutput.duration === expectedDuration &&
            video.metadata.previsDirectorOutput.cameraId === "program",
        "原生白模预演保存正式素材与实际节目机位、时长和通道来源",
    );
    check(
        saved.connections.some((item) => item.fromNodeId === video.id && item.toNodeId === source.id),
        "正式原生预演连接到当前镜头参考链",
    );
    const media = await page.evaluate(
        async ({ key, duration }) => {
            const response = await fetch(`/api/resources/${key.slice(9)}/file`, { credentials: "include" });
            if (!response.ok) throw Error("原生预演资源不可读取");
            const blob = await response.blob(),
                url = URL.createObjectURL(blob),
                video = document.createElement("video");
            try {
                video.src = url;
                await new Promise((resolve, reject) => {
                    video.onloadedmetadata = resolve;
                    video.onerror = () => reject(Error("原生预演无法解码"));
                });
                await new Promise((resolve, reject) => {
                    video.onseeked = resolve;
                    video.onerror = () => reject(Error("原生预演中间帧不可读"));
                    video.currentTime = duration / 2;
                });
                const canvas = document.createElement("canvas");
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                canvas.getContext("2d").drawImage(video, 0, 0);
                return { bytes: blob.size, duration: video.duration, width: video.videoWidth, height: video.videoHeight, middleFrame: canvas.toDataURL("image/png") };
            } finally {
                video.removeAttribute("src");
                video.load();
                URL.revokeObjectURL(url);
            }
        },
        { key: video.metadata.storageKey, duration: expectedDuration },
    );
    writeFileSync(resolve(artifactDir, frameName), Buffer.from(media.middleFrame.split(",")[1], "base64"));
    delete media.middleFrame;
    check(media.bytes > 100 && Math.abs(media.duration - expectedDuration) < 0.05 && Math.max(media.width, media.height) === 640, "从服务端重新下载的原生预演可以解码中间帧，时长与尺寸正确");
    let liveEvidence;
    if (liveWorkflowPath) {
        liveEvidence = await frame.evaluate(({ actorId, wallId, layoutId, lightId, cameraId }) => {
            const { session } = window.__editorDebug,
                engine = session.engineOrNull;
            const sample = (time) => {
                session.seek(time);
                engine.render(true);
                return { actor: engine.models.get(actorId).position.toArray(), camera: engine.shotCameraFor(cameraId).position.toArray(), joints: Object.values(engine.rigs.get(actorId).joints).flatMap((joint) => joint.rotation.toArray().slice(0, 3)) };
            };
            const first = sample(0),
                middle = sample(0.25),
                next = sample(0.75),
                last = sample(2);
            sample(3);
            const materials = [];
            engine.models.get(wallId).traverse((item) => {
                if (item.isMesh) for (const material of Array.isArray(item.material) ? item.material : [item.material]) materials.push({ color: material.color?.getHexString(), roughness: material.roughness });
            });
            let batches = 0,
                instances = 0;
            engine.models.get(layoutId).traverse((item) => {
                if (item.isInstancedMesh) {
                    batches++;
                    instances += item.count;
                }
            });
            const light = engine.models.get(lightId).getObjectByName("director-light");
            const visibility = [0, 1.5, 2.5].map((time) => {
                sample(time);
                const camera = engine.shotCameraFor(cameraId),
                    bounds = engine.worldBounds(actorId),
                    root = engine.models.get(actorId);
                const center = bounds.getCenter(camera.position.clone()),
                    origin = camera.getWorldPosition(camera.position.clone());
                const ray = new (engine.gizmo.getRaycaster().constructor)();
                let visible = 0;
                for (const fraction of [0.45, 0.65, 0.9]) {
                    const point = center.clone().setY(bounds.min.y + (bounds.max.y - bounds.min.y) * fraction),
                        projected = point.clone().project(camera);
                    if (Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1 || projected.z < -1 || projected.z > 1) continue;
                    ray.set(origin, point.sub(origin).normalize());
                    const hit = ray
                        .intersectObjects(
                            [...engine.models.values()].filter((item) => item.visible),
                            true,
                        )
                        .find((hit) => {
                            for (let object = hit.object; object; object = object.parent) if (!object.visible) return false;
                            return true;
                        });
                    for (let object = hit?.object; object; object = object.parent)
                        if (object === root) {
                            visible++;
                            break;
                        }
                }
                return { time, visible, samples: 3 };
            });
            const memory = () => ({ editor: { ...engine.editorRenderer.info.memory }, shot: { ...engine.shotRenderer.info.memory } });
            const baseline = memory(),
                samples = [];
            for (let index = 0; index < 10; index++) {
                const started = performance.now();
                sample(index % 4);
                samples.push(performance.now() - started);
            }
            samples.sort((a, b) => a - b);
            const after = memory();
            const wall = session.project.entities.find((item) => item.id === wallId);
            const size = engine.localBounds(wallId).getSize(engine.editorCamera.position.clone()).toArray();
            session.seek(0);
            return {
                first,
                middle,
                next,
                last,
                visibility,
                materials,
                wall: { params: wall.worldAsset.params, size },
                layout: { batches, instances },
                light: { color: light.color.getHexString(), intensity: light.intensity, shadow: light.castShadow },
                world: session.project.world,
                performance: { baseline, after, cpuSubmissionMs: { p50: samples[4], p95: samples[9] }, environment: "Chrome headless / SwiftShader，CPU提交耗时不等于真实显卡帧率" },
            };
        }, fixture);
        check(
            Math.hypot(...liveEvidence.last.actor.map((value, index) => value - liveEvidence.first.actor[index])) > 2 && liveEvidence.middle.joints.some((value, index) => Math.abs(value - liveEvidence.next.joints[index]) > 0.01),
            "真实模型编排的人物走位和行走动作驱动实际 Three 模型与关节",
        );
        check(Math.abs(Math.hypot(...liveEvidence.last.camera.map((value, index) => value - liveEvidence.first.camera[index])) - 1) < 1e-6, "真实模型编排的推镜实际移动摄影机一米");
        check(
            liveEvidence.visibility.every((item) => item.visible >= 2),
            "节目机位在起点、走位中途与挥手时均有至少两个主体采样点入画且未被遮挡",
        );
        check(
            liveEvidence.wall.params.material === "wood" &&
                Math.abs(liveEvidence.wall.size[0] - (fixture.wallLength ?? 4)) < 0.01 &&
                Math.abs(liveEvidence.wall.size[1] - (fixture.wallHeight ?? 3)) < 0.01 &&
                liveEvidence.materials.some((item) => item.roughness === 0.8),
            "真实模型写入的墙体尺寸与木材质进入实际几何和 PBR 材质",
        );
        check(liveEvidence.layout.instances > liveEvidence.layout.batches && liveEvidence.layout.batches > 0 && liveEvidence.world.timeOfDay === 18 && liveEvidence.world.weather === "clear", "真实模型写入的森林实际生成实例化批次，天气与时刻正确");
        check(liveEvidence.light.color === "ffaa66" && liveEvidence.light.intensity === 4 && liveEvidence.light.shadow, "真实模型写入的暖色、强度与阴影进入实际灯光");
        check(
            liveEvidence.performance.baseline.editor.geometries + liveEvidence.performance.baseline.shot.geometries > 0 && JSON.stringify(liveEvidence.performance.baseline) === JSON.stringify(liveEvidence.performance.after),
            "真实导演场景十次时间采样与渲染后双视口 GPU 几何、纹理计数保持稳定",
        );
        await page.screenshot({ path: resolve(artifactDir, fixture.manualRoundtrip ? "native-live-roundtrip.png" : "native-live-director.png") });
    }
    const count = await page.evaluate(() => window.__nativeCaptures);
    await request(native);
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
    check((await page.evaluate(() => window.__nativeCaptures)) === count, "实时事件重放不重复编码或写入画布");
    await request({ ...native, previewRequestId: "cancel-native-preview", duration: 3 });
    await page.getByRole("button", { name: "取消预演", exact: true }).click();
    await page.getByText("Agent 原生预演已取消", { exact: true }).waitFor({ timeout: 60000 });
    check(
        (await page.evaluate(() => window.__nativeCaptures)) === count && (await frame.evaluate(() => !window.__editorDebug.store.getState().busy && !window.__editorDebug.session.engineOrNull.exporting)),
        "取消原生编码后不提交产物并释放渲染器与编辑占用",
    );
    await request({ ...native, previewRequestId: "stale-preview", directorSourceHash: "0".repeat(64) });
    await page.getByText("Agent 请求的工程版本已变化，请重新读取场景后预演", { exact: true }).waitFor();
    check((await page.evaluate(() => window.__nativeCaptures)) === count, "过期来源指纹明确失败，不导出新工程冒充旧请求");
    if (liveWorkflowPath && !fixture.manualRoundtrip) {
        await frame.evaluate((id) => window.__editorDebug.session.selectEntity(id), fixture.wallId);
        const length = frame.getByRole("spinbutton", { name: "长度", exact: true });
        await length.fill("5.5");
        await length.press("Enter");
        await frame.waitForFunction(
            (id) => {
                const { session, store } = window.__editorDebug,
                    state = store.getState();
                return session.project.entities.find((item) => item.id === id).worldAsset.params.length === 5.5 && state.hostSaveRevision === state.revision && state.hostSavePhase === "saved";
            },
            fixture.wallId,
            { timeout: 60000 },
        );
        const manual = (await api("GET", `/canvas-projects/${canvasId}`)).project;
        const wall = manual.previsScenes
            .find((item) => item.id === scene.id)
            .directorDocument.scenes.find((item) => item.id === scene.activeShotId)
            .state.entities.find((item) => item.id === fixture.wallId);
        check(wall.worldAsset.params.length === 5.5 && wall.worldAsset.params.height === 3 && wall.worldAsset.params.material === "wood", "人工通过真实属性控件继续修改 Agent 墙体，服务端保留木材质与其他尺寸");
        writeFileSync(
            resolve(artifactDir, "native-preview-live-manual-input.json"),
            JSON.stringify({ scene: manual.previsScenes.find((item) => item.id === scene.id), actorId: fixture.actorId, wallId: fixture.wallId, layoutId: fixture.layoutId, lightId: fixture.lightId, cameraId: fixture.cameraId }, null, 2),
        );
    }
    await page.reload();
    await page.getByTitle("打开世界引擎", { exact: true }).waitFor({ timeout: 60000 });
    check(
        (await api("GET", `/canvas-projects/${canvasId}`)).project.nodes.some((item) => item.id === video.id && item.metadata.storageKey === video.metadata.storageKey),
        "刷新后保留 Agent 原生预演与正式资源身份",
    );
    check(!errors.length, `原生预演链路无未捕获异常：${errors.join("；")}`);
    writeFileSync(resolve(artifactDir, resultName), JSON.stringify({ canvasId, passed: results.length, results, media, ...(liveWorkflowPath ? { liveRunId: fixture.runId, liveEvidence } : {}) }, null, 2));
    console.log(`V3 Agent 原生预演验收通过：${results.length} 项`);
} catch (error) {
    await page.screenshot({ path: resolve(artifactDir, "native-preview-failure.png") }).catch(() => {});
    writeFileSync(
        resolve(artifactDir, "native-preview-failure.txt"),
        (
            await Promise.all(
                page.frames().map((frame) =>
                    frame
                        .locator("body")
                        .innerText()
                        .catch(() => ""),
                ),
            )
        ).join("\n"),
    );
    throw error;
} finally {
    await browser.close();
}
