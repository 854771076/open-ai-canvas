import { expect, test } from "bun:test";
import { assertProject, type MotionPath } from "../director-desk/src/core/model.ts";
import { pathPosition, pathSourceTime } from "../director-desk/src/core/timeline.ts";
import { sourcePathHeading } from "../director-desk/src/core/animation/path-heading.ts";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { projectForScene } from "../director-desk/src/core/scenes/sequence-project.ts";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";

test("起点缓动同时控制位置与路径朝向，保存恢复保留帧身份", () => {
    const path: MotionPath = {
        smooth: false,
        points: [
            { id: "start", time: 0, position: [0, 2, 0], heading: 0, outgoingEasing: "smooth" },
            { id: "end", time: 4, position: [8, 2, 0], heading: Math.PI / 2, easing: "hold" },
        ],
    };
    expect(pathPosition(path, [0, 0, 0], 1).x).toBeCloseTo(1.25, 10);
    expect(sourcePathHeading(path, 1)).toBeCloseTo((Math.PI / 2) * 0.15625, 10);
    delete path.points[0].outgoingEasing;
    expect(pathPosition(path, [0, 0, 0], 1).x).toBe(0);
    expect(sourcePathHeading(path, 1)).toBe(0);
    const document = migratePrevisDocument(createPrevisReproScene());
    path.points.forEach((point) => delete point.heading);
    const actor = document.scenes[0].state.entities.find((item) => item.kind === "camera")!;
    actor.path = path;
    assertProject(projectForScene(document));
    const restored = migratePrevisDocument(projectPrevisScene(document));
    expect(restored.scenes[0].state.entities.find((item) => item.id === actor.id)!.path).toEqual(path);
    path.points[1].id = "start";
    expect(() => assertProject(projectForScene(document))).toThrow("位置关键帧标识");
});

test("相邻重定时片段交界使用右段源时间，连贯曲线拒绝起点非线性缓动", () => {
    const path: MotionPath = {
        smooth: false,
        points: [
            { time: 0, position: [0, 2, 0] },
            { time: 8, position: [8, 2, 0] },
        ],
        sections: [
            { id: "left", start: 0, end: 2, from: 0, to: 2 },
            { id: "right", start: 2, end: 4, from: 6, to: 8 },
        ],
    };
    expect(pathSourceTime(path, 2)).toBe(6);
    expect(pathPosition(path, [0, 0, 0], 2).x).toBe(6);
    const document = migratePrevisDocument(createPrevisReproScene());
    const camera = document.scenes[0].state.entities.find((item) => item.kind === "camera")!;
    camera.path = { ...path, interpolation: "continuous", points: path.points.map((point) => ({ ...point, outgoingEasing: "smooth" })) };
    expect(() => assertProject(projectForScene(document))).toThrow();
});
