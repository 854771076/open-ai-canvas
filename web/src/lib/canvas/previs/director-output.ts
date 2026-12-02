import type { PrevisDirectorOutput, PrevisScene, PrevisShot } from "@/types/previs";
import type { SceneDocument } from "@director/core/scenes/sequence-project.ts";
import type { Project } from "@director/core/model.ts";
import { directorContext } from "@director/core/director-context.ts";
import { ACTIONS } from "@director/core/animation/action-catalog.ts";
import { entityPosition } from "@director/core/timeline.ts";
import { numberAt } from "@director/core/animation/channels.ts";
import { cameraUpRotationAt } from "@director/core/animation/camera-up.ts";
import { rotationDegreesAt } from "@director/core/animation/entity-rotation.ts";
import { entityScaleAt } from "@director/core/animation/entity-scale.ts";
import { nativeAnimationLabel } from "@director/core/resources/native-animation.ts";
import { actorSkeletalAnimation } from "@director/core/world/actor-model.ts";
import { actorLiftAt } from "@director/core/world/actor-lift.ts";
import { worldActorTravel } from "@director/core/world/actor-travel.ts";
import { resolvePrevisTravelStyle } from "./previs-travel";
import { previsActorArchetypeLabel, previsPoseLabel, previsBoneLabel } from "./previs-scene";
import { PREVIS_MOTIONS } from "./previs-motion";
import { readPrevisRenderMode, PREVIS_RENDER_LABELS } from "./previs-render-modes";
import { compilePrevisSceneContext } from "./previs-prompt-compiler";
import { previsCameraMovePhrase, resolvePrevisCameraTechnique } from "./previs-camera-techniques";

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const n = (value: number) => Number(value.toFixed(3)).toString();
const position = (values: number[]) => `(${values.map(n).join(", ")})米`;
export function directorCaptureIdentity(value: unknown) {
    if (!record(value) || typeof value.instanceId !== "string" || !value.instanceId || typeof value.sceneId !== "string" || !value.sceneId || !Number.isSafeInteger(value.revision) || Number(value.revision) < 0)
        throw Error("导出缺少有效的工程实例与修订信息");
    return { instanceId: value.instanceId, shotId: value.sceneId, revision: Number(value.revision) };
}

