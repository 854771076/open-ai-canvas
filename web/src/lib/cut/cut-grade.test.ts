import assert from "node:assert/strict";
import test from "node:test";

import { gradeFromImagePixels } from "./cut-grade.ts";

function pixels(red: number, green: number, blue: number, count = 16) {
    const data: number[] = [];
    for (let index = 0; index < count; index++) data.push(red, green, blue, 255);
    return data;
}

test("参考图颜色可以估算出合法调色参数", () => {
    const grade = gradeFromImagePixels(pixels(200, 120, 60));
    assert.ok(grade);
    assert.ok(grade.brightness >= 70 && grade.brightness <= 135);
    assert.ok(grade.contrast >= 70 && grade.contrast <= 140);
    assert.ok(grade.saturate >= 40 && grade.saturate <= 180);
    assert.ok(grade.hueRotate >= -25 && grade.hueRotate <= 25);
    assert.ok(grade.hueRotate > 0, "暖色参考图应当往正向色相偏移");
});

test("纯灰图饱和度低，没有像素时返回 null", () => {
    const gray = gradeFromImagePixels(pixels(128, 128, 128));
    assert.ok(gray);
    assert.ok(gray.saturate < 60);
    assert.equal(gradeFromImagePixels([]), null);
});
