import type { Entity, Vec3 } from "../model.ts";
import type { Object3D } from "three";
import { eased } from "./channels.ts";

/** 绝对比例按起点缓动采样，二分定位保证密集迁入轨道随机跳播成本有界。 */
export function entityScaleAt(entity: Entity, time: number): Vec3 {
    const keys = entity.scaleAnimation?.keys;
    if (!keys) return [...entity.scale];
    if (time <= keys[0].time) return [...keys[0].scale];
    if (time >= keys.at(-1)!.time || Number.isNaN(time)) return [...keys.at(-1)!.scale];
    let low = 0,
        high = keys.length - 1;
    while (high - low > 1) {
        const middle = (low + high) >>> 1;
        if (keys[middle].time <= time) low = middle;
        else high = middle;
    }
    const a = keys[low],
        b = keys[high],
        amount = eased((time - a.time) / (b.time - a.time), a.easing);
    // 正比例从较小端累加，避免极小比例乘权重下溢为零或大比例相减丢失尾端。
    return a.scale.map((value, axis) => Math.min(value, b.scale[axis]) + Math.abs(b.scale[axis] - value) * (value <= b.scale[axis] ? amount : 1 - amount)) as Vec3;
}

/** 模型运行时可能带有人物高度等归一化因子，使用比例替换而不覆盖已有因子。 */
export function applyEntityScale(root: Object3D, entity: Entity, time: number): void {
    if (!entity.scaleAnimation) return;
    const scale = entityScaleAt(entity, time);
    root.scale.set((root.scale.x / entity.scale[0]) * scale[0], (root.scale.y / entity.scale[1]) * scale[1], (root.scale.z / entity.scale[2]) * scale[2]);
}

export function freezeEntityScale(entity: Entity, time: number): void {
    entity.scale = entityScaleAt(entity, time);
    delete entity.scaleAnimation;
}

/** 属性和变换手柄以播放头比例为参照，整体缩放轨道，保留所有时间和缓动。 */
export function setEntityScaleAt(entity: Entity, time: number, value: Vec3): void {
    if (value.some((number) => !Number.isFinite(number) || number <= 0)) throw Error("缩放比例必须为有限正数");
    if (!entity.scaleAnimation) {
        entity.scale = [...value];
        return;
    }
    const current = entityScaleAt(entity, time);
    const keys = entity.scaleAnimation.keys.map((key) => ({ ...key, scale: key.scale.map((number, axis) => (number / current[axis]) * value[axis]) as Vec3 }));
    if (keys.some((key) => key.scale.some((number) => !Number.isFinite(number) || number <= 0))) throw Error("缩放轨道超出可表示范围");
    entity.scaleAnimation = { ...entity.scaleAnimation, keys };
}
