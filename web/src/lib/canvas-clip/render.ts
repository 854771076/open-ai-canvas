import { FFmpeg } from "@ffmpeg/ffmpeg";
import workerUrl from "@ffmpeg/ffmpeg/worker?worker&url";
import coreUrl from "@ffmpeg/core?url";
import wasmUrl from "@ffmpeg/core/wasm?url";
import { CUT_FPS, setCutFps, cutAudioDuration, cutFadeWindow, cutFlattenVideoTracks, cutFrameSize, cutMotionPoints, cutOverlays, overlayPosition, type CutAsset, type CutResolution, type EpisodeCut } from "@/lib/cut/cut-document";
import { cutCaptionStyleWithScale, paintCutCaption, paintCutTitleCard, type CutCaptionStyle } from "@/lib/cut/cut-caption";
import { cutCaptionFrameSpans, cutCaptionTrack } from "@/lib/cut/cut-captions";
import { cutTextLayerStyle, type CutTextLayer } from "@/lib/cut/cut-text";
import { CUT_TRANSITION_FFMPEG, cutLayoutWithTransitions, type CutTransition } from "@/lib/cut/cut-transition";
import type { CanvasColorGrade } from "@/lib/canvas/canvas-color-grade";
import { cutAssetBlob as readAsset } from "./media";
import { cutAudioFades, cutAudioMix, cutAudioSeam, sourceAudioFilters } from "@/lib/cut/cut-audio";

export type CutRenderProgress = { kind: "indeterminate"; label: string } | { kind: "determinate"; label: string; percent: number };
export type CutRenderOptions = {
    includeAudioTail?: boolean;
    fps?: 24 | 30 | 60;
    captionStyle?: CutCaptionStyle;
    grade?: CanvasColorGrade | null;
    texts?: CutTextLayer[];
    transitions?: CutTransition[];
    bilingualSubtitles?: boolean;
    resolution?: CutResolution;
    lut?: { cube: string };
    roundTripSource?: boolean;
};

const CUT_PROGRESS_INTERVAL_MS = 250;
const CUT_PART_BATCH_SIZE = 4;

async function writeCutBlob(encoder: FFmpeg, file: string, blob: Blob, signal: AbortSignal) {
    signal.throwIfAborted();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    signal.throwIfAborted();
    await encoder.writeFile(file, bytes);
}

async function writeCanvasPng(encoder: FFmpeg, canvas: HTMLCanvasElement, file: string, signal: AbortSignal) {
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("文字画面绘制失败"))), "image/png"));
    await writeCutBlob(encoder, file, png, signal);
}

async function writeCaptionSequence(encoder: FFmpeg, cues: ReturnType<typeof cutCaptionTrack>, duration: number, frame: ReturnType<typeof cutFrameSize>, signal: AbortSignal, style?: CutCaptionStyle, bilingual = false) {
    const spans = cutCaptionFrameSpans(cues, duration, bilingual);
    const files = new Map<string, string>();
    const lines = ["ffconcat version 1.0"];
    const canvas = document.createElement("canvas");
    canvas.width = frame.width;
    canvas.height = frame.height;
    let lastFile = "";
    for (const { text, frames, cue } of spans) {
        signal.throwIfAborted();
        const key = cue ? `${cue.id}\0${text}\0${cue.x ?? ""}\0${cue.y ?? ""}\0${cue.fontScale ?? ""}` : `\0${text}`;
        let file = files.get(key);
        if (!file) {
            paintCutCaption(canvas, text, cutCaptionStyleWithScale(style, cue?.fontScale), { x: cue?.x, y: cue?.y });
            file = `caption-${files.size}.png`;
            await writeCanvasPng(encoder, canvas, file, signal);
            files.set(key, file);
        }
        lastFile = file;
        lines.push(`file '${file}'`, `option framerate ${CUT_FPS}`, `duration ${frames / CUT_FPS}`);
    }
    lines.push(`file '${lastFile}'`, `option framerate ${CUT_FPS}`);
    await encoder.writeFile("captions.txt", lines.join("\n"));
}

function motionExpression(points: ReturnType<typeof cutMotionPoints>, property: "scale" | "x" | "y") {
    const terms = [String(points[0][property])];
    for (let index = 1; index < points.length; index++) {
        const previous = points[index - 1];
        const current = points[index];
        const change = current[property] - previous[property];
        if (change) terms.push(`(${change})*clip((on*1000/${CUT_FPS}-${previous.offsetMs})/${current.offsetMs - previous.offsetMs},0,1)`);
    }
    return terms.join("+");
}

