/// <reference lib="webworker" />
import ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { chooseCutWhisperToken, cutWhisperOptions, type CutWhisperOptions } from "@/lib/cut/models/whisper-options";
import { cutWhisperMel } from "@/lib/cut/models/whisper-mel";
import { decodeCutWhisperTokens, readCutWhisperTokenizer } from "@/lib/cut/models/whisper-tokenizer";
import { CANVAS_CUT_MAX_SECONDS } from "./cut-offline-model";

if (typeof WorkerGlobalScope !== "undefined" && globalThis instanceof WorkerGlobalScope) ort.env.wasm.wasmPaths = { wasm: wasmUrl };
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.logLevel = "error";

const send = (message: unknown) => globalThis.postMessage(message);
const sessionOptions: ort.InferenceSession.SessionOptions = { executionProviders: ["wasm"], enableCpuMemArena: false, enableMemPattern: false };
let sessions: { encoder: ort.InferenceSession; decoder: ort.InferenceSession; settings: CutWhisperOptions; text: (ids: number[]) => string } | undefined;
let loading: Promise<void> | undefined;
let cancel = false;
let generation = 0;
const buffers = new Map<number, ArrayBuffer>();
let modelConfig: { decoder_layers: number; decoder_attention_heads: number; d_model: number } | undefined;
// worker 实际使用的离线模型文件：encoder、decoder、tokenizer、config、generation_config。
const MODEL_FILE_COUNT = 5;
let readyGate: { promise: Promise<void>; resolve: () => void; reject: (error: unknown) => void } | undefined;

function ensureReadyGate() {
    if (!readyGate) {
        let resolve!: () => void;
        let reject!: (error: unknown) => void;
        const promise = new Promise<void>((done, fail) => {
            resolve = done;
            reject = fail;
        });
        readyGate = { promise, resolve, reject };
    }
    return readyGate;
}

function nextMissingFile() {
    for (let index = 0; index < MODEL_FILE_COUNT; index++) if (!buffers.has(index)) return index;
    return undefined;
}

export async function receiveCutWorkerMessage(data: { type: string; index?: number; value?: number; bytes: ArrayBuffer; durationMs?: number }) {
    try {
        if (data.type === "cancel") {
            cancel = true;
            readyGate?.reject(new Error("识别已取消"));
            readyGate = undefined;
            if (sessions) {
                sessions.encoder.release();
                sessions.decoder.release();
                sessions = undefined;
                generation++;
            }
            return;
        }
        if (data.type === "file") {
            if (data.bytes.byteLength > 49 * 1024 * 1024) throw new Error("离线模型文件超出大小限制");
            if (!Number.isInteger(data.index)) throw new Error("离线模型文件序号无效");
            buffers.set(data.index!, data.bytes);
            const next = nextMissingFile();
            if (next !== undefined) send({ type: "file-ready", index: next });
            await initialize();
        } else if (data.type === "run") {
            if (!Number.isFinite(data.durationMs) || (data.durationMs ?? 0) <= 0 || !data.bytes.byteLength) throw new Error("离线识别音频为空或无效");
            if (!sessions) {
                const gate = ensureReadyGate();
                const next = nextMissingFile();
                if (next !== undefined) send({ type: "file-ready", index: next });
                await gate.promise;
            }
            cancel = false;
            const request = ++generation;
            const result = await recognize(new Float32Array(data.bytes), data.durationMs ?? data.bytes.byteLength / 64, request);
            send({ type: "completed", result: { segments: result } });
        }
    } catch (error) {
        send({ type: "failed", error: error instanceof Error ? error.message : "离线模型推理失败" });
    }
}
if (typeof WorkerGlobalScope !== "undefined" && globalThis instanceof WorkerGlobalScope) self.onmessage = ({ data }) => void receiveCutWorkerMessage(data);

async function initialize() {
    if (sessions || loading || !buffers.has(0) || !buffers.has(1) || !buffers.has(2) || !buffers.has(3) || !buffers.has(4)) return loading;
    loading = (async () => {
        const config = JSON.parse(new TextDecoder().decode(buffers.get(3))) as { vocab_size: number; decoder_start_token_id: number; eos_token_id: number; decoder_layers: number; decoder_attention_heads: number; d_model: number };
        if (config.decoder_layers !== 4 || config.decoder_attention_heads !== 6 || config.d_model !== 384 || config.vocab_size !== 51864) throw new Error("离线模型配置与当前推理引擎不匹配");
        modelConfig = config as typeof modelConfig;
        const settings = cutWhisperOptions(config, JSON.parse(new TextDecoder().decode(buffers.get(4))));
        const tokenizer = await readCutWhisperTokenizer(buffers.get(2)!, false);
        const encoder = await ort.InferenceSession.create(new Uint8Array(buffers.get(0)!), sessionOptions);
        const decoder = await ort.InferenceSession.create(new Uint8Array(buffers.get(1)!), sessionOptions);
        sessions = { encoder, decoder, settings, text: (ids) => decodeCutWhisperTokens(ids, tokenizer) };
        buffers.clear();
    })();
    try {
        await loading;
        readyGate?.resolve();
        readyGate = undefined;
        send({ type: "ready" });
    } catch (error) {
        loading = undefined;
        readyGate?.reject(error);
        readyGate = undefined;
        throw error;
    }
}

