import assert from "node:assert/strict";
import test from "node:test";

import { cutCaptionFrameSpans, cutCaptionFrames, cutCueCaptionText, moveCutCue } from "./cut-captions.ts";
import { cutCaptionStyleById, cutCaptionStyleWithOverride } from "./cut-caption.ts";
import type { CutCue } from "./cut-document.ts";

const cue: CutCue = { id: "cue", startMs: 0, endMs: 2000, text: "你好", translation: "Hello" };

test("字幕跨轨拖到原结束时间之后仍保留完整时长", () => {
    const original = { ...cue, startMs: 1000, endMs: 2000, track: 0 };
    assert.deepEqual(moveCutCue([original], original, 2500, 4000, 1), [{ ...original, startMs: 2500, endMs: 3500, track: 1 }]);
    assert.throws(() => moveCutCue([original], original, 3500, 4000, 1), /起止时间/);
});

test("双语字幕在开启时合并为两行，关闭时只有正文", () => {
    assert.equal(cutCueCaptionText(cue, false), "你好");
    assert.equal(cutCueCaptionText(cue, true), "你好\nHello");
    assert.equal(cutCueCaptionText({ ...cue, translation: "  " }, true), "你好");
    assert.equal(cutCueCaptionText(undefined, true), "");
});

test("字幕帧序列跟随双语开关输出文本", () => {
    const plain = cutCaptionFrames([cue], 2000, false);
    const bilingual = cutCaptionFrames([cue], 2000, true);
    assert.ok(plain.length > 0 && bilingual.length === plain.length);
    assert.ok(plain.some((span) => span.text === "你好"));
    assert.ok(bilingual.some((span) => span.text === "你好\nHello"));
});

test("字幕帧序列可回找原字幕，导出可为每条字幕应用位置与字号", () => {
    const placed: CutCue = { ...cue, x: 0.25, y: 0.5, fontScale: 2 };
    const spans = cutCaptionFrameSpans([placed], 2000, false);
    const textSpan = spans.find((span) => span.cue);
    assert.equal(textSpan?.cue?.id, placed.id);
    assert.equal(textSpan?.cue?.x, 0.25);
    assert.equal(textSpan?.cue?.fontScale, 2);
    assert.deepEqual(
        cutCaptionFrames([placed], 2000, false),
        spans.map(({ text, frames }) => ({ text, frames })),
    );
});

test("字幕样式可覆盖字号与垂直位置，未传时保持预设", () => {
    const base = cutCaptionStyleById("movie");
    assert.deepEqual(cutCaptionStyleWithOverride("movie"), base);
    const custom = cutCaptionStyleWithOverride("movie", { fontSizeRatio: 0.06, bottom: 0.4 });
    assert.equal(custom.id, base.id);
    assert.equal(custom.fontSizeRatio, 0.06);
    assert.equal(custom.bottom, 0.4);
    assert.equal(custom.color, base.color);
});
