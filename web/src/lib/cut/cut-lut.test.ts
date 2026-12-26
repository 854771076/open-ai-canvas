import assert from "node:assert/strict";
import test from "node:test";

import { applyCutLut, cutLutToRgba, parseCutLutCube, scaleCutLutCube } from "./cut-lut.ts";

function cube(size: number, fn: (r: number, g: number, b: number) => [number, number, number]) {
    const lines = ['TITLE "test"', `LUT_3D_SIZE ${size}`, "DOMAIN_MIN 0 0 0", "DOMAIN_MAX 1 1 1"];
    for (let b = 0; b < size; b++) {
        for (let g = 0; g < size; g++) {
            for (let r = 0; r < size; r++) lines.push(fn(r / (size - 1), g / (size - 1), b / (size - 1)).join(" "));
        }
    }
    return lines.join("\n");
}

test("解析 .cube 并按 r 最快的顺序做三线性插值", () => {
    const identity = parseCutLutCube(cube(2, (r, g, b) => [r, g, b]));
    assert.equal(identity.size, 2);
    assert.deepEqual(
        applyCutLut(identity, 0.25, 0.75, 0.5).map((value) => Math.round(value * 100)),
        [25, 75, 50],
    );
});

test("LUT 输出按强度混入恒等表，供导出使用", () => {
    const swap = parseCutLutCube(cube(2, (r, g, b) => [b, g, r]));
    const scaled = parseCutLutCube(scaleCutLutCube(swap, 0.5));
    const result = applyCutLut(scaled, 0.8, 0.3, 0.2);
    assert.ok(Math.abs(result[0] - 0.5) < 0.01);
    assert.ok(Math.abs(result[2] - 0.5) < 0.01);
    assert.equal(cutLutToRgba(swap).length, 2 * 2 * 2 * 4);
});

test("拒绝 1D / 数据不足的 cube", () => {
    assert.throws(() => parseCutLutCube("LUT_1D_SIZE 16"), /1D/);
    assert.throws(() => parseCutLutCube("LUT_3D_SIZE 2\n0 0 0"), /数据不足/);
    assert.throws(() => parseCutLutCube("LUT_3D_SIZE 2\n0 0 0\n0 0 1"), /数据不足/);
});

test("拒绝非 0..1 的 DOMAIN 范围", () => {
    const invalid = cube(2, (r, g, b) => [r, g, b]);
    assert.throws(() => parseCutLutCube(invalid.replace("DOMAIN_MAX 1 1 1", "DOMAIN_MAX 255 255 255")), /DOMAIN 0\.\.1/);
    assert.throws(() => parseCutLutCube(invalid.replace("DOMAIN_MIN 0 0 0", "DOMAIN_MIN -1 -1 -1")), /DOMAIN 0\.\.1/);
    assert.throws(() => parseCutLutCube(invalid.replace("DOMAIN_MIN 0 0 0", "DOMAIN_MIN 0 0")), /无法解析/);
});
