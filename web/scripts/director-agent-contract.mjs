/** 用服务端真实写路径生成工程，再由前端正式校验器验证，防止两端字段合同漂移。 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { ACTIONS } from "../director-desk/src/core/model.ts";
import { projectForScene } from "../director-desk/src/core/scenes/sequence-project.ts";
import { setClipRange, splitClip } from "../director-desk/src/core/clip-editing.ts";
import { entityPosition, baseEntityYaw, pathPosition } from "../director-desk/src/core/timeline.ts";
import { cameraUpRotationAt, lookAtWithCameraUp } from "../director-desk/src/core/animation/camera-up.ts";
import { applyEntityRotation } from "../director-desk/src/core/animation/entity-rotation.ts";
import { resolvePrevisViewFraming } from "../src/lib/canvas/previs/previs-view-modes.ts";
import { Euler, Object3D, PerspectiveCamera, Quaternion } from "three";

export function directorAgentContract() {
    const temporary = mkdtempSync(resolve(tmpdir(), "director-agent-contract-"));
    try {
        const path = resolve(temporary, "scene.json");
        const run = spawnSync(
            "go",
            [
                "test",
                "./internal/app",
                "-run",
                "^TestCloudAgentDirector(PatchWritesAuthorityAndPreservesOtherScenes|PathClearMatchesNativeSampling|CharacterBinding|PanoramaSettings|BlockingReferences|CameraUpRotation|CameraKeyframes|CameraQuaternionSamplingContract|ObjectKeyframes|ScaleKeyframes)$",
                "-count=1",
            ],
            {
                cwd: resolve(import.meta.dirname, "../../backend"),
                env: { ...process.env, DIRECTOR_AGENT_CONTRACT_PATH: path },
                encoding: "utf8",
                timeout: 180_000,
            },
        );
        assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}\n${run.error ?? ""}`);
        const saved = JSON.parse(readFileSync(path, "utf8"));
        const scaleKeys = JSON.parse(readFileSync(path + ".scale-keys.json", "utf8"));
        const scaledObject = projectForScene(migratePrevisDocument(scaleKeys.scene)).entities.find((item) => item.id === "repro-box-1");
        for (const sample of scaleKeys.samples) {
            const root = new Object3D();
            root.position.copy(entityPosition(scaledObject, sample.time));
            root.rotation.set(...scaledObject.rotation);
            root.scale.set(...scaledObject.scale);
            applyEntityRotation(root, scaledObject, sample.time);
            root.position.toArray().forEach((value, axis) => assert.ok(Math.abs(value - sample.position[axis]) < 1e-8, "Agent带缩放动画的轴心位置与Three不同"));
            root.scale.toArray().forEach((value, axis) => assert.ok(Math.abs(value - sample.scale[axis]) < 1e-8, "Agent缩放动画与Three不同"));
            assert.ok(Math.abs(root.quaternion.dot(new Quaternion(...sample.quaternion))) > 1 - 1e-10, "Agent三通道组合朝向与Three不同");
        }
        const objectKeys = JSON.parse(readFileSync(path + ".object-keys.json", "utf8"));
        const keyedObject = projectForScene(migratePrevisDocument(objectKeys.scene)).entities.find((item) => item.id === "repro-box-1");
        for (const sample of objectKeys.samples) {
            const root = new Object3D();
            root.position.copy(entityPosition(keyedObject, sample.time));
            root.rotation.set(...keyedObject.rotation);
            root.scale.set(...keyedObject.scale);
            applyEntityRotation(root, keyedObject, sample.time);
            root.position.toArray().forEach((value, axis) => assert.ok(Math.abs(value - sample.position[axis]) < 1e-8, "Agent 对象世界位置与正式轴心求值不一致"));
            assert.ok(Math.abs(root.quaternion.dot(new Quaternion(...sample.quaternion))) > 1 - 1e-10, "Agent 对象朝向与正式旋转求值不一致");
        }
        if (process.env.DIRECTOR_OBJECT_KEYS_ARTIFACT) writeFileSync(process.env.DIRECTOR_OBJECT_KEYS_ARTIFACT, JSON.stringify(objectKeys));
        const cameraKeys = JSON.parse(readFileSync(path + ".camera-keys.json", "utf8"));
        const keyedProject = projectForScene(migratePrevisDocument(cameraKeys.scene));
        const keyedCamera = keyedProject.entities.find((item) => item.id === "repro-camera-1");
        for (const sample of cameraKeys.samples) {
            entityPosition(keyedCamera, sample.time)
                .toArray()
                .forEach((value, index) => assert.ok(Math.abs(value - sample.position[index]) < 1e-8, "Agent 机位位置帧、起点缓动与正式路径求值不一致"));
            const actual = new Quaternion().setFromEuler(new Euler(...cameraUpRotationAt(keyedCamera.camera.upRotation, sample.time, keyedCamera.rotation)));
            const expected = new Quaternion().setFromEuler(new Euler(...sample.rotation));
            assert.ok(Math.abs(actual.dot(expected)) > 1 - 1e-10, "Agent 机位旋转帧与正式四元数求值不一致");
        }
        const rotationSamples = JSON.parse(readFileSync(path + ".camera-rotation-samples.json", "utf8"));
        for (const sample of rotationSamples) {
            const actual = new Quaternion().setFromEuler(new Euler(...cameraUpRotationAt(sample.track, sample.time, [0, 0, 0])));
            const expected = new Quaternion().setFromEuler(new Euler(...sample.rotation));
            assert.ok(Math.abs(actual.dot(expected)) > 1 - 1e-10, "Go 与当前 Three 的短弧、近角、万向锁或保持跳变采样不一致");
        }
        if (process.env.DIRECTOR_CAMERA_KEYS_ARTIFACT) writeFileSync(process.env.DIRECTOR_CAMERA_KEYS_ARTIFACT, JSON.stringify(cameraKeys));
        const cameraUpScene = JSON.parse(readFileSync(path + ".camera-up.json", "utf8"));
        const cameraUpProject = projectForScene(migratePrevisDocument(cameraUpScene));
        const cameraUpEntity = cameraUpProject.entities.find((item) => item.id === "repro-camera-1");
        assert.ok(cameraUpEntity.camera.upRotation, "Agent 静态旋转必须启用实际取景通道");
        const actualCamera = new PerspectiveCamera();
        actualCamera.position.copy(entityPosition(cameraUpEntity, 0));
        lookAtWithCameraUp(actualCamera, cameraUpEntity.camera.target, cameraUpRotationAt(cameraUpEntity.camera.upRotation, 0, cameraUpEntity.rotation));
        const framing = resolvePrevisViewFraming({ scene: cameraUpScene, mode: "camera", playhead: 0 });
        const expectedCamera = new PerspectiveCamera();
        expectedCamera.position.set(...framing.position);
        expectedCamera.up.set(...framing.up);
        expectedCamera.lookAt(...framing.target);
        assert.ok(Math.abs(actualCamera.quaternion.dot(expectedCamera.quaternion)) > 1 - 1e-10, "Agent 静态俯仰／滚转须进入正式取景求值，不能只改变文档字段");
        const blockingScene = JSON.parse(readFileSync(path + ".blocking.json", "utf8"));
        const blockingDocument = migratePrevisDocument(blockingScene);
        const blockingProjection = projectPrevisScene(blockingDocument);
        assert.deepEqual(blockingProjection.markers, blockingScene.markers, "Agent 标记与原生读取视图必须一致");
        assert.deepEqual(blockingProjection.paths, blockingScene.paths, "Agent 参考轨迹与原生读取视图必须一致");
        assert.deepEqual(
            entityPosition(
                blockingDocument.scenes[0].state.entities.find((item) => item.id === "repro-box-1"),
                4,
            ).toArray(),
            [6, 4, 0],
            "Agent 引用参考线须在正式求值器保留高度",
        );
        if (process.env.DIRECTOR_BLOCKING_ARTIFACT) writeFileSync(process.env.DIRECTOR_BLOCKING_ARTIFACT, JSON.stringify(blockingScene));
        const panoramaScene = JSON.parse(readFileSync(path + ".panorama.json", "utf8"));
        const panoramaProjection = projectPrevisScene(migratePrevisDocument(panoramaScene));
        for (const field of ["storageKey", "sourceNodeId", "rotationY", "exposure", "useAsLighting", "lightingIntensity"])
            assert.deepEqual(panoramaProjection.environment[field], panoramaScene.environment[field], `正式 Agent 全景设置与原生投影不一致：${field}`);
        const characters = JSON.parse(readFileSync(path + ".characters.json", "utf8"));
        const characterDocument = migratePrevisDocument(characters);
        const characterProjection = projectPrevisScene(characterDocument);
        for (const id of ["native-hero", "native-unbound"]) {
            const expected = characters.objects.find((item) => item.id === id);
            const actual = characterProjection.objects.find((item) => item.id === id);
            assert.deepEqual(actual.characterBinding, expected.characterBinding, "正式 Agent 绑定经过原生校验与投影后不能丢失");
            assert.equal(actual.sourceNodeId, "hero-card");
        }
        if (process.env.DIRECTOR_CHARACTER_ARTIFACT) writeFileSync(process.env.DIRECTOR_CHARACTER_ARTIFACT, JSON.stringify(characters));
        for (const sample of JSON.parse(readFileSync(path + ".paths.json", "utf8"))) {
            const expected = pathPosition(sample.path, [0, 0, 0], sample.time).toArray();
            assert.ok(
                expected.every((value, axis) => Math.abs(value - sample.position[axis]) < 1e-9),
                `服务端清除路径位置必须等于 V3 正式求值器：${JSON.stringify(sample)}`,
            );
        }
        const capabilities = JSON.parse(readFileSync(path + ".capabilities.json", "utf8"));
        assert.deepEqual([...capabilities.actions].sort(), Object.keys(ACTIONS).sort(), "服务端动作目录必须与 V3 正式枚举一致");
        const document = migratePrevisDocument(saved);
        const actualClips = document.scenes[0].state.entities.find((item) => item.id === "agent-actor-new").clips;
        const expectedProject = projectForScene(document);
        const expectedActor = expectedProject.entities.find((item) => item.id === "agent-actor-new");
        const cleared = expectedProject.entities.find((item) => item.id === "agent-prop-new");
        assert.equal(cleared.path, null, "清除路径必须写回权威文档");
        assert.deepEqual(cleared.position, [1.5, 1, 0], "清除后停在指定播放头位置，不能退回初始摆位");
        const copiedCamera = expectedProject.entities.find((item) => item.id === "agent-camera-new");
        assert.deepEqual(entityPosition(copiedCamera, 2).toArray(), [0.75, 4, 0], "复制机位路径的重定时与高度必须参与正式求值，源路径的起步等待也按比例保留");
        for (const [time, position] of [
            [0, [0, 2, 0]],
            [1, [0, 2, 0]],
            [2, [1.5, 2.5, 0]],
            [3, [3, 3, 0]],
            [4, [3, 3, 0]],
        ]) {
            assert.deepEqual(entityPosition(expectedActor, time).toArray(), position, `Agent 原生路径必须在 V3 正式求值器保留等待、悬空与终点：${time}`);
            assert.ok(Math.abs(baseEntityYaw(expectedActor, time, expectedProject) - Math.PI / 2) < 0.0001, "路径朝向必须保留且不能二次叠加基础旋转");
        }
        expectedActor.clips = [{ id: "agent-wave", action: "wave", start: 0, end: 2, speed: 1.2 }];
        const split = splitClip(expectedProject, { kind: "action", entityId: expectedActor.id, id: "agent-wave" }, 1);
        setClipRange(expectedProject, split, 1.5, 2.5);
        Object.assign(expectedActor.clips[1], { id: "agent-wave-right", speed: 0.8, name: "分割后挥手", blendIn: 0.2 });
        assert.deepEqual(
            actualClips.filter((item) => item.action === "wave"),
            expectedActor.clips,
            "服务端分割／移动后的采样语义必须与 V3 正式片段编辑器一致",
        );
        const projected = JSON.parse(JSON.stringify(projectPrevisScene(document)));
        for (const key of ["objects", "cameras", "lights", "world", "environmentIntensity", "title"]) assert.deepEqual(projected[key], saved[key], `服务端与真实 V3 投影不一致：${key}`);
        if (process.env.DIRECTOR_AGENT_ARTIFACT) writeFileSync(process.env.DIRECTOR_AGENT_ARTIFACT, JSON.stringify(saved));
        return document;
    } finally {
        rmSync(temporary, { recursive: true, force: true });
    }
}

if (import.meta.main) {
    directorAgentContract();
    console.log("PASS Agent 服务端写入通过 V3 正式文档校验与六类投影一致性检查");
}
