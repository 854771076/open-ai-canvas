import { Object3D, Vector3 } from "three";
import { evaluatePrevisCameraLayers, type PrevisCameraState } from "@/lib/canvas/previs/previs-camera-moves";
import { PREVIS_CAMERA_MAX_MOVES, PREVIS_CAMERA_FOLLOW_SIDES, PREVIS_CAMERA_FOLLOW_SHOT_SIZES, resolvePrevisCameraTechnique } from "@/lib/canvas/previs/previs-camera-techniques";
import type { PrevisCameraMoveSegment } from "@/types/previs";
import { aspectNumber, type Entity, type Project, type Vec3 } from "../model.ts";
import { entityPosition, entityYaw } from "../timeline.ts";
import { applyEntityRotation } from "../animation/entity-rotation.ts";
import { actorLiftAt } from "./actor-lift.ts";
import { entityScaleAt } from "../animation/entity-scale.ts";
import { worldActorTravel } from "./actor-travel.ts";

export function assertWorldCameraMoves(value: unknown, project: Project): asserts value is PrevisCameraMoveSegment[] | undefined {
    if (value === undefined) return;
    if (!Array.isArray(value) || value.length > PREVIS_CAMERA_MAX_MOVES) throw Error("世界运镜必须为不超过 24 段的数组");
    const ids = new Set<string>();
    for (const move of value) {
        const info = resolvePrevisCameraTechnique(move?.technique);
        if (!move || Object.keys(move).some((key) => !["id", "technique", "start", "duration", "easing", "subjectId", "params"].includes(key)) || typeof move.id !== "string" || !/^[\p{L}\p{N}_:.-]{1,120}$/u.test(move.id) || ids.has(move.id) || !info)
            throw Error("世界运镜标识重复、手法或字段无效");
        ids.add(move.id);
        if (!Number.isFinite(move.start) || move.start < 0 || !Number.isFinite(move.duration) || move.duration < 0.1 || move.duration > 60 || move.start + move.duration > project.duration + 1e-6) throw Error("世界运镜超出戏段范围");
        if (move.easing !== undefined && !["linear", "smooth", "ease_in", "ease_out"].includes(move.easing)) throw Error("世界运镜缓动无效");
        if ((info.subject === "required" && !move.subjectId) || (info.subject === "none" && move.subjectId) || (move.subjectId !== undefined && !project.entities.some((entity) => entity.id === move.subjectId && entity.kind !== "camera" && !entity.light)))
            throw Error("世界运镜主体不存在或类型不符");
        const subject = project.entities.find((entity) => entity.id === move.subjectId);
        if (subject?.handBinding || subject?.kind === "crowd") throw Error("群演及手持绑定的世界运镜主体尚未适配");
        if (move.params !== undefined) {
            if (!move.params || typeof move.params !== "object" || Array.isArray(move.params)) throw Error("世界运镜参数无效");
            for (const [key, value] of Object.entries(move.params)) {
                const spec = info.params.find((param) => param.key === key);
                if (
                    !spec ||
                    (spec.kind === "number"
                        ? typeof value !== "number" || !Number.isFinite(value) || value < spec.min || value > spec.max
                        : spec.kind === "side"
                          ? !PREVIS_CAMERA_FOLLOW_SIDES.some((side) => side.value === value)
                          : !PREVIS_CAMERA_FOLLOW_SHOT_SIZES.some((size) => size.value === value))
                )
                    throw Error("世界运镜参数不在手法允许的范围内");
            }
        }
    }
}

/** 主体随原生路径和朝向求值，不用只含基础摆位的旧投影冒充运动主体。 */
type SubjectMetrics = { height: number; scale: Vec3 };
export function worldCameraSubject(project: Project, id: string, time: number, metrics?: SubjectMetrics) {
    const entity = project.entities.find((item) => item.id === id && item.kind !== "camera" && !item.light);
    if (!entity) return null;
    const root = new Object3D();
    root.position.copy(entityPosition(entity, time));
    root.rotation.set(entity.rotation[0], entity.kind === "actor" || entity.kind === "crowd" ? entityYaw(entity, time, project) : entity.rotation[1], entity.rotation[2]);
    root.scale.set(...entity.scale);
    // 运行时尺寸已含动态缩放；先还原其归一化因子，避免共用变换求值再乘一次。
    if (metrics) root.scale.multiply(new Vector3(...metrics.scale).divide(new Vector3(...entityScaleAt(entity, time))));
    applyEntityRotation(root, entity, time);
    const travel = worldActorTravel(entity, time);
    // 跟拍继承飞行高度，但保留旧规则：连跳时镜头不跟随每次起落颠簸。
    root.position.y += Math.max(actorLiftAt(entity.worldActor?.lift, time), travel && travel.style !== "jump" ? Math.max(0, travel.lift) : 0) * Math.abs(root.scale.y);
    const forward = new Vector3(0, 0, 1).applyQuaternion(root.quaternion);
    forward.y = 0;
    if (forward.lengthSq() < 1e-12) forward.set(0, 0, 1);
    return { root: root.position.toArray() as Vec3, forward: forward.normalize().toArray() as Vec3, height: Math.max(0.2, metrics?.height ?? entity.height * Math.abs(root.scale.y)) };
}

export function worldCameraState(project: Project, entity: Entity, time: number, base: PrevisCameraState, metrics?: (id: string) => SubjectMetrics | undefined): PrevisCameraState {
    const cache = new Map<string, SubjectMetrics | undefined>();
    return evaluatePrevisCameraLayers(base, entity.camera?.worldMoves, time, {
        aspect: aspectNumber(project.aspect),
        resolveSubject: (id, at) => {
            if (!cache.has(id)) cache.set(id, metrics?.(id));
            return worldCameraSubject(project, id, at, cache.get(id));
        },
    });
}
