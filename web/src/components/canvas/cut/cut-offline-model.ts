export const CANVAS_CUT_MAX_BYTES = 12 * 1024 * 1024;
export const CANVAS_CUT_MAX_SECONDS = 180;
import { CUT_MODELS, getCutOfflineBytes, type CutOfflineProgress } from "@/lib/cut/models/offline";
import type { CutCaptionLanguage } from "@/lib/canvas/canvas-cut";
import type { CutCue } from "@/lib/cut/cut-document";

type Ascode = { start: number; end: number; text: string };
type Transcriber = {
    transcribe(audio: Float32Array, durationMs: number, language: string | undefined, report: (done: number, total: number) => void, signal: AbortSignal): Promise<{ language?: string; segments: Ascode[] }>;
    close?: () => Promise<void>;
};

export async function transcribeCutAudio(input: Blob, options: { model?: string; language?: CutCaptionLanguage }, signal: AbortSignal, onProgress: (progress: CutOfflineProgress) => void, durationMs?: number): Promise<Omit<CutCue, "translation">[]> {
    signal.throwIfAborted();
    if (!input.size || input.size > CANVAS_CUT_MAX_BYTES) throw new Error("识别音频需小于 12 MiB，请缩短剪辑后重试");
    const maxMs = CANVAS_CUT_MAX_SECONDS * 1000;
    const wanted = Math.min(durationMs && durationMs > 0 ? durationMs : maxMs, maxMs);
    const model = CUT_MODELS.find((item) => item.id === options.model) ?? CUT_MODELS[0];
    if (options.language && options.language !== "auto" && !model.languages.includes(options.language)) {
        if (options.language === "zh") throw new Error("当前离线模型仅支持英语，请选择英语字幕或添加英文字幕");
        throw new Error("当前离线模型仅支持英语音频");
    }
    onProgress({ label: "正在准备离线语音样本…" });
    let samples: Float32Array;
    let samplesMs = 0;
    try {
        // 用浏览器重采样器处理多声道和不同采样率，避免直接截取前两声道改变混音比例。
        // wanted 为毫秒，16 kHz 单声道样本数 = 毫秒 × 16。
        const context = new OfflineAudioContext(1, Math.max(1, Math.ceil(wanted * 16)), 16000);
        const audio = await context.decodeAudioData(await input.arrayBuffer());
        signal.throwIfAborted();
        const source = new AudioBufferSourceNode(context, { buffer: audio });
        source.connect(context.destination);
        source.start();
        const rendered = (await context.startRendering()).getChannelData(0);
        const count = Math.min(rendered.length, Math.max(1, Math.round(wanted * 16)));
        samples = rendered.slice(0, count);
        // 转移给 worker 后主线程的 samples 会被分离，提前记录时长供字幕回填裁剪使用。
        samplesMs = Math.round(samples.length / 16);
    } catch (error) {
        signal.throwIfAborted();
        throw new Error("请先为片段添加可解码的声音，再生成字幕", { cause: error });
    }
    onProgress({ label: "正在读取浏览器离线识别模型…", percent: 18 });
    const worker = new Worker(new URL("./cut-offline-worker.ts", import.meta.url), { type: "module", name: "canvas-cut-speech" });
    let finished = false;
    let abort: (() => void) | undefined;
    try {
        return await new Promise<Omit<CutCue, "translation">[]>((resolve, reject) => {
            const controller = new AbortController();
            abort = () => {
                controller.abort(signal.reason);
                reject(signal.reason || new DOMException("操作已取消", "AbortError"));
            };
            signal.addEventListener("abort", abort, { once: true });
            if (signal.aborted) {
                abort();
                return;
            }
            worker.onerror = (error) => {
                finished = true;
                reject(new Error("浏览器离线识别引擎启动失败；请使用支持 WASM 与 Web Worker 的浏览器并检查设备内存", { cause: error }));
            };
            worker.onmessageerror = () => {
                finished = true;
                reject(new Error("离线字幕识别的进程通信失败"));
            };
            worker.onmessage = (event: MessageEvent<{ type: string; index?: number; value?: number; error?: string; result?: { segments: Ascode[] } }>) => {
                const message = event.data;
                if (message.type === "file-progress" && Number.isInteger(message.index) && Number.isFinite(message.value)) {
                    onProgress({ label: "正在读取浏览器离线识别模型…", percent: 18 });
                } else if (message.type === "file-ready" && Number.isInteger(message.index)) {
                    void getCutOfflineBytes(model, model.files[message.index!][0], controller.signal, (percent) => onProgress({ label: "正在读取浏览器离线识别模型…", percent: 18 + Math.floor(percent * 0.12) }))
                        .then((bytes) => {
                            if (!finished && !signal.aborted) worker.postMessage({ type: "file", index: message.index, bytes }, [bytes]);
                        })
                        .catch((error) => {
                            if (finished) return;
                            finished = true;
                            reject(error);
                        });
                } else if (message.type === "progress" && message.value !== undefined) {
                    onProgress({ label: "正在本机识别语音…", percent: Math.min(99, 18 + Math.floor(message.value * 80)) });
                } else if (message.type === "completed" && message.result) {
                    finished = true;
                    const cues = buildCues(message.result, Math.min(samplesMs, wanted));
                    if (cues.length) resolve(cues);
                    else reject(new Error("本机模型未识别出英语语音，请检查声音和音轨音量"));
                } else if (message.type === "failed") {
                    finished = true;
                    reject(new Error(message.error || "离线识别失败"));
                }
            };
            const bytes = samples.buffer as ArrayBuffer;
            worker.postMessage({ type: "run", bytes, durationMs: samplesMs }, [bytes]);
        });
    } finally {
        if (abort) signal.removeEventListener("abort", abort);
        worker.terminate();
    }
}

function buildCues(result: { segments: Ascode[] }, durationMs: number): Omit<CutCue, "translation">[] {
    return result.segments.flatMap((segment) => {
        const text = segment.text.trim();
        const startMs = Math.max(0, Math.min(durationMs, Math.round(segment.start)));
        const endMs = Math.min(durationMs, Math.round(segment.end));
        return text && endMs > startMs ? [{ id: crypto.randomUUID(), startMs, endMs, text }] : [];
    });
}
