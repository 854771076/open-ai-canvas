import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Film } from "lucide-react";
import {
    clipDuration,
    clipOffsetAt,
    CUT_FPS,
    cutFadeGain,
    cutFadeWindow,
    cutFrameSize,
    cutAudioRange,
    cutTransform,
    overlayPosition,
    sourceAt,
    type CutAsset,
    type CutAudioLayer,
    type CutClip,
    type CutCue,
    type CutFraming,
    type CutMusic,
    type CutOverlay,
    type CutResolution,
} from "@/lib/cut/cut-document";
import { cutAudioSeam, musicFadeLength } from "@/lib/cut/cut-audio";
import { cutCaptionStyleWithScale, DEFAULT_CUT_CAPTION_STYLE, paintCutCaption, type CutCaptionStyle } from "@/lib/cut/cut-caption";
import { cutTextLayerStyle, cutTextStyleById, type CutTextLayer } from "@/lib/cut/cut-text";
import { colorGradeCssFilter, type CanvasColorGrade } from "@/lib/canvas/canvas-color-grade";
import { transitionAudioVolumes, type CutTransitionKind } from "@/lib/cut/cut-transition";
import { cutAssetUrl } from "@/lib/canvas-clip/media";
import { CutLutVideo } from "@/components/canvas/cut/cut-lut-video";
import type { CutLut } from "@/lib/cut/cut-lut";
import { CutTextOverlay, type CutTextInteraction } from "./text-overlay";

function useCutUrl(asset: CutAsset | undefined, storageKey: string) {
    const [state, setState] = useState<{ storageKey: string; origin: CutAsset["origin"]; id: string; resourceId?: string; url: string; error: string }>();
    const id = asset?.id;
    const origin = asset?.origin;
    const name = asset?.name;
    const resourceId = asset?.resourceId;
    useEffect(() => {
        if (!id || !origin || name === undefined) return;
        const identity = { storageKey, origin, id, resourceId };
        let live = true;
        let release: (() => void) | undefined;
        void cutAssetUrl({ id, origin, name, resourceId }, storageKey)
            .then((source) => {
                if (!live) {
                    source.release();
                    return;
                }
                release = source.release;
                setState({ ...identity, url: source.url, error: "" });
            })
            .catch((reason) => {
                if (live) setState({ ...identity, url: "", error: reason instanceof Error ? reason.message : "素材读取失败" });
            });
        return () => {
            live = false;
            release?.();
        };
    }, [id, origin, name, resourceId, storageKey]);
    return state && state.storageKey === storageKey && state.id === id && state.origin === origin && state.resourceId === resourceId ? state : { url: "", error: "" };
}

