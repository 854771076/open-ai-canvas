import { Euler, PerspectiveCamera, Quaternion, Vector3 } from "three";
import { resolvePrevisViewDirection, resolvePrevisViewUp } from "@/lib/canvas/previs/previs-view-modes";
import { PREVIS_KEYFRAME_EPSILON, resolvePrevisKeyframeProgress } from "@/lib/canvas/previs/previs-scene";
import { rollPrevisUp } from "@/lib/canvas/previs/previs-camera-moves";
import type { PrevisKeyframeEasing } from "@/types/previs";
import type { Vec3 } from "../model.ts";

/** 取景上方向独立于 lookAt；使用四元数短弧插值保留旧摄影机的俯仰和荷兰角。 */
export interface CameraUpRotation {
    keys: { id: string; time: number; rotation: Vec3; easing?: PrevisKeyframeEasing }[];
}
export function assertCameraUpRotation(value: unknown): asserts value is CameraUpRotation | undefined {
    if (value === undefined) return;
    const track = value as CameraUpRotation;
    const v3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
    if (!track || Object.keys(track).some((key) => key !== "keys") || !Array.isArray(track.keys) || track.keys.length > 4096) throw Error("机位取景上方向轨道无效");
    const ids = new Set<string>();
    for (const [index, key] of track.keys.entries()) {
        if (
            !key ||
            Object.keys(key).some((field) => !["id", "time", "rotation", "easing"].includes(field)) ||
            typeof key.id !== "string" ||
            !/^[\p{L}\p{N}_:.-]{1,200}$/u.test(key.id) ||
            ids.has(key.id) ||
            !Number.isFinite(key.time) ||
            key.time < 0 ||
            (index > 0 && key.time <= track.keys[index - 1].time) ||
            !v3(key.rotation) ||
            (key.easing !== undefined && !["linear", "smooth", "step"].includes(key.easing))
        )
            throw Error("机位取景关键帧标识、角度或时间无效");
        ids.add(key.id);
    }
}
export function cameraUpRotationAt(track: CameraUpRotation, time: number, base: Vec3): Vec3 {
    const keys = track.keys;
    if (!keys.length) return base;
    if (time <= keys[0].time) return keys[0].rotation;
    if (time >= keys.at(-1)!.time) return keys.at(-1)!.rotation;
    let low = 0,
        high = keys.length - 1;
    while (high - low > 1) {
        const middle = (low + high) >>> 1;
        if (keys[middle].time <= time) low = middle;
        else high = middle;
    }
    const a = keys[low],
        b = keys[high];
    const amount = resolvePrevisKeyframeProgress((time - a.time) / Math.max(b.time - a.time, PREVIS_KEYFRAME_EPSILON), a.easing);
    const rotation = new Quaternion().setFromEuler(new Euler(...a.rotation)).slerp(new Quaternion().setFromEuler(new Euler(...b.rotation)), amount);
    return new Euler().setFromQuaternion(rotation).toArray().slice(0, 3) as Vec3;
}

/** 共线或焦点重合时复用世界引擎的取景退化规则，不能依赖 Three 的微小扰动改变构图。 */
export function lookAtWithCameraUp(camera: PerspectiveCamera, target: Vec3, rotation: Vec3, roll = 0) {
    const direction = resolvePrevisViewDirection(rotation, camera.position.toArray() as Vec3, target);
    camera.up.set(...rollPrevisUp(resolvePrevisViewUp(rotation, direction), direction, roll));
    camera.lookAt(camera.position.clone().add(new Vector3(...direction)));
}