async function withCutEncoder<T>(signal: AbortSignal, work: (encoder: FFmpeg) => Promise<T>) {
    signal.throwIfAborted();
    const encoder = new FFmpeg();
    let cancel!: () => void;
    const cancelled = new Promise<never>((_resolve, reject) => {
        cancel = () => {
            reject(signal.reason);
            encoder.terminate();
        };
        signal.addEventListener("abort", cancel, { once: true });
    });
    let render: Promise<T> | undefined;
    let loaded = false;
    try {
        render = encoder.load({ classWorkerURL: workerUrl, coreURL: coreUrl, wasmURL: wasmUrl }).then(() => {
            signal.throwIfAborted();
            return work(encoder);
        });
        // 即使取消已先结算，也要回收编码器及其加载失败的 Promise。
        const output = await Promise.race([cancelled, render]).catch((error) => {
            if (!loaded) encoder.terminate();
            throw error;
        });
        loaded = true;
        signal.throwIfAborted();
        return output;
    } finally {
        signal.removeEventListener("abort", cancel);
        if (render) void render.catch(() => undefined);
    }
}

async function encodeWithCutProgress(encoder: FFmpeg, args: string[], label: string, span: { start: number; end: number; total: number }, progress: (value: CutRenderProgress) => void, signal: AbortSignal) {
    const { start, end, total } = span;
    if (!Number.isFinite(total) || total <= 0 || end <= start) {
        progress({ kind: "indeterminate", label });
        signal.throwIfAborted();
        return encoder.exec(args);
    }
    const report = (percent: number) => progress({ kind: "determinate", label, percent });
    let percent = Math.floor((start / total) * 100);
    let lastUpdate = performance.now();
    report(percent);
    signal.throwIfAborted();
    const listener = ({ time }: { time: number }) => {
        if (signal.aborted || !Number.isFinite(time) || time <= 0) return;
        const encodedMs = Math.min(end, start + time / 1000);
        const measured = Math.min(99, Math.floor((encodedMs / total) * 100));
        const now = performance.now();
        if (measured <= percent || now - lastUpdate < CUT_PROGRESS_INTERVAL_MS) return;
        percent = measured;
        lastUpdate = now;
        report(percent);
    };
    encoder.on("progress", listener);
    try {
        const result = await encoder.exec(args);
        signal.throwIfAborted();
        const completed = Math.floor((end / total) * 100);
        if (result === 0 && completed > percent) report(completed);
        return result;
    } finally {
        encoder.off("progress", listener);
    }
}

export async function createCutTitleCard(text: string, durationMs: number, ratio: string, signal: AbortSignal, resolution: CutResolution = "1080p") {
    signal.throwIfAborted();
    const canvas = document.createElement("canvas");
    Object.assign(canvas, cutFrameSize(ratio, resolution));
    paintCutTitleCard(canvas, text);
    return withCutEncoder(signal, async (encoder) => {
        await writeCanvasPng(encoder, canvas, "title.png", signal);
        const result = await encoder.exec([
            "-loop",
            "1",
            "-framerate",
            String(CUT_FPS),
            "-i",
            "title.png",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=48000:cl=stereo",
            "-t",
            String(durationMs / 1000),
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-tune",
            "stillimage",
            "-preset",
            "ultrafast",
            "-threads",
            "1",
            "-c:a",
            "aac",
            "title.mp4",
        ]);
        if (result !== 0) throw new Error("黑底字卡编码失败");
        return new File([(await encoder.readFile("title.mp4")) as BlobPart], `字卡 · ${text}.mp4`, { type: "video/mp4" });
    });
}

async function inspectCutFile(encoder: FFmpeg, input: string) {
    await encoder.ffprobe(["-v", "error", "-show_error", "-show_entries", "stream=codec_type:format=duration:format_tags=AIGC", "-of", "json", "-o", "info.json", input]);
    const info = JSON.parse((await encoder.readFile("info.json", "utf8")) as string) as { error?: { string?: string }; streams?: { codec_type: string }[]; format?: { duration?: string; tags?: Record<string, string> } };
    await encoder.deleteFile("info.json");
    if (info.error) throw new Error(info.error.string || "无法读取媒体文件");
    return { streams: info.streams || [], durationMs: Math.round(Number(info.format?.duration) * 1000), tags: info.format?.tags };
}

