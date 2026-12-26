import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { decodeCutWhisperTokens, encodeCutWhisper, readCutWhisperTokenizer } from "./whisper-tokenizer.ts";

const file = readFileSync(new URL("../../../../public/cut/models/whisper-tiny.en/tokenizer.json", import.meta.url));
const raw = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;

test("Whisper 词表按 GPT-2 字节字母表解码参考英文和词表外符号", async () => {
    const tokenizer = await readCutWhisperTokenizer(raw, false);
    const ids = [843, 523, 616, 5891, 3399, 1265, 407, 644, 534, 1499, 460, 466, 329, 345];
    assert.equal(decodeCutWhisperTokens(ids, tokenizer), " And so my fellow Americans ask not what your country can do for you");
    // 带前导空格的词元（Ġ）必须还原成空格而不是错误字节。
    assert.equal(decodeCutWhisperTokens([843], tokenizer), " And");
});

test("Whisper 词表编码与解码可逆且保留大小写归一规则", async () => {
    const tokenizer = await readCutWhisperTokenizer(raw, false);
    const text = "And so my fellow Americans ask not what your country can do for you";
    const ids = encodeCutWhisper(text, tokenizer);
    assert.equal(decodeCutWhisperTokens(ids, tokenizer), text.toLowerCase());
});
