import type { MotionPath } from "../model.ts";
import { eased } from "../animation/channels.ts";
import { pathPosition } from "../timeline.ts";
import type { PrevisActorLocomotion } from "@/lib/canvas/previs/previs-motion";

/** 水平路程保留旧人偶的保持跳变与起点缓动；竖直抬高不增加步数。 */
function sourceDistance(path: MotionPath, time: number): number {
    const points = path.points;
    let total = 0;
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1],
            b = points[i];
        if (time <= a.time) break;
        const end = Math.min(time, b.time);
        const curved = a.segmentEasing === undefined && (path.interpolation === "continuous" || (path.smooth && points.length > 2));
        if (!curved) {
            const amount = eased((end - a.time) / (b.time - a.time), a.segmentEasing ?? a.outgoingEasing ?? b.easing);
            total += Math.hypot(b.position[0] - a.position[0], b.position[2] - a.position[2]) * amount;
        } else {
            // 新画的曲线按同一原生位置求值器测量；迁入的展开直线段走上面的精确分支。
            const raw = { ...path, sections: undefined };
            let previous = pathPosition(raw, [0, 0, 0], a.time);
            for (let step = 1; step <= 32; step++) {
                const next = pathPosition(raw, [0, 0, 0], a.time + ((end - a.time) * step) / 32);
                total += Math.hypot(next.x - previous.x, next.z - previous.z);
                previous = next;
            }
        }
        if (time <= b.time) break;
    }
    return total;
}

/** 路径片段的播放时钟参与步频，分割／重定时后仍按实际前进距离迈步。 */
export function worldActorDistance(path: MotionPath | null, time: number): number {
    if (!path || path.points.length < 2) return 0;
    if (!path.sections?.length) return sourceDistance(path, time);
    let total = 0;
    for (const section of path.sections) {
        const until = Math.min(time, section.end);
        if (until <= section.start) continue;
        const source = section.from + ((section.to - section.from) * (until - section.start)) / (section.end - section.start);
        total += Math.abs(sourceDistance(path, source) - sourceDistance(path, section.from));
    }
    return total;
}

export function worldActorLocomotion(path: MotionPath | null, time: number, pathLift = 0): PrevisActorLocomotion {
    return { distance: worldActorDistance(path, time), speed: Math.max(0, (worldActorDistance(path, time + 0.05) - worldActorDistance(path, time - 0.05)) / 0.1), pathLift, travel: null };
}
