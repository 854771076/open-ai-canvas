import type { Clip, Entity } from "../model.ts";
import { isBonePath } from "./rig-definition.ts";

export interface NativeMotion {
    mode: "inPlace";
    node: string;
}
export interface NativeAnimation {
    index?: number;
    /** 首次迁入未加载的正式资源按真实名称绑定，不从旧目录顺序猜索引。 */
    name?: string;
    loop: boolean;
    motion?: NativeMotion;
    /** 源动画秒；用于保留片段前等待，裁剪／分割仍沿用 offset 的源时间。 */
    delay?: number;
    loopDuration?: number;
    completion?: "reset";
    includeEnd?: true;
}
export interface AnimationDescriptor {
    index: number;
    name: string;
    sourceName?: string;
    duration: number;
    tracks: number;
}
export const nativeAnimationLabel = (data: NativeAnimation) => (data.name === undefined ? `原生动画 ${data.index! + 1}` : data.name || "未命名动画");

/** 变速保留尚未播放的等待秒数；已经进入源动画的裁剪片段保留起点相位。 */
export function nativeDelayForSpeed(clip: Clip, speed: number): number | undefined {
    if (clip.action !== "native" || clip.native?.delay === undefined) return undefined;
    const offset = clip.offset ?? 0,
        phase = offset - clip.native.delay;
    if (phase >= 0) return undefined;
    const delay = offset - phase * (speed / clip.speed);
    if (!Number.isFinite(delay) || delay < 0) throw Error("原生动画等待时钟超出可表示范围");
    return delay;
}
export interface ModelNodeDescriptor {
    path: string;
    name: string;
    parent: string | null;
    kind: string;
    positionAnimated: boolean;
    editable?: boolean;
    geometryId?: number;
}

/** Pure project validation; source existence is checked after resource loading. */
export function assertNativeClip(clip: Clip, external: boolean) {
    if (clip.action !== "native") {
        if (clip.native !== undefined) throw Error("仅原生动画片段可包含动画来源");
        return;
    }
    const data = clip.native;
    if (!external || !data || typeof data !== "object" || Array.isArray(data) || Object.keys(data).some((key) => !["index", "name", "loop", "motion", "delay", "loopDuration", "completion", "includeEnd"].includes(key)) || typeof data.loop !== "boolean")
        throw Error("原生动画需要导入模型、有效动画索引及循环设置");
    const indexed = data.index !== undefined,
        named = data.name !== undefined;
    if (indexed === named || (indexed && (!Number.isSafeInteger(data.index) || data.index! < 0)) || (named && (typeof data.name !== "string" || data.name.length > 200))) throw Error("原生动画必须用有效索引或真实名称唯一定位");
    if (
        (data.delay !== undefined && (!Number.isFinite(data.delay) || data.delay < 0)) ||
        (data.loopDuration !== undefined && (!Number.isFinite(data.loopDuration) || data.loopDuration <= 0 || !data.loop)) ||
        (data.completion !== undefined && data.completion !== "reset") ||
        (data.includeEnd !== undefined && data.includeEnd !== true)
    )
        throw Error("原生动画时钟或结束行为无效");
    if (data.motion !== undefined) {
        const motion = data.motion;
        if (!motion || typeof motion !== "object" || Array.isArray(motion) || Object.keys(motion).some((key) => !["mode", "node"].includes(key)) || motion.mode !== "inPlace" || !isBonePath(motion.node))
            throw Error("走位控制需要有效的源节点路径和 inPlace 模式");
    }
    if (!Number.isFinite((clip.end - clip.start) * clip.speed + (clip.offset ?? 0))) throw Error("原生动画采样范围超出可表示数值");
}
export function assertNativeBindings(entity: Entity, animations: readonly AnimationDescriptor[], nodes: readonly Pick<ModelNodeDescriptor, "path">[] = []) {
    for (const clip of entity.clips)
        if (clip.action === "native") {
            assertNativeClip(clip, !!entity.external);
            assertAnimationBinding(clip.native!, animations, nodes);
        }
}
export function assertAnimationBinding(data: NativeAnimation, animations: readonly AnimationDescriptor[], nodes: readonly Pick<ModelNodeDescriptor, "path">[] = []) {
    resolveNativeAnimation(data, animations);
    if (data.motion && !nodes.some((n) => n.path === data.motion!.node)) throw Error("走位参考点不存在于源模型");
}
export function resolveNativeAnimation(data: NativeAnimation, animations: readonly AnimationDescriptor[]) {
    const source = animations.find((item) => (data.name !== undefined ? (item.sourceName ?? item.name) === data.name : item.index === data.index));
    if (!source || !Number.isFinite(source.duration) || source.duration <= 0 || source.tracks < 1) throw Error(`原生动画${data.name ? `「${data.name}」` : ""}不存在或没有可播放内容`);
    return source;
}
/** Half-open timeline interval, preserving source offset across split/move/trim. */
export function nativeSample(entity: Entity, time: number, animations: readonly AnimationDescriptor[] = []) {
    // 相邻片段先选右段，只有没有活动片段时才补充已声明的终点采样。
    const active = entity.clips.find((c) => c.start <= time && time < c.end);
    const clip = active ?? entity.clips.find((c) => c.action === "native" && c.native?.includeEnd && time === c.end);
    if (clip?.action !== "native") return null;
    const data = clip.native!;
    let at = Math.max(0, (time - clip.start) * clip.speed + (clip.offset ?? 0) - (data.delay ?? 0));
    if (data.loopDuration !== undefined) at %= data.loopDuration;
    const source = data.name !== undefined || data.completion === "reset" ? resolveNativeAnimation(data, animations) : null;
    const index = data.completion === "reset" && !data.loop && at >= source!.duration ? null : (source?.index ?? data.index!);
    return { index, loop: data.loop, time: at, ...(data.motion ? { motion: { ...data.motion } } : {}) };
}
export function nativeSourceTime(time: number, duration: number, loop: boolean) {
    if (!Number.isFinite(time) || time < 0 || !Number.isFinite(duration) || duration <= 0) throw Error("原生动画采样时间或时长无效");
    return loop ? time % duration : Math.min(time, duration);
}
