import assert from "node:assert/strict";
import test from "node:test";

import { cutClipAroundSilences, findSilenceRanges } from "./cut-rough-cut.ts";
import { wholeClip, type CutAsset } from "./cut-document.ts";

const sampleRate = 1000;

function tone(from: number, to: number, length: number) {
    const samples = new Float32Array(length);
    for (let index = from; index < to; index++) samples[index] = 0.4 * Math.sin((index / sampleRate) * Math.PI * 2 * 120);
    return samples;
}

test("RMS 静音检测忽略短停顿并按 padding 收窄", () => {
    const samples = new Float32Array(3000);
    samples.set(tone(1000, 2000, 3000).subarray(1000, 2000), 1000);
    const ranges = findSilenceRanges(samples, sampleRate, { windowMs: 40, threshold: 0.01, minSilenceMs: 500, paddingMs: 50 });
    assert.deepEqual(ranges, [
        [50, 950],
        [2050, 2950],
    ]);
    assert.deepEqual(findSilenceRanges(new Float32Array(0), sampleRate), []);
});

test("静音检测在全部有声音时不产生静音区间", () => {
    assert.deepEqual(findSilenceRanges(tone(0, 2000, 2000), sampleRate), []);
});

test("按静音区间切分片段并保留源时间范围", () => {
    const asset: CutAsset = { id: "asset", origin: "episode", name: "素材", durationMs: 4000 };
    const clip = wholeClip(asset, "clip");
    const result = cutClipAroundSilences(clip, [[1000, 2000]], () => "new");
    assert.equal(result.length, 2);
    assert.deepEqual(
        result.map((item) => [item.id, item.inMs, item.outMs]),
        [
            ["clip", 0, 1000],
            ["new", 2000, 4000],
        ],
    );
    assert.deepEqual(
        cutClipAroundSilences(clip, [[0, 4000]], () => "new"),
        [],
    );
    assert.equal(cutClipAroundSilences(clip, [], () => "new").length, 1);
});
