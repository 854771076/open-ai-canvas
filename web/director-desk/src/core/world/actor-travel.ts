import type { PrevisActorTravel } from "@/types/previs";
import { evaluatePrevisTravelAt, PREVIS_TRAVEL_STYLES } from "@/lib/canvas/previs/previs-travel";
import type { Entity } from "../model.ts";
import { pathPosition, pathSourceTime } from "../timeline.ts";

/** 位移姿态使用路径源时钟；片段分割、停留和变速不能让起飞与位置脱节。 */
export function worldActorTravel(entity: Entity, time: number) {
    if (!entity.worldActor?.travels?.length) return null;
    const path = entity.path;
    const source = path?.sections?.length ? { ...path, sections: undefined } : path;
    return evaluatePrevisTravelAt(entity.worldActor?.travels, path ? pathSourceTime(path, time) : time, (at) => pathPosition(source, entity.position, at).toArray());
}

export function assertWorldActorTravels(value: unknown): asserts value is PrevisActorTravel[] | undefined {
    if (value === undefined) return;
    if (!Array.isArray(value) || value.length > 32) throw Error("世界人偶最多32个位移段");
    const ids = new Set<string>();
    for (const travel of value) {
        if (
            !travel ||
            typeof travel !== "object" ||
            Array.isArray(travel) ||
            Object.keys(travel).some((key) => !["id", "style", "start", "duration", "height"].includes(key)) ||
            typeof travel.id !== "string" ||
            !travel.id ||
            travel.id.trim() !== travel.id ||
            Array.from(travel.id).length > 200 ||
            /[\p{Cc}\p{Cs}]/u.test(travel.id) ||
            ids.has(travel.id) ||
            !PREVIS_TRAVEL_STYLES.some((style) => style.value === travel.style) ||
            !Number.isFinite(travel.start) ||
            travel.start < 0 ||
            travel.start > 3600 ||
            !Number.isFinite(travel.duration) ||
            travel.duration < 0.1 ||
            travel.duration > 60 ||
            (travel.height !== undefined && (!Number.isFinite(travel.height) || travel.height < 0 || travel.height > 1000))
        )
            throw Error("世界人偶位移身份、类型、时间或高度无效");
        ids.add(travel.id);
    }
}
