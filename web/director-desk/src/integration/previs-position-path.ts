import type { PrevisObject } from "@/types/previs";
import type { MotionPath } from "../core/model.ts";
import { PREVIS_KEYFRAME_EPSILON } from "@/lib/canvas/previs/previs-scene";

/** 直接迁移旧求值器使用的展开帧，不按配方重新生成曲线或重新定时。 */
export function migratedPositionPath(source: Pick<PrevisObject, "name" | "keyframes" | "motionPath">, label: string): MotionPath | null {
    const keys = source.keyframes;
    if (!keys.length) {
        if (source.motionPath) throw Error(`「${source.name}」的路径缺少已展开关键帧`);
        return null;
    }
    const ids = new Set<string>();
    for (const [index, key] of keys.entries()) {
        const transform = key.transform;
        if (
            !key.id ||
            ids.has(key.id) ||
            !Number.isFinite(key.time) ||
            key.time < 0 ||
            (index > 0 && key.time <= keys[index - 1].time) ||
            !transform ||
            ![transform.position, transform.rotation, transform.scale].every((v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite))
        )
            throw Error(`「${source.name}」的${label}关键帧无效或时间未递增`);
        ids.add(key.id);
        if (index > 0 && key.time - keys[index - 1].time < PREVIS_KEYFRAME_EPSILON) throw Error(`「${source.name}」的${label}关键帧间隔小于1毫秒，需先合并过密关键帧`);
        if (key.easing !== undefined && !["linear", "smooth", "step"].includes(key.easing)) throw Error(`「${source.name}」的${label}缓动尚未适配`);
    }
    return {
        smooth: false,
        points: keys.map((key, index) => {
            const easing = keys[Math.max(0, index - 1)].easing;
            return {
                id: key.id,
                time: key.time,
                position: [...key.transform.position],
                // 旧缓动属于起点，原生位置路径的 easing 属于终点。
                easing: easing === "step" ? "hold" : (easing ?? "linear"),
            };
        }),
    };
}
