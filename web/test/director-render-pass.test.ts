import { expect, test } from "bun:test";
import { assertOutputPass } from "../director-desk/src/core/exporting/render-pass.ts";
import { planVideoExports } from "../director-desk/src/core/exporting/plan.ts";
import { readPrevisRenderMode } from "../src/lib/canvas/previs/previs-render-modes.ts";

test("输出通道拒绝未知值和原型字段，省略时使用成片", () => {
    expect(readPrevisRenderMode(undefined)).toBe("beauty");
    for (const mode of ["beauty", "clay", "depth", "normal", "pose"]) expect(readPrevisRenderMode(mode)).toBe(mode);
    for (const mode of [null, "__proto__", "toString", "hdr", 1]) expect(() => readPrevisRenderMode(mode)).toThrow("输出通道无效");
});
test("固定深度范围拒绝非有限、倒置、零长度及越界值", () => {
    for (const [depthNear, depthFar] of [
        [NaN, 30],
        [0, Infinity],
        [-1, 30],
        [30, 10],
        [30, 30],
        [0, 12001],
    ])
        expect(() => assertOutputPass({ renderMode: "depth", depthNear, depthFar })).toThrow("深度范围");
    expect(() => assertOutputPass({ renderMode: "depth", depthNear: 0, depthFar: 12000 })).not.toThrow();
});
test("视频计划保留固定通道与米制范围，不按每帧重新归一化", () => {
    const [job] = planVideoExports([{ id: "scene", name: "场景", duration: 4, fps: 24, aspect: "16:9" }], [{ sceneId: "scene", filename: "深度" }], {
        size: 640,
        fps: "scene",
        format: "webm",
        monochrome: false,
        renderMode: "depth",
        depthNear: 2,
        depthFar: 42,
    });
    expect(job.options).toMatchObject({ renderMode: "depth", depthNear: 2, depthFar: 42, start: 0, end: 4, fps: 24 });
});
