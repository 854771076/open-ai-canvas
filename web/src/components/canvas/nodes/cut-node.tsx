import { AudioLines, Captions, Download, LoaderCircle, Magnet, Maximize2, Pause, PictureInPicture2, Play, Plus, Redo2, Scissors, Sparkles, SquarePlay, Trash2, Type, Undo2, Volume2, VolumeX } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { App } from "antd";

import { canvasCutDuration, readCanvasCutDocument, type CanvasCutDocument } from "@/lib/canvas/canvas-cut";
import type { CanvasTheme } from "@/lib/canvas-theme";
import type { CanvasNodeData } from "@/types/canvas";
import { ORIGINAL_FRAMING, applyCutEdit, canSplitClip, cutAudioRange, cutClipTrack, cutFramingAt, cutLayout, cutOverlays, cutTrackValue, sourceAt, type CutAsset, type CutEdit } from "@/lib/cut/cut-document";
import { cutLayoutWithTransitions, normalizeCutTransitions } from "@/lib/cut/cut-transition";
import { cutCaptionTrack, cutCueCaptionText, editedCueTrack } from "@/lib/cut/cut-captions";
import { cutCaptionStyleWithOverride } from "@/lib/cut/cut-caption";
import { activeCutTexts, type CutTextLayer } from "@/lib/cut/cut-text";
import { parseCutLutCube, scaleCutLutCube } from "@/lib/cut/cut-lut";
import { CUT_TIMELINE_ZOOM_MAX, CUT_TIMELINE_ZOOM_MIN, clampCutTimelineZoom, formatCutTimelineZoom, stepCutTimelineZoom, wheelCutTimelineZoom } from "@/lib/cut/cut-timeline-zoom";
import { CutPreview } from "@/lib/canvas-clip/preview";
import { CutFilmstrip } from "@/lib/canvas-clip/filmstrip";
import { CutWaveform } from "@/lib/canvas-clip/track-block";
import { snapCutTime, useCutTrackDrag, type CutDragPoint } from "@/lib/canvas-clip/track-drag";
import { downloadCutFile } from "@/lib/canvas-clip/media";
import { resourceFileUrl } from "@/services/api/resources";
import "@/lib/canvas-clip/episode-cut.css";

import { useCanvasNodeActions } from "../canvas-node-action-context";
import "./cut-node.css";

