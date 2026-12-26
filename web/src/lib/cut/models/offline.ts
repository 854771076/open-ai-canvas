import type { CutCaptionLanguage } from "@/lib/canvas/canvas-cut";

// 发布版本固定模型内容，不随默认分支移动；离线使用前逐个校验文件摘要。
export const CUT_MODELS = [
    {
        id: "whisper-tiny-en",
        label: "Whisper Tiny（英语）",
        languages: ["auto", "en"] as CutCaptionLanguage[],
        base: "/cut/models/whisper-tiny.en/",
        files: [
            ["encoder", "encoder_model_quantized.onnx", 10124993, "e93ec822f16a8fd264e7de972ad17d615ea7334b75a52d54c50c2e18dd503a25"],
            ["decoder", "decoder_model_merged_quantized.onnx", 30718858, "c0592d0749413c960569e1c7fb806b060d5d18f3ebad4a95cbf9a77dc6e9be52"],
            ["tokenizer", "tokenizer.json", 2405679, "5eb60cec1e77aeeb6869a2bb5a8e01a84c3fe5d072d75369343021fe6f5310d0"],
            ["config", "config.json", 2197, "251ea843b5901a99efa58c0b99b8052c6019aa3e7d2baf46693a1128ff606233"],
            ["generation", "generation_config.json", 1646, "7b2e8451ed5f118e75fdd991409d72119d21d2fef1eba9723f68fb9c57fe5dc9"],
            ["tokenizerConfig", "tokenizer_config.json", 282662, "93879c3dccdd4b976f709acd85b44778873f30c275e67026f30ca1e4c975230c"],
        ],
        revision: "794207fec2761281fe63a23a94b7e9f53a4efbc1",
        repository: "onnx-community/whisper-tiny.en",
        seconds: 30,
    },
] as const;
export type CutOfflineModel = (typeof CUT_MODELS)[number];
export type CutOfflineFile = CutOfflineModel["files"][number][0];
export type CutOfflineProgress = { label: string; percent?: number };

async function sha256(buffer: ArrayBuffer) {
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", buffer)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function getCutOfflineBytes(model: CutOfflineModel, file: CutOfflineFile, signal: AbortSignal, onProgress: (percent: number) => void) {
    signal.throwIfAborted();
    if (!window.isSecureContext || !crypto.subtle) throw new Error("离线模型需要 HTTPS 或 localhost 环境");
    const [, filename, size, digest] = model.files.find((entry) => entry[0] === file)!;
    const url = new URL(`${model.base}${filename}`, window.location.origin).href;
    let cache: Cache | undefined;
    let key = "";
    try {
        cache = await caches.open("pixelshort-canvas-cut-models-v1");
        key = url.slice(new URL(model.base, window.location.origin).href.length);
        const cached = await cache.match(url);
        if (cached) {
            const buffer = await cached.arrayBuffer();
            signal.throwIfAborted();
            if (buffer.byteLength === size && (await sha256(buffer)) === digest) {
                onProgress(100);
                return buffer;
            }
            await cache.delete(url);
        }
    } catch (error) {
        signal.throwIfAborted();
        // 无痕窗口或配额不足仍可下载；摘要校验不依赖缓存。
    }
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(5 * 60_000)]), credentials: "same-origin" });
    if (!response.ok) throw new Error(`离线模型 ${filename} 读取失败（${response.status}），请检查本应用的静态资源`);
    if (!response.body) throw new Error(`离线模型 ${filename} 缺少内容`);
    const reader = response.body.getReader();
    const buffer = new Uint8Array(size);
    let length = 0;
    try {
        while (true) {
            signal.throwIfAborted();
            const { done, value } = await reader.read();
            if (done) break;
            if (length + value.byteLength > size) throw new Error(`离线模型 ${filename} 大小校验失败`);
            buffer.set(value, length);
            length += value.byteLength;
            onProgress(Math.floor((length / size) * 100));
        }
    } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
    }
    const result = buffer.buffer;
    signal.throwIfAborted();
    if (length !== size || (await sha256(result)) !== digest) throw new Error(`离线模型 ${filename} 摘要校验失败，请清理站点缓存后重试`);
    try {
        await cache?.put(url, new Response(result, { headers: { "Content-Type": "application/octet-stream" } }));
    } catch (error) {
        signal.throwIfAborted();
    }
    return result;
}
