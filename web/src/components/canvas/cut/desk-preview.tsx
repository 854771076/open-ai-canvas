import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { clipOffsetAt, cutFadeGain, cutFadeWindow, cutFrameSize, cutFramingAt, cutOverlays, cutTimecode, cutTransform, overlayPosition, sourceAt, type CutClip } from "@/lib/cut/cut-document";
import { cutLayoutWithTransitions } from "@/lib/cut/cut-transition";
import type { CanvasCutDocument } from "@/lib/canvas/canvas-cut";
import { cutAssetUrl } from "@/lib/canvas-clip/media";
import { activeCutTexts } from "@/lib/cut/cut-text";
import { cutCaptionStyleWithOverride, cutCaptionStyleWithScale, paintCutCaption, type CutCaptionStyle } from "@/lib/cut/cut-caption";
import { CutTaskProgress } from "@/lib/canvas-clip/task-progress";
import type { CutRenderProgress } from "@/lib/canvas-clip/render";
import type { StoreApi } from "zustand";

export type SourceState = { id: string; url: string; error: string };
export function useSourceUrls(doc: CanvasCutDocument, key: string, enabled: boolean) {
    const [sources, setSources] = useStateMap<SourceState>();
    const ids = doc.sources.map((source) => `${source.id}:${source.storageKey ?? source.resourceId ?? ""}`).join("|");
    useEffect(() => {
        if (!enabled) return;
        let active = true;
        const releases: Array<() => void> = [];
        void Promise.all(
            doc.sources.map(async (asset) => {
                try {
                    const result = await cutAssetUrl(asset, key);
                    if (!active) {
                        result.release();
                        return;
                    }
                    releases.push(result.release);
                    if (active) setSources((states) => ({ ...states, [asset.id]: { id: asset.id, url: result.url, error: "" } }));
                } catch {
                    if (active) setSources((states) => ({ ...states, [asset.id]: { id: asset.id, url: "", error: "素材暂时无法读取" } }));
                }
            }),
        );
        return () => {
            active = false;
            releases.forEach((release) => release());
        };
    }, [enabled, ids, key]);
    return sources;
}
function useStateMap<T>() {
    return useState<Record<string, T>>({});
}