function formatCutClock(ms: number) {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function stopCanvasGesture(event: { stopPropagation: () => void }) {
    event.stopPropagation();
}

function cutNodeStorageKey(nodeId: string) {
    if (typeof window === "undefined") return `canvas-cut::${nodeId}`;
    const match = window.location.pathname.match(/\/canvas\/([^/?#]+)/);
    return `canvas-cut:${match?.[1] ?? ""}:${nodeId}`;
}

function activeCutRow(layout: ReturnType<typeof cutLayout>, position: number) {
    return layout.filter((row) => position >= row.start && position < row.end).sort((left, right) => cutClipTrack(right.clip) - cutClipTrack(left.clip) || right.end - left.end)[0];
}

function groupLanes<T>(items: T[], trackOf: (item: T) => number) {
    const groups = new Map<number, T[]>();
    for (const item of items) {
        const track = trackOf(item);
        groups.set(track, [...(groups.get(track) ?? []), item]);
    }
    return [...groups.entries()].sort(([left], [right]) => right - left).map(([track, items]) => ({ track, items }));
}

type CutNodeTimelineSelection = { kind: "clip" | "caption" | "text" | "overlay" | "music" | "audio"; id: string };

function CutNodeDraggableBlock({
    startMs,
    lengthMs,
    duration,
    minStart = 0,
    maxStart,
    anchors,
    selected,
    className,
    label,
    title,
    onSelect,
    onMove,
    onActivate,
    children,
}: {
    startMs: number;
    lengthMs: number;
    duration: number;
    minStart?: number;
    maxStart: number;
    anchors: number[];
    selected: boolean;
    className: string;
    label: string;
    title: string;
    onSelect: () => void;
    onMove: (startMs: number) => void;
    onActivate?: (offsetMs: number) => void;
    children: ReactNode;
}) {
    const gesture = useCutTrackDrag(false);
    const [preview, setPreview] = useState<number | null>(null);
    function targetStart(point: CutDragPoint) {
        const msPerPixel = duration / Math.max(1, point.width);
        const raw = startMs + point.delta * msPerPixel;
        return snapCutTime(raw, minStart, maxStart, point.alt ? [] : anchors, 8 * msPerPixel, lengthMs);
    }
    const shownStart = preview ?? startMs;
    return (
        <button
            type="button"
            className={`cut-node-block ${className}`}
            data-selected={selected || undefined}
            aria-pressed={selected}
            aria-label={label}
            title={title}
            style={{
                left: `${duration ? (shownStart / duration) * 100 : 0}%`,
                width: `${duration ? (Math.min(lengthMs, duration - shownStart) / duration) * 100 : 0}%`,
            }}
            onPointerDown={(event) => {
                if (event.button !== 0 || !event.isPrimary) return;
                event.stopPropagation();
                onSelect();
                gesture.begin(event, event.currentTarget.parentElement!, {
                    preview(point) {
                        setPreview(targetStart(point));
                    },
                    commit(point) {
                        const next = targetStart(point);
                        if (next !== startMs) onMove(next);
                    },
                    clear() {
                        setPreview(null);
                    },
                });
            }}
            onClick={(event) => {
                if (!gesture.allowClick(event.detail)) return;
                onSelect();
                const bounds = event.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left) / Math.max(1, bounds.width)));
                onActivate?.(Math.min(Math.max(0, lengthMs - 1), Math.round(ratio * lengthMs)));
            }}
            onFocus={() => onSelect()}
        >
            {children}
            {preview !== null ? <output className="cut-node-block-time">{formatCutClock(preview)}</output> : null}
        </button>
    );
}

export function CutNodeContent({ node, isSelected }: { node: CanvasNodeData; theme: CanvasTheme; isSelected: boolean }) {
    const { openCutDesk, addCutMaterial, updateMetadata, updateNode, panCanvasBy } = useCanvasNodeActions();
    const { message } = App.useApp();
    const cutDocument = useMemo(() => readCanvasCutDocument(node.metadata?.cut), [node.metadata?.cut]);
    const cut = cutDocument?.cut;
    const clips = cut?.clips ?? [];
    const duration = cutDocument ? canvasCutDuration(cutDocument) : 0;
    const layout = useMemo(() => (cutDocument ? cutLayoutWithTransitions(clips, cutDocument.transitions) : []), [cutDocument, clips]);
    const [head, setHead] = useState(() => {
        const first = layout.reduce((min, row) => Math.min(min, row.start), Number.POSITIVE_INFINITY);
        return Number.isFinite(first) ? first : 0;
    });
    const [seekSerial, setSeekSerial] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [muted, setMuted] = useState(false);
    const [zoom, setZoom] = useState(1);
    const [snap, setSnap] = useState(true);
    const [error, setError] = useState("");
    const [history, setHistory] = useState<{ past: CanvasCutDocument[]; future: CanvasCutDocument[] }>({ past: [], future: [] });
    const [captionBusy, setCaptionBusy] = useState(false);
    const [downloadBusy, setDownloadBusy] = useState(false);
    const [selection, setSelection] = useState<CutNodeTimelineSelection | null>(null);
    const captionAbort = useRef<AbortController | null>(null);
    const downloadAbort = useRef<AbortController | null>(null);
    const nodeUiRef = useRef<HTMLDivElement>(null);
    const dockRef = useRef<HTMLDivElement>(null);
    const timelineRef = useRef<HTMLDivElement>(null);
    const timelineScrollRef = useRef<HTMLDivElement>(null);
    const zoomAnchorRef = useRef<{ ratio: number; offset: number } | null>(null);
    const initialSeekDone = useRef(false);
    const pendingDocument = useRef<CanvasCutDocument | null>(null);
    const latestDocument = useRef(cutDocument);
    latestDocument.current = cutDocument;
    const storageKey = useMemo(() => cutNodeStorageKey(node.id), [node.id]);

    useEffect(() => {
        if (!isSelected) setPlaying(false);
    }, [isSelected]);

    useEffect(() => {
        if (pendingDocument.current) {
            // readCanvasCutDocument returns a fresh wrapper, so compare content.
            // Keep the pending marker after a match: React may re-run the effect,
            // and a later external (desk) change must still invalidate stale history.
            if (JSON.stringify(pendingDocument.current) === JSON.stringify(cutDocument)) return;
            pendingDocument.current = null;
        }
        setHistory((current) => (current.past.length || current.future.length ? { past: [], future: [] } : current));
    }, [cutDocument]);

    useEffect(() => {
        if (!updateNode) return;
        updateNode(node.id, (current) => {
            const width = Math.max(current.width, 920);
            return current.width === width ? current : { ...current, width };
        });
    }, [node.id, updateNode]);

    useEffect(() => {
        if (!isSelected || !duration || !panCanvasBy) return;
        const frame = window.requestAnimationFrame(() => {
            const preview = nodeUiRef.current?.querySelector<HTMLElement>(".cut-node-preview");
            if (!preview) return;
            const rect = preview.getBoundingClientRect();
            const visibleTop = 56;
            if (rect.top < visibleTop) panCanvasBy(0, visibleTop - rect.top);
        });
        return () => window.cancelAnimationFrame(frame);
    }, [isSelected, duration, panCanvasBy]);

    useEffect(
        () => () => {
            captionAbort.current?.abort();
            downloadAbort.current?.abort();
        },
        [],
    );

    const position = Math.min(head, duration);
    const transitionIndex = layout.findIndex((row, i) => i > 0 && row.transition && position >= row.start && position < layout[i - 1].end);
    const incoming = layout[transitionIndex];
    const activeRow = transitionIndex > 0 ? layout[transitionIndex - 1] : activeCutRow(layout, position);
    const activeIndex = activeRow ? layout.indexOf(activeRow) : -1;
    const selectedClipRow = selection?.kind === "clip" ? layout.find((row) => row.clip.id === selection.id) : undefined;
    const cues = useMemo(() => (cut ? cutCaptionTrack(cut, cutDocument?.transitions) : []), [cut, cutDocument?.transitions]);
    const cue = cues.find((item) => item.startMs <= position && position < item.endMs);
    const captionStyle = cutCaptionStyleWithOverride(cutDocument?.captionStyle, cutDocument?.captionStyleOverride);
    const activeTexts = activeCutTexts(cutDocument?.texts, position);
    const overlays = useMemo(() => (cut ? cutOverlays(cut) : []), [cut]);
    const videoLanes = useMemo(() => groupLanes(layout, (row) => cutClipTrack(row.clip)), [layout]);
    const captionLanes = useMemo(
        () =>
            groupLanes(
                cues.filter((item) => item.startMs < duration),
                (item) => cutTrackValue(item.track),
            ),
        [cues, duration],
    );
    const textLanes = useMemo(
        () =>
            groupLanes(
                (cutDocument?.texts ?? []).filter((item) => item.startMs < duration),
                (item) => cutTrackValue(item.track),
            ),
        [cutDocument?.texts, duration],
    );
    const overlayLanes = useMemo(
        () =>
            groupLanes(
                overlays.filter((item) => item.startMs < duration),
                (item) => cutTrackValue(item.track),
            ),
        [overlays, duration],
    );
    const audioLanes = useMemo(() => {
        const entries: Array<{ key: string; asset: CutAsset; startMs: number; lengthMs: number; fromMs: number; toMs: number; name: string; track: number }> = [];
        if (cut?.music && cut.music.startMs < duration) {
            const range = cutAudioRange(cut.music);
            entries.push({
                key: "music",
                asset: cut.music.asset,
                startMs: cut.music.startMs,
                lengthMs: Math.min(range.durationMs, duration - cut.music.startMs),
                fromMs: range.inMs,
                toMs: Math.min(range.outMs, range.inMs + duration - cut.music.startMs),
                name: cut.music.asset.name,
                track: cutTrackValue(cut.music.track),
            });
        }
        for (const [index, layer] of (cut?.audioLayers ?? []).entries()) {
            if (layer.startMs >= duration) continue;
            const range = cutAudioRange(layer);
            entries.push({
                key: layer.id,
                asset: layer.asset,
                startMs: layer.startMs,
                lengthMs: Math.min(range.durationMs, duration - layer.startMs),
                fromMs: range.inMs,
                toMs: Math.min(range.outMs, range.inMs + duration - layer.startMs),
                name: layer.asset.name,
                track: layer.track === undefined ? cutTrackValue(index + 1) : cutTrackValue(layer.track),
            });
        }
        return groupLanes(entries, (item) => item.track);
    }, [cut?.music, cut?.audioLayers, duration]);

    useLayoutEffect(() => {
        const dock = dockRef.current;
        if (!dock || !updateNode) return;
        const syncHeight = () => {
            const height = dock.offsetHeight;
            if (height > 0) updateNode(node.id, (current) => (current.height === height ? current : { ...current, height }));
        };
        syncHeight();
        const observer = new ResizeObserver(syncHeight);
        observer.observe(dock, { box: "border-box" });
        return () => observer.disconnect();
    }, [node.id, updateNode]);

    useEffect(() => {
        if (initialSeekDone.current || !clips.length) return;
        initialSeekDone.current = true;
        if (activeRow) return;
        const first = layout.reduce((min, row) => Math.min(min, row.start), Number.POSITIVE_INFINITY);
        if (Number.isFinite(first) && first > 0) {
            setHead(first);
            setSeekSerial((value) => value + 1);
        }
    }, [activeRow, clips.length, layout]);

    useEffect(() => {
        nodeUiRef.current?.querySelectorAll<HTMLMediaElement>("video:not(.cut-inset-video):not(.cut-transition-video), audio").forEach((element) => {
            element.muted = muted;
        });
    });

    useEffect(() => {
        if (!playing || activeRow || !duration) return;
        const next = layout.filter((row) => row.start > position).sort((left, right) => left.start - right.start)[0];
        const target = next?.start ?? duration;
        const from = performance.now();
        const startedAt = position;
        const timer = window.setInterval(() => {
            const nextMs = Math.min(target, Math.round(startedAt + performance.now() - from));
            setHead(nextMs);
            if (nextMs >= target) {
                window.clearInterval(timer);
                if (target >= duration) setPlaying(false);
            }
        }, 50);
        return () => window.clearInterval(timer);
        // 进入空白段时启动计时；activeRow / layout 变化会清理并重新判断。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [playing, activeRow, duration, layout]);

    function seekTo(ms: number) {
        setPlaying(false);
        setHead(Math.max(0, Math.min(duration, Math.round(ms))));
        setSeekSerial((value) => value + 1);
    }

    function togglePlayback() {
        if (!duration) return;
        if (playing) {
            setPlaying(false);
            return;
        }
        if (position >= duration - 1) {
            setHead(0);
            setSeekSerial((value) => value + 1);
        }
        setPlaying(true);
    }

    function beginTimelineScrub(event: ReactPointerEvent<HTMLDivElement>) {
        if (event.button !== 0 || !duration) return;
        const timeline = timelineRef.current;
        if (!timeline) return;
        event.stopPropagation();
        function apply(clientX: number) {
            const rect = timeline!.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
            setPlaying(false);
            setHead(Math.round(ratio * duration));
            setSeekSerial((value) => value + 1);
        }
        apply(event.clientX);
        const element = event.currentTarget;
        const move = (pointer: PointerEvent) => apply(pointer.clientX);
        const finish = () => {
            element.removeEventListener("pointermove", move);
            element.removeEventListener("pointerup", finish);
            element.removeEventListener("pointercancel", finish);
        };
        element.setPointerCapture?.(event.pointerId);
        element.addEventListener("pointermove", move);
        element.addEventListener("pointerup", finish);
        element.addEventListener("pointercancel", finish);
    }

    function changeZoom(next: number, clientX?: number) {
        const normalized = clampCutTimelineZoom(next);
        if (normalized === zoom) return;
        const scroll = timelineScrollRef.current;
        if (scroll) {
            const rect = scroll.getBoundingClientRect();
            const pointX = Math.min(rect.right, Math.max(rect.left, clientX ?? rect.left + rect.width / 2));
            zoomAnchorRef.current = {
                ratio: (scroll.scrollLeft + pointX - rect.left) / Math.max(1, scroll.scrollWidth),
                offset: pointX - rect.left,
            };
        }
        setZoom(normalized);
    }

    useLayoutEffect(() => {
        const anchor = zoomAnchorRef.current;
        const scroll = timelineScrollRef.current;
        if (!anchor || !scroll) return;
        zoomAnchorRef.current = null;
        scroll.scrollLeft = Math.max(0, anchor.ratio * scroll.scrollWidth - anchor.offset);
    }, [zoom]);

    useEffect(() => {
        const scroll = timelineScrollRef.current;
        if (!scroll || !isSelected) return;
        function onWheel(event: WheelEvent) {
            if (!(event.ctrlKey || event.metaKey)) return;
            event.preventDefault();
            event.stopPropagation();
            changeZoom(wheelCutTimelineZoom(zoom, event.deltaY), event.clientX);
        }
        scroll.addEventListener("wheel", onWheel, { passive: false });
        return () => scroll.removeEventListener("wheel", onWheel);
    }, [isSelected, zoom]);

    useEffect(() => {
        if (!isSelected || !duration) return;
        function onKeyDown(event: KeyboardEvent) {
            if (event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey)) return;
            if (document.querySelector("[data-canvas-cut-desk]")) return;
            if (document.querySelectorAll(".cut-node-ui[data-selected='true']").length > 1) return;
            const target = event.target instanceof Element ? event.target : null;
            if (target?.closest("input:not([type=range]):not([data-cut-playhead]), textarea, select, [contenteditable=true]")) return;
            let next: number | null = null;
            if (event.key === "=" || event.key === "+" || event.code === "NumpadAdd") next = stepCutTimelineZoom(zoom, 1);
            else if (event.key === "-" || event.key === "_" || event.code === "NumpadSubtract") next = stepCutTimelineZoom(zoom, -1);
            else if (event.key === "0" && !event.shiftKey) next = 1;
            if (next === null) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            changeZoom(next);
        }
        window.addEventListener("keydown", onKeyDown, true);
        return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [duration, isSelected, zoom]);

    function onEnd() {
        if (!activeRow) return;
        setHead(activeRow.end);
        if (activeRow.end >= duration) setPlaying(false);
    }

    async function downloadCut() {
        if (!cutDocument || !duration || downloadBusy) return;
        setPlaying(false);
        setError("");
        downloadAbort.current?.abort();
        const controller = new AbortController();
        downloadAbort.current = controller;
        setDownloadBusy(true);
        message.loading({ key: "cut-node-download", content: "正在本机导出成片…", duration: 0 });
        try {
            let lutOption: { cube: string } | undefined;
            if (cutDocument.lut) {
                const response = await fetch(resourceFileUrl(cutDocument.lut.resourceId), { credentials: "include", signal: controller.signal });
                if (!response.ok) throw new Error(`LUT 文件读取失败（${response.status}）`);
                const cube = await response.text();
                const lut = parseCutLutCube(cube);
                const intensity = cutDocument.lut.intensity ?? 1;
                lutOption = { cube: intensity >= 1 ? cube : scaleCutLutCube(lut, intensity) };
            }
            controller.signal.throwIfAborted();
            const [{ renderEpisodeCut }] = await Promise.all([import("@/lib/canvas-clip/render")]);
            const { blob } = await renderEpisodeCut(
                cutDocument.cut,
                storageKey,
                cutDocument.ratio,
                controller.signal,
                (progress) => {
                    const suffix = progress.kind === "determinate" ? ` ${Math.round(progress.percent)}%` : "";
                    message.loading({ key: "cut-node-download", content: `${progress.label}${suffix}`, duration: 0 });
                },
                false,
                {
                    captionStyle: cutCaptionStyleWithOverride(cutDocument.captionStyle, cutDocument.captionStyleOverride),
                    includeAudioTail: true,
                    grade: cutDocument.grade ?? null,
                    texts: cutDocument.texts,
                    transitions: cutDocument.transitions,
                    bilingualSubtitles: cutDocument.bilingualSubtitles ?? false,
                    resolution: cutDocument.resolution ?? "1080p",
                    ...(lutOption ? { lut: lutOption } : {}),
                },
            );
            controller.signal.throwIfAborted();
            downloadCutFile(blob, `${node.title || "剪辑"}-成片.mp4`);
            message.success({ key: "cut-node-download", content: "成片已导出并开始下载", duration: 3 });
        } catch (reason) {
            if (controller.signal.aborted) return;
            const text = reason instanceof Error ? reason.message : String(reason);
            setError(text);
            message.error({ key: "cut-node-download", content: text, duration: 4 });
        } finally {
            if (downloadAbort.current === controller) downloadAbort.current = null;
            setDownloadBusy(false);
        }
    }

    function recordDocument(nextDocument: CanvasCutDocument) {
        if (!cutDocument || !updateMetadata) return;
        pendingDocument.current = nextDocument;
        setHistory((current) => ({ past: [...current.past.slice(-29), cutDocument], future: [] }));
        updateMetadata(node.id, { cut: nextDocument });
    }

    function applyNodeEdit(edit: CutEdit) {
        if (!cutDocument || !updateMetadata) return false;
        setPlaying(false);
        setError("");
        const nextCut = applyCutEdit(cutDocument.cut, edit);
        if (nextCut === cutDocument.cut) return false;
        recordDocument({ ...cutDocument, cut: nextCut, transitions: normalizeCutTransitions(nextCut.clips, cutDocument.transitions) });
        return true;
    }

    function undoCutEdit() {
        if (!cutDocument || !history.past.length || !updateMetadata) return;
        setPlaying(false);
        const previous = history.past[history.past.length - 1]!;
        pendingDocument.current = previous;
        setHistory((current) => ({ past: current.past.slice(0, -1), future: [cutDocument, ...current.future].slice(0, 30) }));
        updateMetadata(node.id, { cut: previous });
    }

    function redoCutEdit() {
        if (!cutDocument || !history.future.length || !updateMetadata) return;
        setPlaying(false);
        const next = history.future[0]!;
        pendingDocument.current = next;
        setHistory((current) => ({ past: [...current.past.slice(-29), cutDocument], future: current.future.slice(1) }));
        updateMetadata(node.id, { cut: next });
    }

    const splitRow = selection ? (selection.kind === "clip" ? selectedClipRow : undefined) : activeRow;
    const splitOffset = splitRow && position >= splitRow.start && position < splitRow.end ? position - splitRow.start : 0;
    const canSplitNow = Boolean(splitRow && position >= splitRow.start && position < splitRow.end && canSplitClip(splitRow.clip, splitOffset));

    function splitAtPlayhead() {
        if (!splitRow || !canSplitNow) return;
        if (applyNodeEdit({ type: "split", id: splitRow.clip.id, offsetMs: splitOffset, newId: crypto.randomUUID() })) {
            setSeekSerial((value) => value + 1);
        }
    }

    function removeTimelineTarget() {
        if (selection && selection.kind !== "clip") {
            if (selection.kind === "caption") {
                if (applyNodeEdit({ type: "captions", cues: cues.filter((item) => item.id !== selection.id) })) setSelection(null);
                return;
            }
            if (selection.kind === "text" && cutDocument) {
                setPlaying(false);
                recordDocument({ ...cutDocument, texts: (cutDocument.texts ?? []).filter((item) => item.id !== selection.id) });
                setSelection(null);
                return;
            }
            if (selection.kind === "overlay") {
                const nextOverlays = overlays.filter((item, index) => (item.id ?? `overlay-${index}`) !== selection.id);
                if (applyNodeEdit({ type: "overlays", overlays: nextOverlays })) setSelection(null);
                return;
            }
            if (selection.kind === "music") {
                if (applyNodeEdit({ type: "music", music: null })) setSelection(null);
                return;
            }
            if (selection.kind === "audio") {
                if (applyNodeEdit({ type: "removeAudioLayer", id: selection.id })) setSelection(null);
                return;
            }
        }
        const row = selection?.kind === "clip" ? selectedClipRow : activeRow;
        if (!row || !updateMetadata) return;
        const start = row.start;
        if (!applyNodeEdit({ type: "remove", id: row.clip.id })) return;
        setSelection(null);
        setHead(Math.min(duration, start));
        setSeekSerial((value) => value + 1);
    }

    function selectTimelineBlock(next: CutNodeTimelineSelection) {
        setSelection(next);
        setPlaying(false);
    }

    function moveClip(row: (typeof layout)[number], startMs: number) {
        if (!applyNodeEdit({ type: "position", id: row.clip.id, startMs, track: cutClipTrack(row.clip) })) return;
        setHead(Math.min(duration, startMs));
        setSeekSerial((value) => value + 1);
    }

    function moveCue(cue: (typeof cues)[number], startMs: number) {
        try {
            const nextCues = editedCueTrack(cues, [{ ...cue, startMs, endMs: startMs + (cue.endMs - cue.startMs) }], duration);
            if (applyNodeEdit({ type: "captions", cues: nextCues })) setHead(Math.min(duration, startMs));
        } catch {
            // 字幕轨之间不允许重叠，落点不合法时保持原位。
        }
    }

    function moveTextLayer(layer: CutTextLayer, startMs: number) {
        if (!cutDocument) return;
        setPlaying(false);
        recordDocument({
            ...cutDocument,
            texts: (cutDocument.texts ?? []).map((item) => (item.id === layer.id ? { ...item, startMs, endMs: startMs + (layer.endMs - layer.startMs) } : item)),
        });
        setHead(Math.min(duration, startMs));
    }

    function moveOverlay(index: number, startMs: number) {
        if (applyNodeEdit({ type: "overlays", overlays: overlays.map((item, itemIndex) => (itemIndex === index ? { ...item, startMs } : item)) })) setHead(Math.min(duration, startMs));
    }

    function moveAudioEntry(item: { key: string; startMs: number }, startMs: number) {
        if (item.key === "music") {
            if (cut?.music && applyNodeEdit({ type: "music", music: { ...cut.music, startMs } })) setHead(Math.min(duration, startMs));
            return;
        }
        const layer = cut?.audioLayers?.find((candidate) => candidate.id === item.key);
        if (layer && applyNodeEdit({ type: "audioLayer", layer: { ...layer, startMs } })) setHead(Math.min(duration, startMs));
    }

    async function recognizeSubtitles() {
        if (!cutDocument || !updateMetadata || captionBusy) return;
        setPlaying(false);
        setError("");
        captionAbort.current?.abort();
        const controller = new AbortController();
        captionAbort.current = controller;
        setCaptionBusy(true);
        message.loading({ key: "cut-node-captions", content: "正在识别字幕…", duration: 0 });
        try {
            const [{ renderEpisodeCut }, { transcribeCutAudio }] = await Promise.all([import("@/lib/canvas-clip/render"), import("@/components/canvas/cut/cut-offline-model")]);
            const { blob, durationMs: renderedDurationMs } = await renderEpisodeCut(cutDocument.cut, storageKey, cutDocument.ratio, controller.signal, () => {}, true, { transitions: cutDocument.transitions });
            controller.signal.throwIfAborted();
            const cues = await transcribeCutAudio(blob, { model: "whisper-tiny-en", language: cutDocument.captionLanguage === "en" ? "en" : "auto" }, controller.signal, () => {}, renderedDurationMs);
            controller.signal.throwIfAborted();
            if (!cues.length) throw new Error("没有识别到语音内容；请确认片段中有清晰的人声");
            const currentDocument = latestDocument.current;
            if (!currentDocument) return;
            recordDocument({ ...currentDocument, cut: { ...currentDocument.cut, captions: cues } });
            const firstVisibleCue = cues.find((item) => layout.some((row) => row.start < item.endMs && row.end > item.startMs));
            if (firstVisibleCue) {
                const row = layout.find((item) => item.start < firstVisibleCue.endMs && item.end > firstVisibleCue.startMs);
                if (row) setHead(Math.max(row.start, firstVisibleCue.startMs));
                setSeekSerial((value) => value + 1);
            }
            setPlaying(false);
            message.success({ key: "cut-node-captions", content: `已生成 ${cues.length} 条字幕`, duration: 3 });
        } catch (reason) {
            if (controller.signal.aborted) return;
            const text = reason instanceof Error ? reason.message : String(reason);
            setError(text);
            message.error({ key: "cut-node-captions", content: text, duration: 4 });
        } finally {
            if (captionAbort.current === controller) captionAbort.current = null;
            setCaptionBusy(false);
        }
    }

    const add = (event: MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        addCutMaterial?.(node);
    };
    const open = (event: MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        openCutDesk?.(node);
    };

    const tickCount = Math.max(2, Math.min(12, Math.round(6 * Math.sqrt(zoom))));
    const ticks = duration > 0 ? Array.from({ length: tickCount + 1 }, (_, index) => Math.round((duration * index) / tickCount)) : [];
    const snapAnchors = snap ? [0, ...layout.map((row) => row.end), position] : [];

    return (
        <div ref={nodeUiRef} className="cut-node-ui" data-selected={isSelected} data-cut-timeline-zoom-scope={isSelected ? "" : undefined}>
            {isSelected && duration > 0 ? (
                <div className="cut-node-preview" data-canvas-no-drag data-timeline-preview-root onPointerDown={stopCanvasGesture} onMouseDown={stopCanvasGesture} onDoubleClick={stopCanvasGesture}>
                    <CutPreview
                        active={activeRow}
                        framing={activeRow ? cutFramingAt(activeRow.clip, sourceAt(activeRow.clip, position - activeRow.start)) : ORIGINAL_FRAMING}
                        caption={cutCueCaptionText(cue, cutDocument?.bilingualSubtitles ?? false)}
                        storageKey={storageKey}
                        ratio={cutDocument?.ratio ?? "16:9"}
                        resolution={cutDocument?.resolution}
                        position={position}
                        seekSerial={seekSerial}
                        playing={playing}
                        music={cut?.music ?? null}
                        layers={cut?.audioLayers}
                        timelineDuration={duration}
                        clips={clips}
                        index={activeIndex}
                        overlays={overlays}
                        captionStyle={captionStyle}
                        grade={activeRow?.clip.grade ?? cutDocument?.grade}
                        transition={incoming?.transition && activeRow ? { clip: incoming.clip, startMs: incoming.start, endMs: activeRow.end, kind: incoming.transition.kind } : undefined}
                        texts={activeTexts}
                        onTime={(value) => setHead(Math.max(0, Math.min(duration, value)))}
                        onEnd={onEnd}
                        onError={(message) => setError(message)}
                    />
                    {error ? (
                        <div className="cut-node-preview-error" role="alert">
                            {error}
                        </div>
                    ) : null}
                </div>
            ) : null}

            <div ref={dockRef} className="cut-node-dock" data-canvas-no-zoom onDoubleClick={stopCanvasGesture}>
                <div className="cut-node-toolbar">
                    <div className="cut-node-tool-group">
                        <button type="button" className="cut-node-tool" title="添加素材" aria-label="添加素材" onClick={add} disabled={!addCutMaterial}>
                            <Plus aria-hidden />
                        </button>
                        <button type="button" className="cut-node-tool" title="在播放头拆分当前片段" aria-label="在播放头拆分当前片段" onClick={splitAtPlayhead} disabled={!canSplitNow || !updateMetadata}>
                            <Scissors aria-hidden />
                        </button>
                        <button type="button" className="cut-node-tool" aria-label="删除当前片段" title="删除选中内容（未选中则删除播放头所在片段）" onClick={removeTimelineTarget} disabled={!(selection || activeRow) || !updateMetadata}>
                            <Trash2 aria-hidden />
                        </button>
                        <button type="button" className="cut-node-tool" title="撤销" aria-label="撤销" onClick={undoCutEdit} disabled={!history.past.length || !updateMetadata}>
                            <Undo2 aria-hidden />
                        </button>
                        <button type="button" className="cut-node-tool" title="重做" aria-label="重做" onClick={redoCutEdit} disabled={!history.future.length || !updateMetadata}>
                            <Redo2 aria-hidden />
                        </button>
                        <button type="button" className="cut-node-tool cut-node-ai" title="识别语音并生成字幕" aria-label="智能识别字幕" onClick={() => void recognizeSubtitles()} disabled={!cut || !duration || !updateMetadata || captionBusy}>
                            <Sparkles aria-hidden />
                            {captionBusy ? "识别中…" : "智能识别字幕"}
                        </button>
                        <button type="button" className="cut-node-tool cut-node-snap" aria-label="吸附" aria-pressed={snap} title="吸附到片段边界或播放头；按住 Alt 可临时关闭" onClick={() => setSnap((value) => !value)}>
                            <Magnet aria-hidden />
                            吸附
                        </button>
                    </div>
                    <div className="cut-node-playback">
                        <button type="button" className="cut-node-play" aria-label={playing ? "暂停剪辑预览" : "播放剪辑预览"} disabled={!duration} onClick={togglePlayback}>
                            {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
                        </button>
                        <span className="cut-node-time">
                            {formatCutClock(position)} / {formatCutClock(duration)}
                        </span>
                    </div>
                    <div className="cut-node-tool-group cut-node-tool-group-end">
                        <label className="cut-node-zoom" title="缩放时间线">
                            <span className="sr-only">缩放时间线</span>
                            <input
                                type="range"
                                aria-label="缩放时间线"
                                aria-valuetext={formatCutTimelineZoom(zoom)}
                                aria-keyshortcuts="Control+Equal Meta+Equal Control+Minus Meta+Minus Control+0 Meta+0"
                                title="缩放时间线（Ctrl / ⌘ + 滚轮，Ctrl / ⌘ + / -，Ctrl / ⌘ + 0 重置）"
                                min={CUT_TIMELINE_ZOOM_MIN}
                                max={CUT_TIMELINE_ZOOM_MAX}
                                step={0.05}
                                value={zoom}
                                onChange={(event) => changeZoom(Number(event.target.value))}
                            />
                        </label>
                        <button type="button" className="cut-node-tool" aria-label={muted ? "取消静音预览" : "静音预览"} title={muted ? "取消静音预览" : "静音预览"} onClick={() => setMuted((value) => !value)}>
                            {muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
                        </button>
                        <button
                            type="button"
                            className="cut-node-tool"
                            aria-label={downloadBusy ? "正在导出成片" : "下载成片"}
                            title={duration ? "导出当前时间线并下载成片" : "时间线为空"}
                            disabled={!duration || downloadBusy}
                            onClick={() => void downloadCut()}
                        >
                            {downloadBusy ? <LoaderCircle className="animate-spin" aria-hidden /> : <Download aria-hidden />}
                        </button>
                        <button type="button" className="cut-node-open" aria-label="全屏编辑" title="打开全屏剪辑台" onClick={open} disabled={!openCutDesk}>
                            <Maximize2 aria-hidden />
                            全屏编辑
                        </button>
                    </div>
                </div>

                <div className="cut-node-timeline-body">
                    {duration > 0 ? (
                        <div className="cut-node-track-rail" aria-hidden>
                            {videoLanes.map(({ track }) => (
                                <span key={`rail-video-${track}`} className="cut-node-rail-cell cut-node-lane-video">
                                    <SquarePlay />
                                </span>
                            ))}
                            {layout.length > 0 ? (
                                <span className="cut-node-rail-cell cut-node-lane-source-audio">
                                    <AudioLines />
                                </span>
                            ) : null}
                            {captionLanes.map(({ track }) => (
                                <span key={`rail-caption-${track}`} className="cut-node-rail-cell cut-node-lane-caption">
                                    <Captions />
                                </span>
                            ))}
                            {textLanes.map(({ track }) => (
                                <span key={`rail-text-${track}`} className="cut-node-rail-cell cut-node-lane-text">
                                    <Type />
                                </span>
                            ))}
                            {overlayLanes.map(({ track }) => (
                                <span key={`rail-overlay-${track}`} className="cut-node-rail-cell cut-node-lane-overlay">
                                    <PictureInPicture2 />
                                </span>
                            ))}
                            {audioLanes.map(({ track }) => (
                                <span key={`rail-audio-${track}`} className="cut-node-rail-cell cut-node-lane-audio">
                                    <AudioLines />
                                </span>
                            ))}
                        </div>
                    ) : null}
                    <div ref={timelineScrollRef} className="cut-node-timeline-scroll" data-cut-timeline-zoom>
                        {duration === 0 ? (
                            <div className="cut-node-timeline-empty">
                                <button type="button" className="cut-node-add-empty" onClick={add} disabled={!addCutMaterial}>
                                    <Plus aria-hidden />
                                    添加素材
                                </button>
                            </div>
                        ) : (
                            <div ref={timelineRef} className="cut-node-timeline" style={{ width: `${zoom * 100}%` }} onPointerDown={beginTimelineScrub} onMouseDown={stopCanvasGesture}>
                                <div className="cut-node-ticks" aria-hidden>
                                    {ticks.map((time, index) => (
                                        <span
                                            key={time}
                                            style={{
                                                left: index === ticks.length - 1 ? "auto" : `${duration ? (time / duration) * 100 : 0}%`,
                                                right: index === ticks.length - 1 ? 0 : undefined,
                                                transform: index === 0 || index === ticks.length - 1 ? "none" : "translateX(-50%)",
                                            }}
                                        >
                                            {formatCutClock(time)}
                                        </span>
                                    ))}
                                </div>
                                <div className="cut-node-lanes">
                                    {videoLanes.map(({ track, items }) => (
                                        <div key={`video-lane-${track}`} className="cut-node-lane cut-node-lane-video" data-cut-track-kind="video">
                                            {items.map((row) => {
                                                const { clip, start, end } = row;
                                                return (
                                                    <CutNodeDraggableBlock
                                                        key={clip.id}
                                                        startMs={start}
                                                        lengthMs={end - start}
                                                        duration={duration}
                                                        maxStart={duration}
                                                        anchors={snapAnchors}
                                                        selected={selection?.kind === "clip" && selection.id === clip.id}
                                                        className="cut-node-timeline-clip"
                                                        label={`选择片段 ${clip.asset.name}`}
                                                        title={`${clip.asset.name} · ${formatCutClock(end - start)} · 拖动左右调整时间`}
                                                        onSelect={() => selectTimelineBlock({ kind: "clip", id: clip.id })}
                                                        onMove={(next) => moveClip(row, next)}
                                                        onActivate={(offsetMs) => seekTo(start + offsetMs)}
                                                    >
                                                        <CutFilmstrip clip={clip} storageKey={storageKey} />
                                                    </CutNodeDraggableBlock>
                                                );
                                            })}
                                        </div>
                                    ))}
                                    {layout.length > 0 ? (
                                        <div className="cut-node-lane cut-node-lane-source-audio" data-cut-track-kind="source-audio">
                                            {layout.map(({ clip, start, end }) => (
                                                <div
                                                    key={clip.id}
                                                    className="cut-node-wave-cell"
                                                    data-muted={clip.volume === 0}
                                                    style={{ left: `${duration ? (start / duration) * 100 : 0}%`, width: `${duration ? ((end - start) / duration) * 100 : 0}%` }}
                                                    title={`原声 · ${clip.asset.name} · ${formatCutClock(end - start)}`}
                                                >
                                                    <CutWaveform asset={clip.asset} storageKey={storageKey} from={clip.inMs} to={clip.outMs} />
                                                </div>
                                            ))}
                                        </div>
                                    ) : null}
                                    {captionLanes.map(({ track, items }) => (
                                        <div key={`caption-lane-${track}`} className="cut-node-lane cut-node-lane-caption" data-cut-track-kind="caption">
                                            {items.map((item, index) => {
                                                const text = cutCueCaptionText(item, cutDocument?.bilingualSubtitles ?? false);
                                                const length = item.endMs - item.startMs;
                                                const minStart = index > 0 ? items[index - 1]!.endMs : 0;
                                                const nextStart = index + 1 < items.length ? items[index + 1]!.startMs : duration;
                                                const maxStart = Math.max(minStart, Math.min(duration, nextStart) - length);
                                                return (
                                                    <CutNodeDraggableBlock
                                                        key={item.id}
                                                        startMs={item.startMs}
                                                        lengthMs={length}
                                                        duration={duration}
                                                        minStart={minStart}
                                                        maxStart={maxStart}
                                                        anchors={snapAnchors}
                                                        selected={selection?.kind === "caption" && selection.id === item.id}
                                                        className="cut-node-caption-cell"
                                                        label={`选择字幕 ${text}`}
                                                        title={`字幕 · ${text} · 拖动左右调整时间`}
                                                        onSelect={() => selectTimelineBlock({ kind: "caption", id: item.id })}
                                                        onMove={(next) => moveCue(item, next)}
                                                        onActivate={() => seekTo(item.startMs)}
                                                    >
                                                        {text}
                                                    </CutNodeDraggableBlock>
                                                );
                                            })}
                                        </div>
                                    ))}
                                    {textLanes.map(({ track, items }) => (
                                        <div key={`text-lane-${track}`} className="cut-node-lane cut-node-lane-text" data-cut-track-kind="text">
                                            {items.map((layer) => {
                                                const length = layer.endMs - layer.startMs;
                                                return (
                                                    <CutNodeDraggableBlock
                                                        key={layer.id}
                                                        startMs={layer.startMs}
                                                        lengthMs={length}
                                                        duration={duration}
                                                        maxStart={Math.max(0, duration - length)}
                                                        anchors={snapAnchors}
                                                        selected={selection?.kind === "text" && selection.id === layer.id}
                                                        className="cut-node-text-cell"
                                                        label={`选择文本 ${layer.text}`}
                                                        title={`文本 · ${layer.text} · 拖动左右调整时间`}
                                                        onSelect={() => selectTimelineBlock({ kind: "text", id: layer.id })}
                                                        onMove={(next) => moveTextLayer(layer, next)}
                                                        onActivate={() => seekTo(layer.startMs)}
                                                    >
                                                        {layer.text}
                                                    </CutNodeDraggableBlock>
                                                );
                                            })}
                                        </div>
                                    ))}
                                    {overlayLanes.map(({ track, items }) => (
                                        <div key={`overlay-lane-${track}`} className="cut-node-lane cut-node-lane-overlay" data-cut-track-kind="overlay">
                                            {items.map((item) => {
                                                const originalIndex = overlays.indexOf(item);
                                                const selectionId = item.id ?? `overlay-${originalIndex}`;
                                                const length = Math.min(item.durationMs, duration);
                                                return (
                                                    <CutNodeDraggableBlock
                                                        key={selectionId}
                                                        startMs={item.startMs}
                                                        lengthMs={length}
                                                        duration={duration}
                                                        maxStart={Math.max(0, duration - length)}
                                                        anchors={snapAnchors}
                                                        selected={selection?.kind === "overlay" && selection.id === selectionId}
                                                        className="cut-node-overlay-cell"
                                                        label={`选择画中画 ${item.asset.name}`}
                                                        title={`画中画 · ${item.asset.name} · 拖动左右调整时间`}
                                                        onSelect={() => selectTimelineBlock({ kind: "overlay", id: selectionId })}
                                                        onMove={(next) => moveOverlay(originalIndex, next)}
                                                        onActivate={() => seekTo(item.startMs)}
                                                    >
                                                        {item.asset.name}
                                                    </CutNodeDraggableBlock>
                                                );
                                            })}
                                        </div>
                                    ))}
                                    {audioLanes.map(({ track, items }) => (
                                        <div key={`audio-lane-${track}`} className="cut-node-lane cut-node-lane-audio" data-cut-track-kind="audio">
                                            {items.map((item) => {
                                                const kind = item.key === "music" ? "music" : "audio";
                                                return (
                                                    <CutNodeDraggableBlock
                                                        key={item.key}
                                                        startMs={item.startMs}
                                                        lengthMs={item.lengthMs}
                                                        duration={duration}
                                                        maxStart={Math.max(0, duration - item.lengthMs)}
                                                        anchors={snapAnchors}
                                                        selected={selection?.kind === kind && selection.id === item.key}
                                                        className="cut-node-wave-cell cut-node-audio-cell"
                                                        label={`选择音频 ${item.name}`}
                                                        title={`音频 · ${item.name} · ${formatCutClock(item.lengthMs)} · 拖动左右调整时间`}
                                                        onSelect={() => selectTimelineBlock({ kind, id: item.key })}
                                                        onMove={(next) => moveAudioEntry(item, next)}
                                                        onActivate={() => seekTo(item.startMs)}
                                                    >
                                                        <CutWaveform asset={item.asset} storageKey={storageKey} from={item.fromMs} to={item.toMs} />
                                                        <span>{item.name}</span>
                                                    </CutNodeDraggableBlock>
                                                );
                                            })}
                                        </div>
                                    ))}
                                </div>
                                {duration > 0 ? <span className="cut-node-playhead" style={{ left: `${(position / duration) * 100}%` }} /> : null}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
