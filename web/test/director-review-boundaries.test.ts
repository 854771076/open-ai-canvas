import { expect, test } from "bun:test";
import { entity, type Vec3 } from "../director-desk/src/core/model.ts";
import { createScene } from "../director-desk/src/core/scene-templates.ts";
import { checkSample, type SpatialBox } from "../director-desk/src/core/spatial/checks.ts";
import { applyBatchEdits } from "../director-desk/src/state/batch-edits.ts";
import { PathCommands } from "../director-desk/src/state/commands/path.ts";
import type { EditorCommandHost } from "../director-desk/src/state/commands/host.ts";
import { baseEntityYaw, entityPosition } from "../director-desk/src/core/timeline.ts";
import { hasEntityAnimation } from "../director-desk/src/core/animation/entity-animation.ts";
import { defaultLight } from "../director-desk/src/core/lighting/model.ts";

test("关闭出画检查仍报告遮挡，缺少机位位置才跳过遮挡", () => {
    const boxes: SpatialBox[] = [
        { id: "actor", name: "演员", kind: "actor", min: [-0.5, 0, -0.5], max: [0.5, 2, 0.5], occluder: false },
        { id: "wall", name: "墙", kind: "prop", min: [-2, 0, 2], max: [2, 3, 3], occluder: true },
    ];
    const issues = checkSample({ boxes, cameraPosition: [0, 1, 5], requiredIds: ["actor"] }, 1);
    expect(issues.filter((issue) => issue.kind === "occluded")).toMatchObject([{ time: 1, ids: ["actor", "wall"] }]);
    expect(issues.some((issue) => issue.kind === "outOfFrame")).toBe(false);
    expect(checkSample({ boxes }, 1).some((issue) => issue.kind === "occluded")).toBe(false);
});

test("仅有焦距、世界运镜或灯光关键帧的对象也属于有动画", () => {
    const camera = entity("camera", "camera", "机位");
    expect(hasEntityAnimation(camera)).toBe(false);
    camera.camera!.focalKeys = [{ time: 0, value: 35 }];
    expect(hasEntityAnimation(camera)).toBe(true);
    camera.camera!.focalKeys = [];
    expect(hasEntityAnimation(camera)).toBe(false);
    camera.camera!.worldMoves = [{ id: "move", technique: "orbit", start: 0, duration: 1 }];
    expect(hasEntityAnimation(camera)).toBe(true);
    const light = entity("prop", "light-point", "灯光");
    light.light = defaultLight("light-point");
    expect(hasEntityAnimation(light)).toBe(false);
    light.light.intensity = {
        keys: [
            { time: 0, value: 1 },
            { time: 1, value: 2 },
        ],
    };
    expect(hasEntityAnimation(light)).toBe(true);
    light.light.intensity = 2;
    light.light.colorKeys = [{ time: 0, color: "#ffffff" }];
    expect(hasEntityAnimation(light)).toBe(true);
    light.light.colorKeys = [];
    expect(hasEntityAnimation(light)).toBe(false);
});

test("批量新增演员和群演不占满时间线，首个动作可从零秒开始", () => {
    for (const assetId of ["person", "crowd"]) {
        const project = createScene();
        project.duration = 10;
        applyBatchEdits(project, [{ operation: "add_asset", assetId }]);
        const actor = project.entities.at(-1)!;
        expect(actor.clips).toEqual([]);
        applyBatchEdits(project, [{ operation: "add_action", entityId: actor.id, action: "walk", atSec: 0 }]);
        expect(actor.clips[0].start).toBe(0);
        expect(actor.clips[0].end).toBeLessThan(10);
    }
});

test("清除分割路径保留播放头位置与朝向，不重复冻结转身表演", () => {
    const project = createScene();
    const actor = entity("actor", "person", "演员");
    project.entities = [actor];
    actor.rotation = [0, 0.7, 0];
    actor.clips = [{ id: "turn", action: "turn", start: 0, end: 0.25, speed: 1, turnAmount: 1 }];
    actor.path = {
        smooth: false,
        points: [
            { time: 0, position: [0, 0, 0], heading: 0 },
            { time: 4, position: [4, 0, 0], heading: 1 },
        ],
        sections: [{ start: 1, end: 3, from: 0, to: 4 }],
    };
    const time = 2;
    const position = entityPosition(actor, time).toArray();
    const yaw = baseEntityYaw(actor, time, project);
    const clips = structuredClone(actor.clips);
    const commands = new PathCommands({
        project,
        clock: time,
        current: () => actor,
        change: (fn: () => void) => {
            fn();
            return true;
        },
        patch: () => {},
    } as unknown as EditorCommandHost);
    commands.clearPath();
    expect(actor.path).toBeNull();
    expect(actor.position).toEqual(position as Vec3);
    expect(baseEntityYaw(actor, time, project)).toBeCloseTo(yaw, 10);
    expect(actor.clips).toEqual(clips);
});

test("延后末路径点在同一次编辑中请求扩展时长，无效编辑不提交", () => {
    const project = createScene();
    const actor = entity("actor", "person", "演员");
    project.entities = [actor];
    project.duration = 2;
    actor.path = {
        smooth: false,
        points: [
            { time: 0, position: [0, 0, 0] },
            { time: 2, position: [2, 0, 0] },
        ],
    };
    let editing = false,
        extensions = 0;
    const commands = new PathCommands({
        project,
        current: () => actor,
        change: (fn: () => void) => {
            editing = true;
            fn();
            editing = false;
            return true;
        },
        extendDuration: () => {
            expect(editing).toBe(true);
            extensions++;
        },
    } as unknown as EditorCommandHost);
    commands.setPathPointTime(1, 5);
    expect(actor.path.points[1].time).toBe(5);
    expect(extensions).toBe(1);
    actor.locked = true;
    commands.setPathPointTime(1, 9);
    commands.setPathPointTime(1, Number.NaN);
    expect(actor.path.points[1].time).toBe(5);
    expect(extensions).toBe(1);
});
