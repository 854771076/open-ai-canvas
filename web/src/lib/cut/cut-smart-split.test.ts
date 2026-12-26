import assert from "node:assert/strict";
import test from "node:test";

import { sceneSignatureDifference, smartSplitTimes } from "./cut-smart-split.ts";

test("差异峰值成为切点，并受阈值和最小间距约束", () => {
    const times = [0, 500, 1000, 1500, 2000, 2500, 3000];
    const diffs = [0, 0.01, 0.01, 0.5, 0.01, 0.02, 0.02];
    assert.deepEqual(smartSplitTimes(times, diffs), [1500]);
    assert.deepEqual(smartSplitTimes(times, diffs, { minGapMs: 900 }), [1500]);
});

test("多个峰值按时间升序返回，过近的保留更强者", () => {
    const times = [0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000];
    const diffs = [0, 0.01, 0.5, 0.01, 0.7, 0.02, 0.9, 0.01, 0.01];
    assert.deepEqual(smartSplitTimes(times, diffs, { minGapMs: 600 }), [1000, 2000, 3000]);
    assert.deepEqual(smartSplitTimes(times, diffs, { minGapMs: 1500 }), [1000, 3000]);
});

test("空白或过短的采样不产生切点", () => {
    assert.deepEqual(smartSplitTimes([], [], {}), []);
    assert.deepEqual(smartSplitTimes([0, 500], [0, 0.8], {}), []);
    assert.deepEqual(smartSplitTimes([0, 500, 1000], [0, 0.01, 0], {}), []);
});

test("相邻帧签名差异", () => {
    assert.equal(sceneSignatureDifference([0, 0], [0, 0]), 0);
    assert.equal(sceneSignatureDifference([0], [255]), 1);
    assert.equal(sceneSignatureDifference([], [255]), 0);
});
