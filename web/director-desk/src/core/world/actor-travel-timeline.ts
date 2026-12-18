import type { PrevisActorTravel } from "@/types/previs";
import type { Entity } from "../model.ts";
import { assertWorldActorTravels } from "./actor-travel.ts";

export interface WorldTravelSpan {
    start: number;
    end: number;
    sectionIndex?: number;
    hold?: boolean;
    trimStart?: boolean;
    trimEnd?: boolean;
}

/** 按实际路径源时钟投影；同一源段可重复出现，片段间停留继续保持末端姿态。 */
export function worldTravelSpans(entity: Entity, travel: PrevisActorTravel, duration: number): WorldTravelSpan[] {
    const end = travel.start + travel.duration;
    if (!entity.path?.sections?.length) return [{ start: travel.start, end, trimStart: true, trimEnd: true }];
    const sections = entity.path.sections.map((section, index) => ({ ...section, index })).sort((a, b) => a.start - b.start);
    const spans: WorldTravelSpan[] = [];
    const hold = (start: number, until: number, source: number) => {
        if (until > start && source >= travel.start && source <= end) spans.push({ start, end: until, hold: true });
    };
    hold(0, sections[0].start, sections[0].from);
    sections.forEach((section, index) => {
        const a = Math.max(travel.start, section.from),
            b = Math.min(end, section.to);
        const scale = (section.end - section.start) / (section.to - section.from);
        if (b > a) spans.push({ start: section.start + (a - section.from) * scale, end: section.start + (b - section.from) * scale, sectionIndex: section.index, trimStart: a === travel.start, trimEnd: b === end });
        hold(section.end, sections[index + 1]?.start ?? Math.max(duration, section.end), section.to);
    });
    return spans;
}

/** 从手势起点求候选源段；先完整校验再返回，失败不会破坏上一个有效拖动位置。 */
export function retimeWorldTravel(entity: Entity, id: string, delta: number, edge: "move" | "start" | "end", fps: number, projectDuration: number, sectionIndex?: number): PrevisActorTravel[] {
    const travels = entity.worldActor?.travels;
    const travel = travels?.find((item) => item.id === id);
    if (!travel || !Number.isFinite(delta) || !Number.isFinite(fps) || fps <= 0) throw Error("位移姿态或拖动时间无效");
    let rate = 1;
    if (entity.path?.sections?.length) {
        const section = sectionIndex === undefined ? undefined : entity.path.sections[sectionIndex];
        if (!section) throw Error("请选择位移的运动区间，停留区间请在动作页编辑");
        rate = (section.to - section.from) / (section.end - section.start);
    }
    if (!Number.isFinite(rate) || rate <= 0) throw Error("路径源时钟无效");
    const limit = entity.path?.points.at(-1)?.time ?? projectDuration;
    const minimum = Math.max(0.1, rate / fps);
    const clamp = (value: number, min: number, max: number) => {
        if (!Number.isFinite(max) || max < min) throw Error("源范围不足，请先在动作页调整位移时间");
        return Math.max(min, Math.min(max, value));
    };
    const next = { ...travel };
    if (edge === "move") next.start = clamp(travel.start + delta * rate, 0, Math.min(3600, limit - travel.duration));
    else if (edge === "start") {
        const end = travel.start + travel.duration;
        if (end > limit + 1e-8) throw Error("位移已超出路径源范围，请先在动作页调整");
        next.start = clamp(travel.start + delta * rate, Math.max(0, end - 60), Math.min(3600, end - minimum));
        next.duration = end - next.start;
    } else next.duration = clamp(travel.duration + delta * rate, minimum, Math.min(60, limit - travel.start));
    assertWorldTravelRange(entity, next, projectDuration);
    return travels!.map((item) => (item.id === id ? next : item));
}

/** 数字输入与拖动共用源区间约束；不改路径，也不静默改写相邻姿态。 */
export function assertWorldTravelRange(entity: Entity, travel: PrevisActorTravel, projectDuration: number) {
    assertWorldActorTravels([travel]);
    const limit = entity.path?.points.at(-1)?.time ?? projectDuration;
    if (travel.start + travel.duration > limit + 1e-8) throw Error("位移姿态超出路径源时间范围");
    for (const other of entity.worldActor?.travels ?? []) if (other.id !== travel.id && travel.start < other.start + other.duration - 1e-8 && other.start < travel.start + travel.duration - 1e-8) throw Error("位移姿态时间重叠，请调整到空闲源区间");
}
