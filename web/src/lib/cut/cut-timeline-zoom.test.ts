import assert from "node:assert/strict";
import test from "node:test";

import { clampCutTimelineZoom, stepCutTimelineZoom, wheelCutTimelineZoom } from "./cut-timeline-zoom.ts";

test("时间线缩放可以在 25% 到 800% 之间缩小放大", () => {
    assert.equal(clampCutTimelineZoom(0.1), 0.25);
    assert.equal(clampCutTimelineZoom(20), 8);
    assert.equal(stepCutTimelineZoom(1, 1), 2);
    assert.equal(stepCutTimelineZoom(1, -1), 0.5);
    assert.equal(stepCutTimelineZoom(0.25, -1), 0.25);
    assert.equal(stepCutTimelineZoom(8, 1), 8);
});

test("滚轮向上放大、向下缩小，并夹紧范围", () => {
    assert.ok(wheelCutTimelineZoom(1, -120) > 1);
    assert.ok(wheelCutTimelineZoom(1, 120) < 1);
    let zoomedIn = 1;
    let zoomedOut = 1;
    for (let index = 0; index < 100; index += 1) {
        zoomedIn = wheelCutTimelineZoom(zoomedIn, -240);
        zoomedOut = wheelCutTimelineZoom(zoomedOut, 240);
    }
    assert.equal(zoomedIn, 8);
    assert.equal(zoomedOut, 0.25);
});
