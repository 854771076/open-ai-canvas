import { expect, test } from "bun:test";
import { entity, demoProject, assertProject, type MotionPath } from "../director-desk/src/core/model.ts";
import { pathPosition, pathSourceTime } from "../director-desk/src/core/timeline.ts";
import { sourcePathHeading } from "../director-desk/src/core/animation/path-heading.ts";
import { worldActorTravel } from "../director-desk/src/core/world/actor-travel.ts";
import { worldActorDistance } from "../director-desk/src/core/world/actor-locomotion.ts";
import { pathDistance } from "../director-desk/src/core/animation/path-distance.ts";
import { eased, type Easing } from "../director-desk/src/core/animation/channels.ts";

test("A→B出段覆盖曲线，源时间、短弧朝向与位移姿态在重复慢放中一致", () => {
    for (const interpolation of [undefined, "continuous"] as const) {
        for (const easing of ["linear", "smooth", "hold", { bezier: [0.2, 0.1, 0.8, 0.9] }] as Easing[]) {
            const actor = entity("actor", "world:actor", "位移人物");
            actor.path = {
                smooth: true,
                interpolation,
                points: [
                    { id: "before", time: 0, position: [-4, 0, 7], heading: 0 },
                    { id: "A", time: 1, position: [2, 0, 1], heading: 2.8, segmentEasing: easing },
                    { id: "B", time: 3, position: [8, 0, 6], heading: -2.8 },
                    { id: "after", time: 5, position: [-2, 0, 5], heading: 0 },
                ],
                sections: [
                    { start: 0, end: 4, from: 1, to: 3 },
                    { start: 6, end: 10, from: 1, to: 3 },
                ],
            };
            actor.worldActor!.travels = [{ id: "fly", style: "sword_fly", start: 1, duration: 2, height: 4 }];
            const before = JSON.stringify(actor);
            for (const time of [0, 0.5, 2, 3.99, 4, 5, 6, 7, 9.99, 10, 1]) {
                const source = pathSourceTime(actor.path, time),
                    amount = eased((source - 1) / 2, easing),
                    actual = pathPosition(actor.path, actor.position, time);
                expect(actual.x).toBeCloseTo(2 + 6 * amount, 9);
                expect(actual.y).toBe(0);
                expect(actual.z).toBeCloseTo(1 + 5 * amount, 9);
                const headingError = sourcePathHeading(actor.path, source)! - (2.8 + Math.atan2(Math.sin(-5.6), Math.cos(-5.6)) * amount);
                expect(Math.atan2(Math.sin(headingError), Math.cos(headingError))).toBeCloseTo(0, 9);
                const travel = worldActorTravel(actor, time);
                if (source > 1 && source < 3) expect(travel?.style).toBe("sword_fly");
            }
            expect(JSON.stringify(actor)).toBe(before);
            expect(pathPosition(actor.path, actor.position, 1).toArray()).toEqual(pathPosition(actor.path, actor.position, 7).toArray());
        }
    }
});

test("直线位移按精确水平路程迈步，闪现不向通用连续路程累计跳变", () => {
    const path: MotionPath = {
        smooth: true,
        interpolation: "continuous",
        points: [
            { time: 0, position: [0, 0, 0], segmentEasing: "smooth" },
            { time: 2, position: [6, 8, 0] },
        ],
    };
    expect(worldActorDistance(path, 1)).toBeCloseTo(3, 10);
    expect(pathDistance(path, 0, 2)).toBeCloseTo(10, 9);
    path.points[0].segmentEasing = "hold";
    expect(worldActorDistance(path, 1.999)).toBe(0);
    expect(pathDistance(path, 0, 2)).toBe(0);
});

test("新出段数据经过工程校验及保存恢复，无覆盖字段时保持原曲线求值", () => {
    const project = demoProject(),
        actor = entity("actor", "world:actor", "位移人物");
    project.entities.push(actor);
    actor.path = {
        smooth: true,
        interpolation: "continuous",
        points: [
            { time: 0, position: [0, 0, 0], segmentEasing: "hold" },
            { time: 2, position: [5, 0, 2] },
        ],
    };
    assertProject(project);
    const reopened = JSON.parse(JSON.stringify(project));
    assertProject(reopened);
    expect(pathPosition(reopened.entities.at(-1)!.path, [0, 0, 0], 1).toArray()).toEqual([0, 0, 0]);
    (actor.path.points[0] as unknown as { segmentEasing: string }).segmentEasing = "invalid";
    expect(() => assertProject(project)).toThrow();
    delete actor.path.points[0].segmentEasing;
    assertProject(project);
    expect(pathPosition(actor.path, [0, 0, 0], 1).toArray()).toEqual([2.5, 0, 1]);
});
