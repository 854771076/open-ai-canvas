import type { PrevisObject } from "@/types/previs";
import type { MotionPath, RotationAnimation, ScaleAnimation } from "../core/model.ts";
import { migratedPositionPath } from "./previs-position-path.ts";
import { isPrevisStandardActor } from "@/lib/canvas/previs/previs-mannequin-profile";

/** 变换轨道与演员骨骼表演分开迁移；尚未适配的离地语义不能静默丢弃。 */
export function migratedObjectPath(object: PrevisObject): MotionPath | null {
    const path = migratedPositionPath(object, "对象位置");
    if (!path) return null;
    if ((object.kind === "actor" || object.primitive === "character") && !isPrevisStandardActor(object)) throw Error(`「${object.name}」的外部演员动作或骨骼时间线尚未适配`);
    for (const key of object.keyframes) {
        if (key.lift !== undefined && key.lift !== 0 && !isPrevisStandardActor(object)) throw Error(`「${object.name}」的离地关键帧尚未适配`);
    }
    return path;
}

/** 首次迁入只复制已展开的比例帧，不能依据路径配方重新生成时间或改写缓动。 */
export function migratedObjectScale(object: PrevisObject): ScaleAnimation | undefined {
    const keys = object.keyframes;
    if (!keys.length || keys.every((key) => key.transform.scale.every((value, axis) => value === keys[0].transform.scale[axis]))) return undefined;
    if (keys.length > 4096) throw Error(`「${object.name}」的缩放关键帧超过4096帧，请先精简`);
    return { keys: keys.map((key) => ({ id: key.id, time: key.time, scale: [...key.transform.scale], easing: key.easing === "step" ? "hold" : (key.easing ?? "linear") })) };
}

/** 位置和旋转仍为独立原生轨道；基座归零，避免把旧绝对角度叠加两遍。 */
export function migratedObjectRotation(object: PrevisObject): RotationAnimation | undefined {
    const keys = object.keyframes;
    if (!keys.length || keys.every((key) => key.transform.rotation.every((value, axis) => value === keys[0].transform.rotation[axis]))) return undefined;
    if (keys.length > 4096) throw Error(`「${object.name}」的旋转关键帧超过4096帧，请先精简`);
    return {
        interpolation: "quaternion",
        pivot: [0, 0, 0],
        keys: keys.map((key) => ({ id: key.id, time: key.time, degrees: key.transform.rotation.map((angle) => (angle * 180) / Math.PI) as [number, number, number], easing: key.easing === "step" ? "hold" : (key.easing ?? "linear") })),
    };
}
