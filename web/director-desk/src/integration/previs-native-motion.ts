import type { PrevisObject } from "@/types/previs";
import type { Clip } from "../core/model.ts";

/** 旧活动文件动画持续作用于整场：起播前采样零帧，自定义周期以源动画秒计。 */
export function migratedModelMotion(object: PrevisObject, duration: number): Clip[] {
    if (!object.activeMotionClipId) return [];
    if (object.kind !== "model" || !object.storageKey?.startsWith("resource:")) throw Error(`「${object.name}」的活动动画需要独立正式模型，标准人偶表演仍待迁移`);
    const matches = object.motionClips?.filter((item) => item.id === object.activeMotionClipId) ?? [];
    if (matches.length !== 1) throw Error(`「${object.name}」的活动动画片段缺失或标识重复`);
    const motion = matches[0],
        delay = motion.start * motion.playbackRate;
    if (
        typeof motion.sourceAnimation !== "string" ||
        motion.sourceAnimation.length > 200 ||
        !Number.isFinite(motion.start) ||
        motion.start < 0 ||
        !Number.isFinite(motion.duration) ||
        motion.duration <= 0 ||
        !Number.isFinite(motion.playbackRate) ||
        motion.playbackRate <= 0 ||
        !Number.isFinite(delay) ||
        typeof motion.loop !== "boolean"
    )
        throw Error(`「${object.name}」的活动动画时钟无效`);
    return [
        {
            id: motion.id,
            name: motion.name || motion.sourceAnimation || "模型动画",
            start: 0,
            end: duration,
            action: "native",
            speed: motion.playbackRate,
            blendIn: 0,
            native: { name: motion.sourceAnimation, loop: motion.loop, delay, completion: "reset", includeEnd: true, ...(motion.loop ? { loopDuration: motion.duration } : {}) },
        },
    ];
}
