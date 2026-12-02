import { expect, test } from "bun:test";
import { compileCampath } from "../director-desk/src/core/cinematography/campath.ts";
import { numberAt } from "../director-desk/src/core/animation/channels.ts";
import { demoProject } from "../director-desk/src/core/model.ts";
import { SceneCommands } from "../director-desk/src/state/commands/scene.ts";
import type { EditorCommandHost } from "../director-desk/src/state/commands/host.ts";

test("运镜 DSL 缺少坐标、距离或焦距时报告行号，不补零", () => {
    for (const line of ["from 1 2", "look at 1 2", "from 1 2 3 fov", "move to 1 2", "dolly in", "orbit right 90 1s rise"]) {
        expect(() => compileCampath(`campath "缺参数"\n${line.startsWith("from") ? "" : "from 0 1 5"}\n${line.startsWith("look") ? "" : "look at 0 1 0"}\n${line}\nmove to 0 1 4 1s`)).toThrow(/第 \d+ 行/);
    }
});

test("跟随目标推进使用真实主体位置，无主体位置时明确拒绝", () => {
    const source = 'campath "推进"\nfrom 0 1 5\nlook target "actor"\ndolly in 2 1s\ndolly out 1 1s';
    expect(() => compileCampath(source)).toThrow("主体位置");
    const result = compileCampath(source, { resolveTarget: () => [0, 1, 0] });
    expect(result.points.map((point) => point.position)).toEqual([
        [0, 1, 5],
        [0, 1, 3],
        [0, 1, 4],
    ]);
});

test("目标环绕以远处主体为圆心，缺失主体时拒绝编译", () => {
    const source = 'campath "环绕"\nfrom 10 2 25\nlook target "actor"\norbit left 90 2s';
    expect(() => compileCampath(source)).toThrow("主体位置");
    const result = compileCampath(source, {
        resolveTarget: (id) => {
            expect(id).toBe("actor");
            return [10, 1, 20];
        },
    });
    for (const point of result.points) {
        expect(Math.hypot(point.position[0] - 10, point.position[2] - 20)).toBeCloseTo(5, 8);
        expect(point.position[1]).toBe(2);
    }
    expect(result.points.at(-1)!.position[0]).toBeCloseTo(5, 8);
    expect(result.points.at(-1)!.position[2]).toBeCloseTo(20, 8);
    expect(compileCampath(source.replace('target "actor"', "at 10 1 20")).points).toEqual(result.points);
});

test("机位首次焦距记录可继续编辑、插值并逐个删除", () => {
    const project = demoProject();
    const selected = project.entities.find((entity) => entity.camera)!;
    selected.camera!.focal = 35;
    delete selected.camera!.focalKeys;
    let clock = 0;
    const commands = new SceneCommands({
        project,
        get clock() {
            return clock;
        },
        current: () => selected,
        change: (fn: () => void) => {
            fn();
            return true;
        },
    } as unknown as EditorCommandHost);
    expect(commands.recordFocalKeyAtPlayhead()).toBe(true);
    expect(selected.camera!.focalKeys).toEqual([{ time: 0, value: 35 }]);
    clock = 1;
    commands.setCameraField({ focal: 70 });
    expect(commands.recordFocalKeyAtPlayhead()).toBe(true);
    expect(selected.camera!.focalKeys).toHaveLength(2);
    expect(numberAt({ keys: selected.camera!.focalKeys! }, 0.5)).toBeCloseTo(52.5);
    expect(commands.removeFocalKey(0)).toBe(true);
    expect(numberAt({ keys: selected.camera!.focalKeys! }, 0)).toBe(70);
    expect(commands.removeFocalKey(0)).toBe(true);
    expect(selected.camera!.focalKeys).toBeUndefined();
    expect(selected.camera!.focal).toBe(70);
});