function tokenTensor(ids: number[]) {
    return new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]);
}

async function recognize(samples: Float32Array, durationMs: number, request: number) {
    if (!sessions) throw new Error("离线模型尚未准备好");
    const { encoder, decoder, settings, text } = sessions;
    const layers = modelConfig!.decoder_layers;
    const heads = modelConfig!.decoder_attention_heads;
    const headSize = modelConfig!.d_model / heads;
    // Whisper 的单个上下文窗口固定为 30 秒，按窗口顺序解码并累加绝对时间。
    const size = 480000;
    const stride = 480000;
    const result: { start: number; end: number; text: string }[] = [];
    let peaks = 0;
    for (let index = 0; index < samples.length; index++) peaks = Math.max(peaks, Math.abs(samples[index]));
    if (!(peaks > 0.0001)) throw new Error("本机模型未识别出英语语音，请检查声音和音轨音量");
    for (let start = 0; start < Math.min(samples.length, CANVAS_CUT_AUDIO_SAMPLES); start += stride) {
        if (cancel || request !== generation) throw new Error("识别已取消");
        const end = Math.min(samples.length, start + size);
        const features = cutWhisperMel(samples.subarray(start, end));
        send({ type: "progress", value: (0.92 * start) / samples.length });
        const featureTensor = new ort.Tensor("float32", features, [1, 80, 3000]);
        let hidden: ort.Tensor | undefined;
        try {
            hidden = (await encoder.run({ input_features: featureTensor })).last_hidden_state;
        } finally {
            featureTensor.dispose();
        }
        if (!hidden) throw new Error("离线模型缺少音频特征输出");
        if (hidden.dims.length !== 3 || hidden.dims[1] !== 1500 || hidden.dims[2] !== 384) {
            hidden.dispose();
            throw new Error("离线模型音频特征尺寸无效");
        }
        let ids = [settings.bos];
        let last = 0;
        let layerIds: number[] = [];
        try {
            for (let step = 0; step < 192; step++) {
                if (cancel || request !== generation) throw new Error("识别已取消");
                const idsTensor = tokenTensor(ids);
                // 合并导出的模型依赖 If 分支，WASM 对动态分支的缓存回传不稳定；
                // 每步都以无缓存分支重算整段 ids，并显式传入空的过去键值输入。
                const branch = new ort.Tensor("bool", [false], [1]);
                const feeds: Record<string, ort.Tensor> = { input_ids: idsTensor, encoder_hidden_states: hidden, use_cache_branch: branch };
                const empties: ort.Tensor[] = [];
                for (let index = 0; index < layers; index++) {
                    for (const side of ["decoder", "encoder"])
                        for (const kind of ["key", "value"]) {
                            const empty = new ort.Tensor("float32", [], [1, heads, 0, headSize]);
                            empties.push(empty);
                            feeds[`past_key_values.${index}.${side}.${kind}`] = empty;
                        }
                }
                let outputs: ort.InferenceSession.OnnxValueMapType | undefined;
                try {
                    outputs = await decoder.run(feeds);
                } finally {
                    idsTensor.dispose();
                    branch.dispose();
                    for (const tensor of empties) tensor.dispose();
                }
                const logit = outputs.logits;
                if (logit.dims.length !== 3 || logit.dims[1] !== ids.length || logit.dims[2] !== 51864 || !(logit.data instanceof Float32Array)) {
                    logit.dispose();
                    throw new Error("离线模型解码输出无效");
                }
                const token = chooseCutWhisperToken((logit.data as Float32Array).slice(-settings.vocabSize), settings, ids, last);
                logit.dispose();
                for (const value of Object.values(outputs)) value.dispose();
                if (cancel || request !== generation) throw new Cancelled();
                if (token === settings.eos) break;
                ids.push(token);
                if (token >= settings.timestampBegin) {
                    const time = 20 * (token - settings.timestampBegin);
                    if (layerIds.length && time > last) {
                        const words = text(layerIds);
                        if (words.trim() && start / 16 + last < durationMs) result?.push({ start: start / 16 + last, end: Math.min(durationMs, start / 16 + time), text: words });
                        layerIds = [];
                    }
                    last = Math.max(last, time);
                } else layerIds.push(token);
                if (step % 6 === 0) send({ type: "progress", value: Math.min(0.999, (start + (192 * 0.92 * (step + 1)) / 192) / CANVAS_CUT_AUDIO_SAMPLES) });
            }
            if (layerIds.length) {
                const words = text(layerIds);
                if (words.trim()) result.push({ start: start / 16 + last, end: Math.min(durationMs, end / 16), text: words });
            }
        } finally {
            hidden.dispose();
        }
    }
    for (let index = 1; index < result.length; index++) {
        const previous = result[index - 1],
            current = result[index];
        const normalized = (text: string) =>
            text
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, " ")
                .trim();
        if (current.start < previous.end && normalized(current.text) === normalized(previous.text)) {
            previous.end = Math.max(previous.end, current.end);
            result.splice(index--, 1);
        }
    }
    return result;
}

class Cancelled extends Error {}
const CANVAS_CUT_AUDIO_SAMPLES = CANVAS_CUT_MAX_SECONDS * 16000;