export function CutPreview({
    active,
    nextClip,
    framing,
    caption,
    storageKey,
    ratio,
    resolution,
    position,
    seekSerial,
    playing,
    music,
    layers,
    mixUrl,
    timelineDuration,
    clips,
    index,
    overlay,
    overlays,
    onTime,
    onEnd,
    onError,
    captionStyle,
    grade,
    gradeLut,
    texts,
    transition,
    textInteraction,
    captionCue,
    captionInteraction,
}: {
    active?: { clip: CutClip; start: number; end: number };
    nextClip?: CutClip;
    framing: CutFraming;
    caption: string;
    storageKey: string;
    ratio: string;
    resolution?: CutResolution;
    position: number;
    seekSerial: number;
    playing: boolean;
    music: CutMusic | null;
    layers?: CutAudioLayer[];
    mixUrl?: string;
    timelineDuration: number;
    clips: CutClip[];
    index: number;
    overlay?: CutOverlay | null;
    overlays?: CutOverlay[];
    onTime: (position: number) => void;
    onEnd: () => void;
    onError: (text: string) => void;
    captionStyle?: CutCaptionStyle;
    grade?: CanvasColorGrade | null;
    gradeLut?: { lut: CutLut; intensity: number } | null;
    texts?: CutTextLayer[];
    transition?: { clip: CutClip; startMs: number; endMs: number; kind: CutTransitionKind };
    textInteraction?: CutTextInteraction;
    captionCue?: Pick<CutCue, "id" | "text" | "x" | "y" | "fontScale">;
    captionInteraction?: CutTextInteraction;
}) {
    const video = useRef<HTMLVideoElement>(null);
    const image = useRef<HTMLImageElement>(null);
    const transitionVideo = useRef<HTMLVideoElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const clock = useRef(position);
    const handoff = useRef<{ clipId: string; seekSerial: number; url: string } | null>(null);
    clock.current = position;
    const videoSrc = useCutUrl(active?.clip.asset, storageKey);
    const transitionSrc = useCutUrl(transition?.clip.asset, storageKey);
    const callbacks = useRef({ onTime, onEnd, onError });
    callbacks.current = { onTime, onEnd, onError };
    const { width, height } = cutFrameSize(ratio, resolution);
    const lutActive = Boolean(gradeLut && gradeLut.intensity > 0 && gradeLut.lut.size >= 2);
    const clip = active?.clip;
    const still = clip?.asset.kind === "image";
    const gap = !clip && clips.length > 0;
    const contiguousNextId = !transition && clip && nextClip && nextClip.asset.origin === clip.asset.origin && nextClip.asset.id === clip.asset.id && nextClip.inMs === clip.outMs ? nextClip.id : undefined;
    const start = active?.start ?? 0;
    const offset = Math.max(0, position - start);
    const duration = clip ? clipDuration(clip) : 0;
    const gain = clip ? cutFadeGain(cutFadeWindow(clip), offset) : 1;
    const seam = clip ? cutAudioSeam(clips, index) : { fadeIn: 0, fadeOut: 0 };
    const sourceGain = gain * Math.max(0, Math.min(1, seam.fadeIn ? offset / seam.fadeIn : 1, seam.fadeOut ? (duration - offset) / seam.fadeOut : 1));
    const transform = cutTransform(framing);
    const activeOverlays = overlays ?? (overlay ? [overlay] : []);
    const transitionFade = transition?.kind === "fadeblack" || transition?.kind === "fadewhite";
    const transitionT = transition ? Math.max(0, Math.min(1, (position - transition.startMs) / Math.max(1, transition.endMs - transition.startMs))) : 0;
    const incomingOffset = transition ? Math.max(0, position - transition.startMs) : 0;
    const incomingSeam = transition && clips[index + 1] ? cutAudioSeam(clips, index + 1).fadeIn : 0;
    const incomingGain = transition ? cutFadeGain(cutFadeWindow(transition.clip), incomingOffset) * (incomingSeam ? Math.min(1, incomingOffset / incomingSeam) : 1) : 0;
    const [outVolume, inVolume] = transitionAudioVolumes(transitionT, (clip?.volume ?? 0) * sourceGain, (transition?.clip.volume ?? 0) * incomingGain, Boolean(mixUrl));
    const transitionAfterMid = transitionFade && transitionT >= 0.5;
    const baseOpacity = gain * (transitionFade && transitionAfterMid ? 0 : 1);
    // 转场结束后由主播放器接管，移除 DOM 前先停掉第二路原声。
    useLayoutEffect(() => {
        const element = transitionVideo.current;
        return () => element?.pause();
    }, [transitionSrc.url, transition?.clip.id]);
    useEffect(() => {
        const element = transitionVideo.current;
        if (!element || !transition || !transitionSrc.url) return;
        const target = sourceAt(transition.clip, Math.max(0, position - transition.startMs)) / 1000;
        element.volume = inVolume;
        element.playbackRate = transition.clip.speed ?? 1;
        if (Math.abs(element.currentTime - target) > 0.05) element.currentTime = target;
        if (playing) {
            if (element.paused)
                void element.play().catch((error) => {
                    if (error?.name !== "AbortError" && transitionVideo.current === element) callbacks.current.onError("转场预览播放失败，请检查源视频");
                });
        } else element.pause();
    }, [transition, transitionSrc.url, position, playing, inVolume]);
    useEffect(() => {
        if (canvas.current) paintCutCaption(canvas.current, caption, cutCaptionStyleWithScale(captionStyle, captionCue?.fontScale), { x: captionCue?.x, y: captionCue?.y });
    }, [caption, captionStyle, captionCue?.x, captionCue?.y, captionCue?.fontScale, width, height]);
    useEffect(() => {
        const element = video.current;
        if (!element || !clip || !videoSrc.url) return;
        let live = true;
        const previous = handoff.current;
        handoff.current = null;
        function seekToClock() {
            if (!live || !element || !clip) return;
            const target = sourceAt(clip, clock.current - start) / 1000;
            if (Math.abs(element.currentTime - target) >= 0.0005) element.currentTime = target;
        }
        function sync() {
            if (!live || !element || !clip) return;
            element.playbackRate = clip.speed ?? 1;
            if (!playing) {
                element.pause();
                if (element.seeking) element.addEventListener("seeked", seekToClock, { once: true });
                else seekToClock();
                return;
            }
            const continuous = previous?.clipId === clip.id && previous.seekSerial === seekSerial && previous.url === videoSrc.url;
            if (!continuous || element.paused) seekToClock();
            if (element.paused)
                void element.play().catch((reason) => {
                    if (live && reason?.name !== "AbortError") callbacks.current.onError("预览播放失败，请检查源视频");
                });
        }
        if (element.readyState >= 1) sync();
        else element.addEventListener("loadedmetadata", sync, { once: true });
        return () => {
            live = false;
            element.removeEventListener("loadedmetadata", sync);
            element.removeEventListener("seeked", seekToClock);
        };
    }, [videoSrc.url, clip?.id, clip?.inMs, clip?.outMs, clip?.speed, start, seekSerial, playing]);
    useEffect(() => {
        if (video.current) video.current.volume = outVolume;
    }, [clip?.id, videoSrc.url, outVolume]);
    useEffect(() => {
        const element = video.current;
        if (!element || !clip || !playing || !videoSrc.url) return;
        let frame = 0;
        let lastFrame = -1;
        function tick() {
            if (!element || !clip) return;
            if (!element.paused && !element.seeking) {
                const time = Math.round(element.currentTime * 1000);
                if (time >= clip.outMs) {
                    if (contiguousNextId) handoff.current = { clipId: contiguousNextId, seekSerial, url: videoSrc.url };
                    else element.pause();
                    callbacks.current.onEnd();
                    return;
                }
                const elapsed = Math.min(duration - 1, clipOffsetAt(clip, time));
                const currentFrame = Math.floor((elapsed * CUT_FPS) / 1000);
                if (elapsed >= 0 && currentFrame !== lastFrame) {
                    lastFrame = currentFrame;
                    callbacks.current.onTime(start + elapsed);
                }
            }
            frame = requestAnimationFrame(tick);
        }
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [videoSrc.url, clip?.id, clip?.inMs, clip?.outMs, clip?.speed, start, duration, contiguousNextId, playing, seekSerial]);
    // 静帧没有媒体时钟，拖动播放头或切换片段后从新的时间点计时。
    useEffect(() => {
        if (!still || !playing || !videoSrc.url) return;
        const base = clock.current;
        const from = performance.now();
        let frame = 0;
        function tick() {
            const next = base + Math.round(performance.now() - from);
            if (next >= start + duration) return callbacks.current.onEnd();
            callbacks.current.onTime(next);
            frame = requestAnimationFrame(tick);
        }
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [still, playing, videoSrc.url, clip?.id, seekSerial, start, duration]);
    return (
        <div className="cut-monitor">
            <div
                className="cut-frame"
                style={{ aspectRatio: `${width}/${height}`, width: `min(100cqw, ${(width / height) * 100}cqh)` }}
                onPointerDown={(event) => {
                    if ((!textInteraction || textInteraction.disabled) && (!captionInteraction || captionInteraction.disabled)) return;
                    if (event.target instanceof Element && event.target.closest(".cut-text-edit-layer")) return;
                    textInteraction?.onSelect(null);
                    captionInteraction?.onSelect(null);
                }}
            >
                {still && videoSrc.url ? (
                    <img
                        alt="静帧预览"
                        ref={image}
                        src={videoSrc.url}
                        onError={() => onError("无法读取静帧")}
                        style={{ width: "100%", height: "100%", objectFit: "contain", opacity: baseOpacity, transform: `translate(${transform.x}%,${transform.y}%) scale(${transform.scale})`, filter: grade ? colorGradeCssFilter(grade) : undefined }}
                    />
                ) : clip && videoSrc.url ? (
                    <video
                        key={videoSrc.url}
                        ref={video}
                        src={videoSrc.url}
                        playsInline
                        preload="auto"
                        aria-label="剪辑预览"
                        style={{
                            opacity: baseOpacity,
                            transform: `translate(${transform.x}%,${transform.y}%) scale(${transform.scale})`,
                            filter: !lutActive && grade ? colorGradeCssFilter(grade) : undefined,
                        }}
                        onEnded={() => {
                            if (playing) onEnd();
                        }}
                        onError={() => onError("无法解码当前视频")}
                    />
                ) : (
                    <div className="cut-placeholder">
                        <Film aria-hidden />
                        <span role={videoSrc.error ? "alert" : "status"}>{videoSrc.error || (gap ? "空白段" : !clips.length && timelineDuration ? "音频预览" : "正在读取镜头…")}</span>
                    </div>
                )}
                {lutActive && clip && videoSrc.url && gradeLut && (
                    <CutLutVideo
                        video={still ? image : video}
                        lut={gradeLut.lut}
                        intensity={gradeLut.intensity}
                        width={width}
                        height={height}
                        style={{
                            opacity: baseOpacity,
                            transform: `translate(${transform.x}%,${transform.y}%) scale(${transform.scale})`,
                            filter: grade ? colorGradeCssFilter(grade) : undefined,
                        }}
                    />
                )}
                {transition?.clip.asset.kind === "image" && transitionSrc.url ? (
                    <img className="cut-transition-video" src={transitionSrc.url} alt="转场预览" style={{ width: "100%", height: "100%", objectFit: "contain", ...transitionVideoStyle(transition.kind, transitionT) }} />
                ) : (
                    transition &&
                    transitionSrc.url && (
                        <video
                            className="cut-transition-video"
                            ref={transitionVideo}
                            src={transitionSrc.url}
                            aria-label="转场预览"
                            playsInline
                            muted={Boolean(mixUrl) || transition.clip.volume === 0}
                            preload="auto"
                            style={transitionVideoStyle(transition.kind, transitionT)}
                            onError={() => onError("无法解码转场视频")}
                        />
                    )
                )}
                {transitionFade && <div aria-hidden className="cut-transition-flash" style={{ background: transition?.kind === "fadeblack" ? "#000" : "#fff", opacity: 1 - Math.abs(transitionT * 2 - 1) }} />}
                {activeOverlays.map((item, index) => (
                    <CutOverlayLayer key={item.id ?? `${item.asset.id}:${item.startMs}:${index}`} overlay={item} storageKey={storageKey} position={position} playing={playing} onError={onError} />
                ))}
                {caption && <canvas ref={canvas} width={width} height={height} aria-label={caption} />}
                {caption && captionCue && captionInteraction && (
                    <CutTextOverlay
                        noun="字幕"
                        items={[{ id: captionCue.id, text: caption, editText: captionCue.text, style: captionStyle ?? DEFAULT_CUT_CAPTION_STYLE, x: captionCue.x, y: captionCue.y, fontScale: captionCue.fontScale }]}
                        width={width}
                        height={height}
                        interaction={captionInteraction}
                    />
                )}
                {texts?.map((layer) => (
                    <CutTextCanvas key={layer.id} layer={layer} width={width} height={height} />
                ))}
                {texts && textInteraction && (
                    <CutTextOverlay
                        items={texts.map((layer) => ({ id: layer.id, text: layer.text, style: cutTextStyleById(layer.styleId), x: layer.x, y: layer.y, fontScale: layer.fontScale }))}
                        width={width}
                        height={height}
                        interaction={textInteraction}
                    />
                )}
            </div>
            {mixUrl ? (
                <CutAudioMonitor url={mixUrl} duration={timelineDuration} offset={position} volume={1} playing={playing} video={video} onError={onError} />
            ) : (
                <>
                    {music && (
                        <CutAudioMonitor
                            track={music}
                            storageKey={storageKey}
                            duration={Math.min(cutAudioRange(music).durationMs, timelineDuration - music.startMs)}
                            offset={position - music.startMs}
                            fromMs={cutAudioRange(music).inMs}
                            volume={music.volume}
                            playing={playing}
                            video={video}
                            onError={onError}
                        />
                    )}
                    {layers?.map((layer) => (
                        <CutAudioMonitor
                            key={layer.id}
                            track={layer}
                            storageKey={storageKey}
                            duration={Math.min(cutAudioRange(layer).durationMs, timelineDuration - layer.startMs)}
                            offset={position - layer.startMs}
                            fromMs={cutAudioRange(layer).inMs}
                            volume={layer.volume}
                            playing={playing}
                            video={video}
                            onError={onError}
                        />
                    ))}
                </>
            )}
        </div>
    );
}

function CutOverlayLayer({ overlay, storageKey, position, playing, onError }: { overlay: CutOverlay; storageKey: string; position: number; playing: boolean; onError: (text: string) => void }) {
    const element = useRef<HTMLVideoElement>(null);
    const source = useCutUrl(overlay.asset, storageKey);
    const offset = position - overlay.startMs;
    const visible = offset >= 0 && offset < overlay.durationMs;
    const point = overlayPosition(overlay);
    useEffect(() => {
        const video = element.current;
        if (!video || !source.url) return;
        const time = Math.max(0, (overlay.inMs ?? 0) + offset) / 1000;
        function sync() {
            if (!video) return;
            if (!visible) {
                video.pause();
                return;
            }
            if (!playing || video.paused || Math.abs(video.currentTime - time) > 0.16) video.currentTime = time;
            if (playing) {
                if (video.paused)
                    void video.play().catch((reason) => {
                        if (reason?.name !== "AbortError") onError("画中画播放失败");
                    });
            } else {
                video.pause();
            }
        }
        if (video.readyState >= 1) sync();
        else video.addEventListener("loadedmetadata", sync, { once: true });
        return () => video.removeEventListener("loadedmetadata", sync);
    }, [source.url, visible, playing, offset, overlay.inMs]);
    if (source.error) return <span role="alert">{source.error}</span>;
    if (!source.url) return null;
    return (
        <video
            className="cut-inset-video"
            ref={element}
            src={source.url}
            aria-label={`画中画 ${overlay.asset.name}`}
            playsInline
            muted
            preload="auto"
            style={{ visibility: visible ? "visible" : "hidden", left: `${point.x * 100}%`, top: `${point.y * 100}%`, width: `${overlay.scale * 100}%`, height: `${overlay.scale * 100}%` }}
            onError={() => onError("无法解码画中画视频")}
        />
    );
}

function CutTextCanvas({ layer, width, height }: { layer: CutTextLayer; width: number; height: number }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        if (ref.current) paintCutCaption(ref.current, layer.text, cutTextLayerStyle(layer), { x: layer.x, y: layer.y });
    }, [layer, width, height]);
    return <canvas ref={ref} width={width} height={height} aria-label={layer.text} />;
}