export async function probeCutFiles(ids: string[], key: string, signal: AbortSignal) {
    return withCutEncoder(signal, async (encoder) => {
        const durations = new Map<string, number>();
        for (const id of ids) {
            signal.throwIfAborted();
            await writeCutBlob(encoder, "source", await cutAssetBlob({ origin: "episode", id, name: id, durationMs: 0 }, key), signal);
            const { durationMs, streams } = await inspectCutFile(encoder, "source");
            await encoder.deleteFile("source");
            if (!streams.some((stream) => stream.codec_type === "video") || !Number.isSafeInteger(durationMs) || durationMs <= 0) throw new Error("源文件缺少可读取的视频轨或时长");
            durations.set(id, durationMs);
        }
        return durations;
    });
}

export async function renderEpisodeCut(cut: EpisodeCut, key: string, ratio: string, signal: AbortSignal, progress: (value: CutRenderProgress) => void, audioOnly = false, options: CutRenderOptions = {}) {
    signal.throwIfAborted();
    if (options.fps) setCutFps(options.fps);
    const frame = cutFrameSize(ratio, options.resolution);
    const visibleClips = cutFlattenVideoTracks(cut.clips);
    const layout = cutLayoutWithTransitions(visibleClips, options.transitions);
    const pictureLength = Math.max(0, ...layout.map((row) => row.end));
    const length = !pictureLength || options.includeAudioTail ? Math.max(pictureLength, cutAudioDuration(cut)) : pictureLength;
    if (!length) throw new Error("时间线为空");
    const hasTransitions = layout.some((row) => Boolean(row.transition));
    progress({ kind: "indeterminate", label: "正在载入本机编码器…" });
    return withCutEncoder(signal, async (encoder) => {
        const pendingParts: Array<{ file: string; duration: number }> = [];
        const mergedParts: Array<{ file: string; duration: number }> = [];
        let batchIndex = 0;
        if (!audioOnly && options.lut?.cube) await encoder.writeFile("grade-lut.cube", options.lut.cube);
        // Keep only a small batch of source segments in MEMFS. Long timelines otherwise retain every MKV until the final read.
        const flushParts = async (force = false) => {
            if (!pendingParts.length || (!force && pendingParts.length < CUT_PART_BATCH_SIZE)) return;
            if (pendingParts.length === 1) {
                mergedParts.push(pendingParts.shift()!);
                return;
            }
            const batchFile = `concat-batch-${batchIndex}.txt`;
            const outputFile = `concat-batch-${batchIndex}.mkv`;
            batchIndex += 1;
            const duration = pendingParts.reduce((total, part) => total + part.duration, 0);
            await encoder.writeFile(batchFile, pendingParts.map((part) => `file '${part.file}'\nduration ${part.duration}`).join("\n"));
            const result = await encoder.exec(["-y", "-f", "concat", "-safe", "0", "-i", batchFile, "-map", "0", "-c", "copy", outputFile]);
            await encoder.deleteFile(batchFile);
            if (result !== 0) throw new Error("片段批次合并失败");
            for (const part of pendingParts) await encoder.deleteFile(part.file);
            mergedParts.push({ file: outputFile, duration });
            pendingParts.length = 0;
        };
        const label = { Label: "", ContentProducer: "", ProduceID: "", ReservedCode1: "", ContentPropagator: "yingce", PropagateID: crypto.randomUUID(), ReservedCode2: "" };
        let source: { asset: CutAsset; hasAudio: boolean } | undefined;
        for (const [index, { clip, start, end }] of layout.entries()) {
            signal.throwIfAborted();
            if (!source || source.asset.origin !== clip.asset.origin || source.asset.id !== clip.asset.id) {
                progress({ kind: "indeterminate", label: `正在读取素材 ${index + 1} / ${layout.length}…` });
                if (source) await encoder.deleteFile("source");
                await writeCutBlob(encoder, "source", await cutAssetBlob(clip.asset, key), signal);
                const { streams, tags } = await inspectCutFile(encoder, "source");
                if (!streams.some((stream) => stream.codec_type === "video")) throw new Error(`无法识别「${clip.asset.name}」的视频轨`);
                source = { asset: clip.asset, hasAudio: streams.some((stream) => stream.codec_type === "audio") };
                const origin = readSourceLabel(tags);
                if (origin) {
                    if (!label.Label) label.Label = origin.label;
                    if (!label.ContentProducer && !label.ProduceID) {
                        label.ContentProducer = origin.producer;
                        label.ProduceID = origin.id;
                    }
                }
            }
            const { hasAudio } = source;
            const inputs = clip.asset.kind === "image" ? ["-stream_loop", "-1", "-i", "source"] : ["-ss", String(clip.inMs / 1000), "-i", "source"];
            if (!hasAudio) inputs.push("-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo");
            const seconds = (end - start) / 1000;
            const gapMs = Math.max(0, Math.round(start - (layout[index - 1]?.end ?? 0)));
            const gapSeconds = gapMs / 1000;
            const speed = clip.speed ?? 1;
            const { fadeIn, fadeOut, inStart, outEnd } = cutFadeWindow(clip);
            const videoFilters = [
                `trim=duration=${(clip.outMs - clip.inMs) / 1000}`,
                `setpts=(PTS-STARTPTS)/${speed}`,
                `fps=${CUT_FPS}`,
                `scale=${frame.width}:${frame.height}:force_original_aspect_ratio=decrease`,
                `pad=${frame.width}:${frame.height}:(ow-iw)/2:(oh-ih)/2`,
                "setsar=1",
            ];
            const grade = clip.grade ?? options.grade;
            if (!audioOnly && options.lut?.cube) videoFilters.push("lut3d=file=grade-lut.cube");
            if (grade) {
                if (grade.brightness !== 100) {
                    const factor = (grade.brightness / 100).toFixed(3);
                    videoFilters.push(`colorchannelmixer=rr=${factor}:gg=${factor}:bb=${factor}`);
                }
                if (grade.contrast !== 100 || grade.saturate !== 100) {
                    videoFilters.push(`eq=contrast=${(grade.contrast / 100).toFixed(3)}:saturation=${(grade.saturate / 100).toFixed(3)}`);
                }
                if (grade.hueRotate) videoFilters.push(`hue=h=${grade.hueRotate}`);
            }
            const audioFilters = sourceAudioFilters(clip, hasAudio);
            const seam = cutAudioSeam(visibleClips, index);
            audioFilters.push(...cutAudioFades(end - start, seam.fadeIn, seam.fadeOut));
            const framing = clip.framing;
            if (clip.framingKeys?.length) {
                const points = cutMotionPoints(clip);
                const zoom = motionExpression(points, "scale");
                const x = motionExpression(points, "x");
                const y = motionExpression(points, "y");
                videoFilters.push(`zoompan=z='${zoom}':x='iw*((zoom-1)/2-(${x})/100)/zoom':y='ih*((zoom-1)/2-(${y})/100)/zoom':d=1:s=${frame.width}x${frame.height}:fps=${CUT_FPS}`, "setsar=1");
            } else if (framing && framing.scale > 1) {
                videoFilters.push(`crop=trunc(iw/${framing.scale}/2)*2:trunc(ih/${framing.scale}/2)*2:(iw-ow)*${(framing.panX + 1) / 2}:(ih-oh)*${(framing.panY + 1) / 2}`, `scale=${frame.width}:${frame.height}`, "setsar=1");
            }
            const fadeClockShift = Math.max(0, fadeIn ? -inStart : 0, fadeOut ? fadeOut - outEnd : 0) / 1000;
            if (fadeClockShift) {
                videoFilters.push("settb=1/1000", `setpts=PTS+${fadeClockShift}/TB`);
                audioFilters.push(`asetpts=PTS+${fadeClockShift}/TB`);
            }
            const fadeFilters = [];
            if (fadeIn) fadeFilters.push(`fade=t=in:st=${fadeClockShift + inStart / 1000}:d=${fadeIn / 1000}`);
            if (fadeOut) fadeFilters.push(`fade=t=out:st=${fadeClockShift + (outEnd - fadeOut) / 1000}:d=${fadeOut / 1000}`);
            videoFilters.push(...fadeFilters);
            audioFilters.push(...fadeFilters.map((filter) => `a${filter}`));
            if (fadeClockShift) {
                videoFilters.push("setpts=PTS-STARTPTS");
                audioFilters.push("asetpts=PTS-STARTPTS");
            }
            if (gapMs) {
                videoFilters.push(`tpad=start_mode=add:start_duration=${gapSeconds}:color=black`);
                audioFilters.push(`adelay=delays=${gapMs}:all=1`);
            }
            const scale = videoFilters.join(",");
            const part = `part-${index}.mkv`;
            const args = [
                "-y",
                ...inputs,
                ...(audioOnly ? ["-vn"] : ["-map", "0:v:0", "-vf", scale]),
                "-map",
                `${hasAudio ? 0 : 1}:a:0`,
                "-af",
                audioFilters.join(","),
                "-ar",
                "48000",
                "-ac",
                "2",
                "-c:a",
                "pcm_s16le",
                "-t",
                String(seconds + gapSeconds),
                ...(audioOnly ? [] : ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-threads", "1"]),
                part,
            ];
            const result = await encodeWithCutProgress(encoder, args, `编码${audioOnly ? "原声" : "画面"} ${index + 1} / ${layout.length}`, { start, end, total: length }, progress, signal);
            if (result !== 0) throw new Error(`无法编码「${clip.asset.name}」`);
            pendingParts.push({ file: part, duration: seconds + gapSeconds });
            if (!hasTransitions) await flushParts();
        }
        if (hasTransitions) {
            await encoder.deleteFile("source");
            progress({ kind: "indeterminate", label: "正在合成转场…" });
            const transitionArgs = ["-y", ...pendingParts.flatMap((part) => ["-i", part.file])];
            const graph: string[] = [];
            let transitionVideo = "[0:v:0]";
            let transitionAudio = "[0:a:0]";
            for (let index = 1; index < layout.length; index++) {
                const transition = layout[index].transition;
                if (transition) {
                    const durationSeconds = (transition.durationMs / 1000).toFixed(3);
                    if (!audioOnly) {
                        graph.push(`${transitionVideo}[${index}:v:0]xfade=transition=${CUT_TRANSITION_FFMPEG[transition.kind]}:duration=${durationSeconds}:offset=${(layout[index].start / 1000).toFixed(3)}[tv${index}]`);
                        transitionVideo = `[tv${index}]`;
                    }
                    graph.push(`${transitionAudio}[${index}:a:0]acrossfade=d=${durationSeconds}:c1=tri:c2=tri[ta${index}]`);
                    transitionAudio = `[ta${index}]`;
                } else {
                    if (!audioOnly) {
                        graph.push(`${transitionVideo}[${index}:v:0]concat=n=2:v=1:a=0[tv${index}]`);
                        transitionVideo = `[tv${index}]`;
                    }
                    graph.push(`${transitionAudio}[${index}:a:0]concat=n=2:v=0:a=1[ta${index}]`);
                    transitionAudio = `[ta${index}]`;
                }
            }
            transitionArgs.push(
                "-filter_complex",
                graph.join(";"),
                ...(audioOnly ? ["-vn"] : ["-map", transitionVideo]),
                "-map",
                transitionAudio,
                "-c:a",
                "pcm_s16le",
                "-ar",
                "48000",
                "-ac",
                "2",
                ...(audioOnly ? [] : ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-threads", "1"]),
                "transitioned.mkv",
            );
            const transitionResult = await encodeWithCutProgress(encoder, transitionArgs, "正在合成转场画面…", { start: 0, end: length, total: length }, progress, signal);
            if (transitionResult !== 0) throw new Error("转场合成失败");
            for (const part of pendingParts) await encoder.deleteFile(part.file);
            pendingParts.length = 0;
        } else if (!layout.length) {
            // 纯音频稿用等长静音作为混音基准，MP4 另补黑底，不修改用户时间线。
            const args = [
                "-y",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=48000:cl=stereo",
                ...(audioOnly ? [] : ["-f", "lavfi", "-i", `color=black:s=${frame.width}x${frame.height}:r=${CUT_FPS}`, "-c:v", "libx264", "-preset", "ultrafast"]),
                "-c:a",
                "pcm_s16le",
                "-t",
                String(length / 1000),
                "base.mkv",
            ];
            if ((await encoder.exec(args)) !== 0) throw new Error("音频时间线初始化失败");
            await encoder.writeFile("parts.txt", "file 'base.mkv'");
        } else {
            await flushParts(true);
            await encoder.deleteFile("source");
            await encoder.writeFile("parts.txt", mergedParts.map((part) => `file '${part.file}'\nduration ${part.duration}`).join("\n"));
        }
        const inputs = hasTransitions ? ["-i", "transitioned.mkv"] : ["-f", "concat", "-safe", "0", "-i", "parts.txt"];
        const { filters, sources, audio } = cutAudioMix(cut, length, pictureLength > 0 && pictureLength < length);
        const overlays = audioOnly ? [] : cutOverlays(cut).filter((overlay) => overlay.startMs < length);
        if (sources.length || overlays.length) progress({ kind: "indeterminate", label: "正在读取音轨和叠加素材…" });
        for (const [index, asset] of sources.entries()) {
            signal.throwIfAborted();
            const file = `audio-${index}`;
            await writeCutBlob(encoder, file, await cutAssetBlob(asset, key), signal);
            inputs.push("-i", file);
        }
        let picture = "0:v:0";
        if (!audioOnly && pictureLength > 0 && pictureLength < length) {
            filters.push(`[0:v:0]tpad=stop_mode=add:stop_duration=${(length - pictureLength) / 1000}:color=black[padded]`);
            picture = "[padded]";
        }
        if (overlays.length) progress({ kind: "indeterminate", label: "正在读取叠加画面…" });
        for (const [index, overlay] of overlays.entries()) {
            signal.throwIfAborted();
            const { x, y } = overlayPosition(overlay);
            const boxWidth = 2 * Math.round((frame.width * overlay.scale) / 2);
            const boxHeight = 2 * Math.round((frame.height * overlay.scale) / 2);
            const begin = overlay.startMs / 1000;
            const file = `inset-${index}`;
            await writeCutBlob(encoder, file, await cutAssetBlob(overlay.asset, key), signal);
            inputs.push("-i", file);
            const input = 1 + sources.length + index;
            const previous = picture === "0:v:0" ? "[0:v:0]" : picture;
            filters.push(
                `[${input}:v:0]trim=start=${(overlay.inMs ?? 0) / 1000}:duration=${overlay.durationMs / 1000},setpts=PTS-STARTPTS+${begin}/TB,scale=${boxWidth}:${boxHeight}:force_original_aspect_ratio=decrease,setsar=1[pip-${index}];${previous}[pip-${index}]overlay=x=${frame.width * x + boxWidth / 2}-overlay_w/2:y=${frame.height * y + boxHeight / 2}-overlay_h/2:enable='gte(t,${begin})*lt(t,${begin + overlay.durationMs / 1000})':eof_action=pass:repeatlast=0[ov-${index}]`,
            );
            picture = `[ov-${index}]`;
        }
        const cues = cutCaptionTrack(cut, options.transitions);
        const showCaptions = !audioOnly && cues.some((cue) => cue.startMs < length);
        if (showCaptions) {
            progress({ kind: "indeterminate", label: "正在合成字幕轨…" });
            await writeCaptionSequence(encoder, cues, length, frame, signal, options.captionStyle, options.bilingualSubtitles);
            const index = 1 + sources.length + overlays.length;
            inputs.push("-f", "concat", "-safe", "0", "-i", "captions.txt");
            filters.push(`${picture === "0:v:0" ? "[0:v:0]" : picture}[${index}:v]overlay[captioned]`);
            picture = "[captioned]";
        }
        const textLayers = audioOnly ? [] : (options.texts ?? cut.texts ?? []).filter((layer) => layer.text.trim() && layer.startMs < length && layer.endMs > 0);
        if (textLayers.length) progress({ kind: "indeterminate", label: "正在合成文本层…" });
        let textInput = 1 + sources.length + overlays.length + Number(showCaptions);
        let textPicture = picture === "0:v:0" ? "[0:v:0]" : picture;
        for (const [index, layer] of textLayers.entries()) {
            signal.throwIfAborted();
            const canvas = document.createElement("canvas");
            canvas.width = frame.width;
            canvas.height = frame.height;
            paintCutCaption(canvas, layer.text, cutTextLayerStyle(layer), { x: layer.x, y: layer.y });
            const file = `text-${index}.png`;
            await writeCanvasPng(encoder, canvas, file, signal);
            inputs.push("-loop", "1", "-framerate", String(CUT_FPS), "-i", file);
            filters.push(`${textPicture}[${textInput}:v]overlay=0:0:enable='between(t,${layer.startMs / 1000},${layer.endMs / 1000})'[text-${index}]`);
            picture = `[text-${index}]`;
            textPicture = picture;
            textInput += 1;
        }
        signal.throwIfAborted();
        if (!label.Label) label.Label = "1";
        const args = [
            "-y",
            ...inputs,
            ...(filters.length ? ["-filter_complex", filters.join(";")] : []),
            ...(audioOnly ? ["-vn"] : ["-map", picture]),
            "-map",
            audio,
            ...(audioOnly ? [] : picture !== "0:v:0" ? ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-threads", "1"] : ["-c:v", "copy"]),
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-t",
            String(length / 1000),
            "-map_metadata",
            "-1",
            "-metadata",
            `AIGC=${JSON.stringify(label)}`,
            "-metadata",
            "comment=AI生成合成内容",
            "-movflags",
            "+faststart+use_metadata_tags",
            "cut.mp4",
        ];
        const result = await encodeWithCutProgress(encoder, args, audioOnly ? "正在合并音轨…" : "正在合并音轨与画面…", { start: 0, end: length, total: length }, progress, signal);
        if (result !== 0) throw new Error("MP4 封装失败");
        if (hasTransitions) await encoder.deleteFile("transitioned.mkv");
        else await encoder.deleteFile("parts.txt");
        for (const part of mergedParts) await encoder.deleteFile(part.file);
        progress({ kind: "indeterminate", label: "正在校验导出文件…" });
        const { durationMs } = await inspectCutFile(encoder, "cut.mp4");
        if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw new Error("无法确认本机导出文件的时长");
        const bytes = (await encoder.readFile("cut.mp4")) as Uint8Array<ArrayBuffer>;
        if (!audioOnly && options.roundTripSource) {
            const probes = await inspectCutFile(encoder, "cut.mp4");
            const video = probes.streams.find((stream) => stream.codec_type === "video") as { codec_type: string; width?: number; height?: number } | undefined;
            return { blob: new Blob([bytes], { type: "video/mp4" }), durationMs, width: video?.width || frame.width, height: video?.height || frame.height };
        }
        return { blob: new Blob([bytes], { type: audioOnly ? "audio/mp4" : "video/mp4" }), durationMs };
    });
}

/** 与成片一致地混音供字幕识别采样，不触发画面渲染或字幕烧录。 */
export async function renderCutPreviewAudio(cut: EpisodeCut, key: string, signal: AbortSignal, progress: (doneMs: number, totalMs: number) => void) {
    if (!cut.clips.some((clip) => clip.volume > 0) && !cut.music?.volume && !cut.audioLayers?.some((layer) => layer.volume > 0)) throw new Error("主轨和附加音轨均已静音，请先调高音量再识别");
    const empty: EpisodeCut = { clips: cut.clips, music: cut.music, audioLayers: cut.audioLayers, captions: [], texts: [], overlays: [] };
    let last = -1;
    const file = await renderEpisodeCut(
        empty,
        key,
        "16:9",
        signal,
        (value) => {
            if (value.kind === "indeterminate") progress(-1, 1);
            else if (value.percent > last) {
                last = value.percent;
                progress(value.percent, 100);
            }
        },
        true,
        {},
    );
    const bytes = await file.blob.arrayBuffer();
    signal.throwIfAborted();
    progress(100, 100);
    return new Blob([bytes], { type: file.blob.type || "audio/mp4" });
}

async function cutAssetBlob(asset: CutAsset, key: string) {
    return readAsset(asset, key);
}

function readSourceLabel(tags?: Record<string, string>) {
    const raw = Object.entries(tags || {}).find(([key]) => key.toLowerCase() === "aigc")?.[1];
    if (!raw) return;
    try {
        const fields = Object.entries(JSON.parse(raw) as Record<string, unknown>);
        function field(name: string) {
            const value = fields.find(([key]) => key.toLowerCase() === name)?.[1];
            return typeof value === "string" || typeof value === "number" ? String(value).trim().slice(0, 256) : "";
        }
        return { label: field("label"), producer: field("contentproducer"), id: field("produceid") };
    } catch {
        return undefined;
    }
}
