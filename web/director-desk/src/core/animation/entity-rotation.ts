import * as T from "three";
import type { Entity, RotationAnimation, Vec3 } from "../model.ts";
import { eased } from "./channels.ts";
import { entityPosition, shiftPath } from "../timeline.ts";
import { applyEntityScale } from "./entity-scale.ts";

/** 默认保留逐轴多圈角度；短弧轨道用四元数插值，结果仍是相对基座的角度。 */
export function rotationDegreesAt(animation: RotationAnimation, time: number): Vec3 {
    const keys = animation.keys;
    if (time <= keys[0].time) return keys[0].degrees;
    if (time >= keys.at(-1)!.time || Number.isNaN(time)) return keys.at(-1)!.degrees;
    // 迁入的展开曲线可能含大量旋转帧，逐帧采样按有序时间二分，避免线性扫描。
    let low = 0,
        high = keys.length - 1;
    while (high - low > 1) {
        const middle = (low + high) >>> 1;
        if (keys[middle].time <= time) low = middle;
        else high = middle;
    }
    const previous = keys[low],
        next = keys[high];
    const amount = eased((time - previous.time) / (next.time - previous.time), previous.easing);
    if (animation.interpolation === "quaternion") {
        const a = new T.Quaternion().setFromEuler(new T.Euler(...(previous.degrees.map(T.MathUtils.degToRad) as Vec3)));
        const b = new T.Quaternion().setFromEuler(new T.Euler(...(next.degrees.map(T.MathUtils.degToRad) as Vec3)));
        const result = new T.Euler().setFromQuaternion(a.slerp(b, amount));
        return [result.x, result.y, result.z].map(T.MathUtils.radToDeg) as Vec3;
    }
    return previous.degrees.map((angle, axis) => T.MathUtils.lerp(angle, next.degrees[axis], amount)) as Vec3;
}

/** 冻结当前完整朝向，并把轴心造成的位移平移到原路径，保留当前位置与路径节奏。 */
export function freezeEntityRotation(entity: Entity, time: number): void {
    if (!entity.rotationAnimation) return;
    const root = new T.Object3D();
    const position = entityPosition(entity, time);
    root.position.copy(position);
    root.rotation.set(...entity.rotation);
    root.scale.set(...entity.scale);
    applyEntityRotation(root, entity, time);
    shiftPath(entity, root.position.sub(position));
    entity.rotation = [root.rotation.x, root.rotation.y, root.rotation.z];
    delete entity.rotationAnimation;
}

/** 旋转和缩放共用时间拖动规则，不改变数值、缓动和帧身份。 */
export function retimeTransformAnimation<T extends { keys: { time: number }[] }>(animation: T, delta: number, fps: number, keyIndex?: number): T {
    if (!Number.isFinite(delta) || !Number.isFinite(fps) || fps <= 0) throw Error("关键帧时间无效");
    const frame = 1 / fps;
    const keys = animation.keys.map((key) => ({ ...key }));
    if (keyIndex === undefined) {
        const shift = Math.max(-keys[0].time, Math.round(delta * fps) * frame);
        keys.forEach((key) => {
            key.time += shift;
        });
    } else {
        if (!Number.isInteger(keyIndex) || !keys[keyIndex]) throw Error("关键帧不存在");
        const previous = keys[keyIndex - 1];
        const next = keys[keyIndex + 1];
        const requested = keys[keyIndex].time + Math.round(delta * fps) * frame;
        const minimum = previous ? previous.time + Math.min(frame, (keys[keyIndex].time - previous.time) / 2) : 0;
        const maximum = next ? next.time - Math.min(frame, (next.time - keys[keyIndex].time) / 2) : Infinity;
        keys[keyIndex].time = Math.max(minimum, Math.min(maximum, requested));
    }
    return { ...animation, keys };
}

/** Keep a local pivot fixed in world space while the object rotates on top of its path. */
export function applyEntityRotation(root: T.Object3D, entity: Entity, time: number): void {
    applyEntityScale(root, entity, time);
    const animation = entity.rotationAnimation;
    if (!animation) return;
    const base = root.quaternion.clone();
    const pivot = new T.Vector3(...animation.pivot).multiply(root.scale);
    const worldOffset = pivot.clone().applyQuaternion(base);
    const angles = rotationDegreesAt(animation, time).map(T.MathUtils.degToRad) as Vec3;
    root.quaternion.multiply(new T.Quaternion().setFromEuler(new T.Euler(...angles)));
    root.position.add(worldOffset.sub(pivot.applyQuaternion(root.quaternion)));
}