export function DeskPreview({
    doc,
    sourceStates,
    time,
    playing,
    muted,
    mixUrl,
    mixTask,
    onMixCancel,
    onTime,
    onPlaying,
    onMuted,
    onError,
}: {
    doc: CanvasCutDocument;
    sourceStates: Record<string, SourceState>;
    time: number;
    playing: boolean;
    muted: boolean;
    mixUrl?: string;
    mixTask?: StoreApi<CutRenderProgress | null>;
    onMixCancel: () => void;
    onTime: (value: number) => void;
    onPlaying: (value: boolean) => void;
    onMuted: (value: boolean) => void;
    onError: (text: string) => void;
}) {
    const layout = useMemo(() => cutLayoutWithTransitions(doc.cut.clips, doc.transitions), [doc.cut.clips, doc.transitions]);
    const total = layout.reduce((latest, row) => Math.max(latest, row.end), 0);
    const row = layout.find((item) => item.end > time);
    const cue = doc.cut.captions?.find((item) => item.startMs <= time && item.endMs > time);
    const ref = useRef<HTMLVideoElement>(null);
    useEffect(() => {
        if (!playing) return;
        if (mixUrl) {
            const start = performance.now(),
                initial = time;
            const timer = window.setInterval(() => {
                const next = Math.min(total, initial + performance.now() - start);
                onTime(next);
                if (next >= total) onPlaying(false);
            }, 33);
            return () => window.clearInterval(timer);
        }
        let frame = 0;
        const tick = () => {
            const video = ref.current;
            if (!row) {
                onPlaying(false);
                return;
            }
            if (video && !video.paused && !video.seeking) {
                const ms = Math.round(video.currentTime * 1000);
                if (ms >= row.clip.outMs) {
                    if (row.end >= total) {
                        onTime(total);
                        onPlaying(false);
                        return;
                    }
                    onTime(row.end);
                } else onTime(row.start + Math.min(row.end - row.start - 1, clipOffsetAt(row.clip, ms)));
            }
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [playing, mixUrl, Boolean(row), total, onTime, onPlaying]);
    useEffect(() => {
        if (time > total) onTime(total);
    }, [total, time, onTime]);
    const frame = cutFrameSize(doc.ratio, "720p");
    const style = cutCaptionStyleWithOverride(doc.captionStyle, doc.captionStyleOverride);
    const texts = activeCutTexts(doc.cut.texts, time);
    const caption = doc.bilingualSubtitles && cue?.translation ? `${cue.text}\n${cue.translation}` : cue?.text || "";
    return (
        <main className="cut-preview">
            <div className="relative flex min-h-[190px] flex-1 items-center justify-center overflow-hidden p-3">
                <div className="relative max-h-full max-w-full overflow-hidden bg-black shadow-sm" style={{ aspectRatio: `${frame.width}/${frame.height}`, height: Math.min(frame.height, 460), maxWidth: "100%" }}>
                    {row && <PlaybackClip key={row.clip.id} clip={row.clip} start={row.start} end={row.end} time={time} playing={playing} muted={muted} videoRef={ref} sourceStates={sourceStates} onError={onError} />}
                    {!row && <div className="grid size-full place-items-center p-5 text-center text-xs text-white/65">{doc.cut.clips.length ? "添加素材后可在此预览" : "添加视频，开始剪辑"}</div>}
                    {row &&
                        cutOverlays(doc.cut).map((overlay) => {
                            const at = time - overlay.startMs;
                            if (at < 0 || at >= overlay.durationMs) return null;
                            const asset = doc.sources.find((item) => item.id === overlay.asset.id);
                            const source = asset ? sourceStates[asset.id] : undefined;
                            const pos = overlayPosition(overlay);
                            return (
                                <div
                                    key={overlay.id ?? overlay.asset.id}
                                    className="pointer-events-none absolute overflow-hidden"
                                    style={{ left: `${pos.x * 100}%`, top: `${pos.y * 100}%`, width: `${overlay.scale * 100}%`, height: `${overlay.scale * 100}%` }}
                                >
                                    {source?.url && asset?.kind === "video" && (
                                        <video
                                            className="size-full object-contain"
                                            src={source.url}
                                            muted
                                            playsInline
                                            preload="metadata"
                                            ref={(element) => {
                                                if (!element) return;
                                                const at = (overlay.inMs ?? 0) + time - overlay.startMs;
                                                if (Math.abs(element.currentTime - at / 1000) > 0.2 && element.readyState >= 1) element.currentTime = at / 1000;
                                                if (playing && !muted && element.paused) void element.play().catch(() => undefined);
                                                if (!playing && !element.paused) element.pause();
                                            }}
                                        />
                                    )}
                                    {source?.url && asset?.kind === "image" && <img className="size-full object-contain" src={source.url} alt={asset.name} />}
                                </div>
                            );
                        })}
                    {texts.map((layer) => (
                        <span key={layer.id} className="pointer-events-none absolute inset-x-3 top-[8%] whitespace-pre-wrap break-words text-center font-bold" style={{ fontSize: `${(layer.fontScale ?? 1) * 22}px`, textShadow: "0 1px 2px #000" }}>
                            {layer.text}
                        </span>
                    ))}
                    {!!caption && <PreviewCaption text={caption} style={style} fontScale={cue?.fontScale} x={cue?.x} y={cue?.y} width={frame.width} height={frame.height} />}
                </div>
            </div>
            <div className="cut-toolbar gap-2">
                <button
                    type="button"
                    aria-label="播放或暂停"
                    title="播放或暂停"
                    className="grid size-8 shrink-0 place-items-center rounded border"
                    disabled={!total}
                    onClick={() => {
                        if (!playing && time >= total) onTime(0);
                        onPlaying(!playing);
                    }}
                >
                    {playing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
                </button>
                <span className="whitespace-nowrap text-xs tabular-nums" aria-label="当前与总时长">
                    {cutTimecode(time)} / {cutTimecode(total)}
                </span>
                <button type="button" className="cut-icon-button" title={muted ? "打开声音" : "静音预览"} aria-label={muted ? "打开声音" : "静音预览"} aria-pressed={muted} onClick={() => onMuted(!muted)}>
                    {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
                </button>
                <input
                    aria-label="播放位置"
                    name="playback-position"
                    type="range"
                    className="min-w-0 flex-1"
                    min={0}
                    max={Math.max(1, total)}
                    step={16}
                    value={Math.min(total, time)}
                    disabled={!total}
                    onChange={(event) => {
                        onPlaying(false);
                        onTime(Math.min(total, event.target.valueAsNumber));
                    }}
                />
            </div>
            {mixTask && <CutTaskProgress store={mixTask} onCancel={onMixCancel} />}
        </main>
    );
}

/** 用与成片导出相同的绘制函数渲染字幕，保证预览的字体、描边和位置与烧录结果一致。 */
function PreviewCaption({ text, style, fontScale, x, y, width, height }: { text: string; style: CutCaptionStyle; fontScale?: number; x?: number; y?: number; width: number; height: number }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const canvas = ref.current;
        if (!canvas) return;
        canvas.width = width;
        canvas.height = height;
        paintCutCaption(canvas, text, cutCaptionStyleWithScale(style, fontScale), { x, y });
    }, [text, style, fontScale, x, y, width, height]);
    return <canvas ref={ref} className="pointer-events-none absolute inset-0 size-full" aria-hidden="true" />;
}
function PlaybackClip({
    clip,
    start,
    end,
    time,
    playing,
    muted,
    videoRef,
    sourceStates,
    onError,
}: {
    clip: CutClip;
    start: number;
    end: number;
    time: number;
    playing: boolean;
    muted: boolean;
    videoRef: RefObject<HTMLVideoElement | null>;
    sourceStates: Record<string, SourceState>;
    onError: (text: string) => void;
}) {
    const ref = videoRef;
    const state = sourceStates[clip.asset.id];
    const desired = sourceAt(clip, Math.max(0, time - start)) / 1000;
    const framing = cutFramingAt(clip, Math.round(desired * 1000));
    const transform = cutTransform(framing);
    useEffect(() => {
        const video = ref.current;
        if (!video || !state?.url) return;
        const element = video;
        video.volume = Math.min(1, clip.volume) * (muted ? 0 : 1);
        video.playbackRate = clip.speed ?? 1;
        const sync = () => {
            if (Math.abs(element.currentTime - desired) > 0.32) element.currentTime = desired;
            if (playing)
                void element.play().catch((error) => {
                    if (error?.name !== "AbortError") onError("预览播放失败，请检查源视频");
                });
            else element.pause();
        };
        if (element.readyState >= 1) sync();
        else element.addEventListener("loadedmetadata", sync, { once: true });
        return () => {
            element.removeEventListener("loadedmetadata", sync);
            element.pause();
        };
    }, [desired, muted, playing, clip.volume, clip.speed, state?.url, ref, onError]);
    if (!clip.asset.kind || clip.asset.kind === "video")
        return state?.url ? (
            <video
                ref={ref}
                className="size-full object-contain"
                src={state.url}
                style={{ opacity: Math.min(1, cutFadeGain(cutFadeWindow(clip), Math.max(0, time - start))), transform: `translate(${transform.x}%,${transform.y}%) scale(${transform.scale})` }}
                muted={muted}
                playsInline
                preload="auto"
                onError={() => onError("无法解码当前视频")}
            />
        ) : (
            <span className="absolute inset-0 grid place-items-center text-xs text-white/65">{state?.error || "正在读取素材…"}</span>
        );
    if (clip.asset.kind === "image")
        return state?.url ? (
            <img className="size-full object-contain" src={state.url} alt={clip.asset.name} style={{ transform: `translate(${transform.x}%,${transform.y}%) scale(${transform.scale})` }} />
        ) : (
            <span className="absolute inset-0 grid place-items-center text-xs text-white/65">{state?.error || "正在读取素材…"}</span>
        );
    return <span className="absolute inset-0 grid place-items-center text-xs text-white/65">{clip.asset.name}</span>;
}
