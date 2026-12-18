import { expect, test } from "bun:test";
import { entity } from "../director-desk/src/core/model.ts";
import { worldTravelSpans, retimeWorldTravel, assertWorldTravelRange } from "../director-desk/src/core/world/actor-travel-timeline.ts";
import { worldActorTravel } from "../director-desk/src/core/world/actor-travel.ts";

function fixture() {
    const actor = entity("actor", "world:actor", "御剑演员");
    actor.worldActor!.travels = [{ id: "fly", style: "sword_fly", start: 1, duration: 2, height: 3 }];
    actor.path = {
        smooth: false,
        points: [
            { time: 0, position: [0, 0, 0] },
            { time: 6, position: [0, 0, 6] },
        ],
        sections: [
            { start: 2, end: 6, from: 0, to: 4 },
            { start: 8, end: 12, from: 0, to: 4 },
        ],
    };
    return actor;
}

test("位移姿态映射到重复播放区间，停留按实际源时钟显示", () => {
    const actor = fixture(),
        travel = actor.worldActor!.travels![0];
    expect(worldTravelSpans(actor, travel, 14).map((s) => [s.start, s.end, Boolean(s.hold), s.sectionIndex])).toEqual([
        [3, 5, false, 0],
        [9, 11, false, 1],
    ]);
    travel.duration = 4;
    const spans = worldTravelSpans(actor, travel, 14);
    expect(spans.map((s) => [s.start, s.end, Boolean(s.hold)])).toEqual([
        [3, 6, false],
        [6, 8, true],
        [9, 12, false],
        [12, 14, true],
    ]);
    for (const span of spans) expect(worldActorTravel(actor, (span.start + span.end) / 2)?.style).toBe("sword_fly");
    expect(spans[0].trimEnd).toBe(false);
    actor.path!.sections![0] = { start: 2, end: 6, from: 2, to: 4 };
    expect(worldTravelSpans(actor, travel, 14)[0]).toMatchObject({ start: 0, end: 2, hold: true });
    actor.path!.sections = [{ start: 0, end: 5, from: 0, to: 0.5 }];
    expect(worldTravelSpans(actor, travel, 14)).toEqual([]);
});

test("播放时间拖动换算为源时间，两侧裁剪保留路径与稳定身份", () => {
    const actor = fixture();
    actor.path!.sections = [{ start: 0, end: 12, from: 0, to: 6 }];
    const before = JSON.stringify(actor);
    const moved = retimeWorldTravel(actor, "fly", 1, "move", 24, 14, 0);
    expect(moved[0]).toEqual({ id: "fly", style: "sword_fly", start: 1.5, duration: 2, height: 3 });
    expect(retimeWorldTravel(actor, "fly", 1, "end", 24, 14, 0)[0].duration).toBe(2.5);
    expect(retimeWorldTravel(actor, "fly", 1, "start", 24, 14, 0)[0]).toMatchObject({ start: 1.5, duration: 1.5 });
    expect(retimeWorldTravel(actor, "fly", 100, "move", 24, 14, 0)[0]).toMatchObject({ start: 4, duration: 2 });
    expect(JSON.stringify(actor)).toBe(before);
    actor.worldActor!.travels!.push({ id: "next", style: "float", start: 3.5, duration: 1 });
    expect(() => retimeWorldTravel(actor, "fly", 2, "move", 24, 14, 0)).toThrow("重叠");
    expect(() => retimeWorldTravel(actor, "missing", 1, "move", 24, 14, 0)).toThrow();
    expect(() => retimeWorldTravel(actor, "fly", Number.NaN, "move", 24, 14, 0)).toThrow();
    expect(() => assertWorldTravelRange(actor, { ...actor.worldActor!.travels![0], start: 2 }, 14)).toThrow("重叠");
    expect(() => assertWorldTravelRange(actor, { ...actor.worldActor!.travels![0], start: 5 }, 14)).toThrow("源时间");
});