function transitionVideoStyle(kind: CutTransitionKind, progress: number): CSSProperties {
    switch (kind) {
        case "dissolve":
            return { opacity: progress };
        case "push":
            return { transform: `translateX(${(1 - progress) * 100}%)` };
        case "wipeleft":
            return { clipPath: `inset(0 0 0 ${(1 - progress) * 100}%)` };
        case "wiperight":
            return { clipPath: `inset(0 ${(1 - progress) * 100}% 0 0)` };
        default:
            return { opacity: progress >= 0.5 ? 1 : 0 };
    }
}

function CutAudioMonitor({
    track,
    url,
    storageKey,
    duration,
    offset,
    fromMs = 0,
    volume,
    playing,
    video,
    onError,
}: {
    track?: CutMusic;
    url?: string;
    storageKey?: string;
    duration: number;
    offset: number;
    fromMs?: number;
    volume: number;
    playing: boolean;
    video: React.RefObject<HTMLVideoElement | null>;
    onError: (text: string) => void;
}) {
    const source = useCutUrl(track?.asset, storageKey ?? "");
    const src = url ?? source.url;
    const audio = useRef<HTMLAudioElement>(null);
    const fade = musicFadeLength(track?.fadeMs, duration);
    const gain = fade ? Math.max(0, Math.min(1, offset / fade, (duration - offset) / fade)) : 1;
    useEffect(() => {
        const element = audio.current;
        if (!element || !src) return;
        element.volume = volume * gain;
        const videoStalled = Boolean(video.current && (video.current.paused || video.current.seeking));
        if (!playing || offset < 0 || offset >= duration || videoStalled) {
            if (!element.paused) element.pause();
            return;
        }
        const target = (fromMs + offset) / 1000;
        if (Math.abs(element.currentTime - target) > 0.16 || element.paused) element.currentTime = target;
        if (element.paused)
            void element.play().catch((error) => {
                if (error?.name !== "AbortError") onError("音轨播放失败");
            });
    }, [src, offset, fromMs, duration, volume, gain, playing, video, onError]);
    if (source.error) return <span role="alert">{source.error}</span>;
    return src ? <audio ref={audio} src={src} preload="auto" onError={() => onError(`无法解码${track?.asset.name || "混音试听"}`)} /> : null;
}
