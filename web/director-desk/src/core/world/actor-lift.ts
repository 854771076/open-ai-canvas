import { assertEasing, eased, type Easing } from "../animation/channels.ts";

export interface ActorLift {
    value: number;
    keys: { id: string; time: number; value: number; easing?: Easing }[];
}

/** 独立离地通道影响悬空姿态和贴地，不与位置Y或身高比例互相替代。 */
export function actorLiftAt(lift: ActorLift | undefined, time: number): number {
    if (!lift) return 0;
    const keys = lift.keys;
    if (!keys.length) return lift.value;
    if (time <= keys[0].time) return keys[0].value;
    if (time >= keys.at(-1)!.time) return keys.at(-1)!.value;
    let low = 0,
        high = keys.length - 1;
    while (high - low > 1) {
        const middle = (low + high) >>> 1;
        if (keys[middle].time <= time) low = middle;
        else high = middle;
    }
    const a = keys[low],
        b = keys[high];
    return a.value + (b.value - a.value) * eased((time - a.time) / (b.time - a.time), a.easing);
}

export function assertActorLift(value: unknown): asserts value is ActorLift | undefined {
    if (value === undefined) return;
    const lift = value as ActorLift;
    const valid = (number: unknown) => typeof number === "number" && Number.isFinite(number) && number >= 0 && number <= 1000;
    if (!lift || typeof lift !== "object" || Array.isArray(lift) || Object.keys(lift).some((key) => !["value", "keys"].includes(key)) || !valid(lift.value) || !Array.isArray(lift.keys) || lift.keys.length > 4096)
        throw Error("离地通道需0至1000米和最多4096帧");
    const ids = new Set<string>();
    lift.keys.forEach((key, index) => {
        if (
            !key ||
            typeof key !== "object" ||
            Array.isArray(key) ||
            Object.keys(key).some((field) => !["id", "time", "value", "easing"].includes(field)) ||
            typeof key.id !== "string" ||
            !key.id ||
            key.id.trim() !== key.id ||
            Array.from(key.id).length > 200 ||
            /[\p{Cc}\p{Cs}]/u.test(key.id) ||
            ids.has(key.id) ||
            !Number.isFinite(key.time) ||
            key.time < 0 ||
            (index > 0 && key.time <= lift.keys[index - 1].time) ||
            !valid(key.value)
        )
            throw Error("离地关键帧身份、时间或高度无效");
        ids.add(key.id);
        assertEasing(key.easing);
    });
}