/** 传入消息只用作选择器；机位、动作和提示词事实从已保存的权威文档重新读取。 */
export function prepareDirectorOutput(scene: PrevisScene, shotId: string, value: unknown, expected: { instanceId: string; revision: number; kind: "image" | "video" }): { info: PrevisDirectorOutput; prompt: string; shot: PrevisShot } {
    const identity = directorCaptureIdentity(value);
    if (identity.instanceId !== expected.instanceId || identity.shotId !== shotId || identity.revision !== expected.revision) throw Error("导出工程版本已变化，本次产物未覆盖当前镜头");
    const data = value as Record<string, unknown>;
    const document = scene.directorDocument as SceneDocument | undefined;
    const entry = document?.scenes?.find((item) => item.id === shotId);
    const sourceShot = scene.shots.find((item) => item.id === shotId);
    if (document?.format !== "director-desk" || document.version !== 3 || !entry || !sourceShot || !Array.isArray(entry.state.entities) || !Array.isArray(entry.state.cuts)) throw Error("导出镜头不属于已保存的原生工程");
    const project: Project = { format: "director-desk", version: 2, name: document.name, resources: document.resources, ...entry.state };
    const view = data.view === undefined ? "camera" : data.view;
    const capture = data.capture === undefined ? "render" : data.capture;
    const range = record(data.range) ? data.range : {};
    const start = range.start,
        end = expected.kind === "image" ? start : range.end;
    if (
        (view !== "camera" && view !== "director") ||
        (capture !== "render" && capture !== "viewport") ||
        typeof start !== "number" ||
        typeof end !== "number" ||
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        end < 0 ||
        start > project.duration + 1e-6 ||
        end > project.duration + 1e-6 ||
        (capture === "render" && (end < start || (expected.kind === "video" && end <= start)))
    )
        throw Error("导出时间范围或视图无效");
    if (![data.width, data.height, data.fps].every((value) => typeof value === "number" && Number.isSafeInteger(value) && value > 0) || Number(data.width) > 8192 || Number(data.height) > 8192 || Number(data.fps) > 240) throw Error("导出尺寸或帧率无效");
    const cameraId = view === "director" ? "director-view" : data.cameraId;
    if (typeof cameraId !== "string" || (view === "camera" && cameraId !== "program" && !project.entities.some((item) => item.id === cameraId && item.camera))) throw Error("导出机位不存在");
    let duration = 0;
    if (expected.kind === "video") duration = capture === "render" ? Math.ceil((end - start) * Number(data.fps) - 1e-8) / Number(data.fps) : Number(data.duration);
    if (!Number.isFinite(duration) || duration < 0 || (expected.kind === "video" && duration <= 0)) throw Error("导出时长无效");
    const facts = view === "camera" && capture === "render" ? directorContext(project, start, end, cameraId) : null;
    let observationName = "导演观察视角";
    if (view === "camera") observationName = cameraId === "program" ? "机位观察录屏" : project.entities.find((item) => item.id === cameraId)!.name;
    const segments = facts?.shots.map((part) => {
        const camera = project.entities.find((item) => item.id === part.cameraId && item.camera);
        if (!camera) throw Error("导出区间引用了不存在的机位");
        return { start: part.start, end: part.end, cameraId: camera.id, name: camera.name };
    }) ?? [{ start, end, cameraId, name: observationName }];
    const info: PrevisDirectorOutput = {
        version: 1,
        sceneId: scene.id,
        shotId,
        instanceId: identity.instanceId,
        revision: identity.revision,
        view,
        capture,
        renderMode: readPrevisRenderMode(data.renderMode),
        range: { start, end },
        duration,
        fps: Number(data.fps),
        width: Number(data.width),
        height: Number(data.height),
        cameraId,
        segments,
    };
    if (info.renderMode === "depth") {
        const near = data.depthNear ?? 0,
            far = data.depthFar ?? 30;
        if (typeof near !== "number" || typeof far !== "number" || !Number.isFinite(near) || !Number.isFinite(far) || near < 0 || far <= near || far > 12000) throw Error("导出深度范围无效");
        info.depthNear = near;
        info.depthFar = far;
    }
    const context = compilePrevisSceneContext({
        ...scene,
        lights: scene.lights.flatMap((light) => {
            const native = project.entities.find((item) => item.id === light.id && item.light && item.visible);
            return native ? [{ ...light, intensity: numberAt(native.light!.intensity, start) }] : [];
        }),
    });
    const lines = [
        sourceShot.prompt.trim(),
        `${PREVIS_RENDER_LABELS[info.renderMode]}${expected.kind === "image" ? "截图" : "视频"}：${capture === "viewport" ? "观察视口实时捕捉" : `源工程 ${n(start)}–${n(end)} 秒${duration ? `，输出 ${n(duration)} 秒` : "单帧"}`}。`,
        `画面 ${info.width}×${info.height}，${info.fps} fps。`,
        context.environment,
        context.layout,
    ];
    if (info.renderMode === "depth") lines.push(`深度按固定 ${n(info.depthNear!)}–${n(info.depthFar!)} 米映射，近白远黑；仅用作深度控制。`);
    if (capture === "viewport" || view === "director") lines.push(`${segments[0].name}，仅以实际捕捉画面作为观察参考；录屏可包含实时观察移动和循环播放。`);
    else
        for (const segment of segments) {
            const camera = project.entities.find((item) => item.id === segment.cameraId)!;
            const config = camera.camera!;
            lines.push(
                `输出 ${n(segment.start - start)}–${n(segment.end - start)} 秒使用机位「${camera.name}」：基础位置 ${position(entityPosition(camera, segment.start).toArray())}，焦距 ${n(config.focalKeys ? numberAt({ keys: config.focalKeys }, segment.start) : config.focal)}mm。`,
            );
            if (camera.path) lines.push(`机位原生路径：源 ${n(segment.start)}–${n(segment.end)} 秒从 ${position(entityPosition(camera, segment.start).toArray())} 到 ${position(entityPosition(camera, segment.end).toArray())}。`);
            if (config.upRotation && config.aim === "target" && config.mode === "free" && (config.upRotation.keys.length || camera.rotation.some((angle) => Math.abs(angle) > 1e-8))) {
                const degrees = (time: number) =>
                    cameraUpRotationAt(config.upRotation!, time, camera.rotation)
                        .map((angle) => n((angle * 180) / Math.PI))
                        .join(", ");
                const count = config.upRotation.keys.filter((key) => key.time >= segment.start && key.time <= segment.end).length;
                lines.push(`取景上方向旋转（度，四元数短弧插值）：源 ${n(segment.start)} 秒 (${degrees(segment.start)})，${n(segment.end)} 秒 (${degrees(segment.end)})；区间内 ${count} 个编排帧。`);
            }
            for (const move of config.worldMoves ?? []) {
                const technique = resolvePrevisCameraTechnique(move.technique);
                if (move.start > segment.end || (technique?.layer && move.start + move.duration < segment.start)) continue;
                lines.push(`源运镜 ${n(move.start)}–${n(move.start + move.duration)} 秒：${previsCameraMovePhrase(move, scene)}${move.start + move.duration <= segment.start && !technique?.layer ? "（此前完成，当前保持结束状态）" : ""}。`);
            }
        }
    const visible = project.entities.filter((item) => item.visible && !item.camera && !item.light);
    for (const entity of visible.slice(0, 100)) {
        lines.push(
            `「${entity.name}」${entity.color}，源 ${n(start)} 秒位置 ${position(entityPosition(entity, start).toArray())}${capture === "render" && end > start && entity.path ? `，${n(end)} 秒位置 ${position(entityPosition(entity, end).toArray())}` : ""}。`,
        );
        if (entity.worldActor) {
            const actor = entity.worldActor;
            if (actor.lift) lines.push(`「${entity.name}」离地高度：源 ${n(start)} 秒 ${n(actorLiftAt(actor.lift, start))} 米${end > start ? `，${n(end)} 秒 ${n(actorLiftAt(actor.lift, end))} 米` : ""}，按独立离地轨道求值。`);
            if (actor.travels?.length) {
                for (const travel of actor.travels) lines.push(`「${entity.name}」原始位移${resolvePrevisTravelStyle(travel.style).label}：路径源 ${n(travel.start)}–${n(travel.start + travel.duration)} 秒，按路径片段的源时钟驱动姿态与起落。`);
                const height = (at: number) => Math.max(actorLiftAt(actor.lift, at), worldActorTravel(entity, at)?.lift ?? 0);
                lines.push(`「${entity.name}」实际叠加离地高度：${n(start)} 秒 ${n(height(start))} 米${end > start ? `，${n(end)} 秒 ${n(height(end))} 米` : ""}（局部米数，随演员比例缩放）。`);
            }
            for (const motion of actor.motions ?? []) lines.push(`「${entity.name}」原始动作${PREVIS_MOTIONS[motion.motion].label}：源 ${n(motion.start)}–${n(motion.start + motion.duration)} 秒，幅度 ${n(motion.intensity ?? 1)}，按原始层叠顺序播放。`);
            lines.push(
                `「${entity.name}」世界人偶：${previsActorArchetypeLabel(actor.archetype)}，姿势${previsPoseLabel(actor.pose)}，站立身高 ${n(entity.height)} 米，头部比例 ${n(actor.profile.headRatio)}，肩宽比例 ${n(actor.profile.shoulderWidth)}，躯干比例 ${n(actor.profile.torsoRatio)}，配件 ${actor.profile.accessory}。`,
            );
        }
        const skeleton = actorSkeletalAnimation(entity),
            bones = skeleton?.tracks.filter((track) => track.keys.length || track.override);
        if (bones?.length)
            lines.push(
                `「${entity.name}」${entity.worldActor ? "规范" : "文件"}骨骼覆盖：${bones
                    .slice(0, 8)
                    .map((track) => `${previsBoneLabel(track.id)}（${track.keys.length ? `${track.keys.length}帧` : "静态"}）`)
                    .join("、")}${bones.length > 8 ? `，另${bones.length - 8}个通道` : ""}；优先于基础姿势，实际表演以捕捉画面为准。`,
            );
        if (entity.scaleAnimation) {
            const scale = (time: number) => entityScaleAt(entity, time).map(n).join(", ");
            lines.push(`「${entity.name}」原生缩放（三轴比例）：源 ${n(start)} 秒 (${scale(start)})${capture === "render" && end > start ? `，${n(end)} 秒 (${scale(end)})` : ""}；位置与旋转轨道独立。`);
        }
        if (entity.rotationAnimation) {
            const animation = entity.rotationAnimation;
            const angles = (time: number) => rotationDegreesAt(animation, time).map(n).join(", ");
            lines.push(
                `「${entity.name}」原生旋转（度，${animation.interpolation === "quaternion" ? "四元数短弧插值" : "逐轴角度插值"}）：基础偏移 (${entity.rotation.map((angle) => n((angle * 180) / Math.PI)).join(", ")})；源 ${n(start)} 秒 (${angles(start)})${capture === "render" && end > start ? `，${n(end)} 秒 (${angles(end)})` : ""}；局部轴心 ${position(animation.pivot)}。`,
            );
        }
        for (const clip of entity.clips) {
            if (clip.end <= start || (expected.kind === "image" ? clip.start > start : clip.start >= end)) continue;
            let label: string;
            if (clip.action === "native") label = "原生模型动画";
            else if (clip.action === "retarget") label = "适配骨骼动作";
            else label = ACTIONS[clip.action];
            lines.push(`「${entity.name}」源动作 ${n(clip.start)}–${n(clip.end)} 秒：${clip.name ?? label}，速度 ${n(clip.speed)}。`);
            if (clip.action === "native") {
                const source = clip.native!;
                let playback = source.completion === "reset" ? "完成后回到初始姿态" : "完成后保持末姿态";
                if (source.loop) playback = source.loopDuration !== undefined ? `循环播放，周期 ${n(source.loopDuration)} 源秒` : "循环播放，按文件原时长";
                lines.push(`文件动画 ${nativeAnimationLabel(source)}；起播等待 ${n(Math.max(0, ((source.delay ?? 0) - (clip.offset ?? 0)) / clip.speed))} 秒；${playback}。`);
            }
        }
    }
    if (visible.length > 100) lines.push(`其余 ${visible.length - 100} 个对象的摆位与遮挡以实际输出为准。`);
    if (project.lighting) lines.push(`原生光影：源 ${n(start)} 秒曝光 ${n(numberAt(project.lighting.exposure, start))}，环境亮度 ${n(numberAt(project.lighting.ambient, start))}，阴影质量 ${project.lighting.quality}。`);
    const lights = project.entities.filter((entity) => entity.visible && entity.light);
    if (lights.length)
        lines.push(
            `原生灯光：${lights.map((entity) => `「${entity.name}」${entity.color}，源 ${n(start)} 秒强度 ${n(numberAt(entity.light!.intensity, start))}${typeof entity.light!.intensity === "object" ? "（有强度关键帧，光照变化以实际输出为准）" : ""}`).join("；")}。`,
        );
    lines.push(context.assets, context.lighting, "保持实际输出中的角色身份、空间轴线、遮挡和光线连续；源工程时刻与输出时刻按上述范围对应。");
    const firstCamera = view === "camera" && cameraId !== "program" ? cameraId : (segments[0]?.cameraId ?? sourceShot.cameraId);
    return { info, prompt: lines.filter(Boolean).join("\n"), shot: { ...sourceShot, cameraId: firstCamera, duration: duration || sourceShot.duration } };
}
