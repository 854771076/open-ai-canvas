import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button, Dropdown } from "antd";
import { ChevronDown, Unlink } from "lucide-react";
import { cutLayerTrack, type CutClip } from "@/lib/cut/cut-document";
import { AudioLines, Captions, Copy, Diamond, Film, Magnet, Music2, PictureInPicture2, Redo2, Trash2, Type, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { CUT_FPS, clipOffsetAt, cutAudioRange, cutClipTrack, cutInsertionTime, cutTimecode, cutTrackValue, type cutLayout, type CutAudioLayer, type CutCue, type CutEdit, type CutMusic, type CutOverlay } from "@/lib/cut/cut-document";
import { formatClock } from "@/lib/canvas-clip/shared";
import type { CutTextLayer } from "@/lib/cut/cut-text";
import { editedCueTrack } from "@/lib/cut/cut-captions";
import { CUT_TIMELINE_ZOOM_MAX, CUT_TIMELINE_ZOOM_MIN, clampCutTimelineZoom, formatCutTimelineZoom, stepCutTimelineZoom, wheelCutTimelineZoom } from "@/lib/cut/cut-timeline-zoom";
import { CutPictureLane } from "./picture-lane";
import { CutSplitTools } from "./split-tools";
import { CutTitleCardTool } from "./title-card-tool";
import { CutTimedBlock, CutWaveform } from "./track-block";

type Layout = ReturnType<typeof cutLayout>;
type TrackedEntry<T> = { item: T; index: number; track: number };

function buildTrackLanes<T>(entries: TrackedEntry<T>[]) {
    const tracks = [...new Set(entries.map((entry) => entry.track))].sort((left, right) => right - left);
    return tracks.map((track) => ({ track, entries: entries.filter((entry) => entry.track === track) }));
}

export function CutTimeline({
    storageKey,
    layout,
    active,
    position,
    duration,
    music,
    layers,
    overlay,
    overlays,
    cues,
    onOverlay,
    onSelectOverlay,
    onImport,
    onSourceAudio,
    onSelectClip,
    onSelectSound,
    onRemoveTrack,
    onDetach,
    selectedSourceId,
    onSetKey,
    onMoveCue,
    onTitleCard,
    onSeek,
    onKeyframe,
    onChange,
    onMusic,
    onLayer,
    onCaption,
    undo,
    redo,
    canUndo,
    canRedo,
    disabled,
    center,
    extraTools,
    annotations,
    texts,
    onText,
    onMoveText,
    selectedCaptionId,
    selectedTextId,
    selectedOverlayIndex,
    selectedMusic,
    selectedAudioLayerId,
    onDelete,
    deleteDisabled,
    deleteLabel,
}: {
    storageKey: string;
    layout: Layout;
    active?: Layout[number];
    position: number;
    duration: number;
    music: CutMusic | null;
    layers?: CutAudioLayer[];
    overlay?: CutOverlay | null;
    overlays?: CutOverlay[];
    cues: CutCue[];
    onImport: (file: File, kind: "audio" | "overlay", time: number, track: number) => void;
    onSourceAudio: (time: number, id: string) => void;
    onSelectClip?: (time: number, id: string) => void;
    onSelectSound?: (id?: string) => void;
    onRemoveTrack?: (name: string, edits: CutEdit[]) => void;
    onDetach?: (clip: CutClip, start: number) => void;
    selectedSourceId?: string;
    onSetKey: () => void;
    onMoveCue: (cue: CutCue, startMs: number) => void;
    onTitleCard: (atMs: number, text: string, durationMs: number) => void;
    onOverlay: () => void;
    onSelectOverlay?: (index: number) => void;
    onSeek: (ms: number) => void;
    onKeyframe: (ms: number) => void;
    onChange: (edit: CutEdit) => void;
    onMusic: () => void;
    onLayer: (layer: CutAudioLayer) => void;
    onCaption: (start: number, id?: string) => void;
    undo: () => void;
    redo: () => void;
    canUndo: boolean;
    canRedo: boolean;
    disabled: boolean;
    center?: ReactNode;
    extraTools?: ReactNode;
    annotations?: Array<{ id: string; timeMs: number; text: string }>;
    texts?: CutTextLayer[];
    onText?: (id: string) => void;
    onMoveText?: (layer: CutTextLayer, startMs: number, endMs?: number, track?: number) => void;
    selectedCaptionId?: string;
    selectedTextId?: string;
    selectedOverlayIndex?: number;
    selectedMusic?: boolean;
    selectedAudioLayerId?: string;
    onDelete?: () => void;
    deleteDisabled?: boolean;
    deleteLabel?: string;
}) {
    const [zoom, setZoom] = useState(1);
    const trackScrollRef = useRef<HTMLDivElement>(null);
    const zoomAnchorRef = useRef<{ ratio: number; offset: number } | null>(null);
    const [snap, setSnap] = useState(true);
    const [fileOver, setFileOver] = useState("");
    const anchors = snap ? [0, ...layout.map((row) => row.end), position] : [];
    const insertionTime = active ? cutInsertionTime(active, position) : position;
    const activeOverlays = overlays ?? (overlay ? [overlay] : []);

    const changeZoom = useCallback(
        (next: number, clientX?: number) => {
            const normalized = clampCutTimelineZoom(next);
            if (normalized === zoom) return;
            const scroll = trackScrollRef.current;
            if (scroll) {
                const rect = scroll.getBoundingClientRect();
                const pointX = Math.min(rect.right, Math.max(rect.left, clientX ?? rect.left + rect.width / 2));
                zoomAnchorRef.current = {
                    ratio: (scroll.scrollLeft + pointX - rect.left) / Math.max(1, scroll.scrollWidth),
                    offset: pointX - rect.left,
                };
            }
            setZoom(normalized);
        },
        [zoom],
    );

    useLayoutEffect(() => {
        const anchor = zoomAnchorRef.current;
        const scroll = trackScrollRef.current;
        if (!anchor || !scroll) return;
        zoomAnchorRef.current = null;
        scroll.scrollLeft = Math.max(0, anchor.ratio * scroll.scrollWidth - anchor.offset);
    }, [zoom]);

    useEffect(() => {
        const scroll = trackScrollRef.current;
        if (!scroll) return;
        function onWheel(event: WheelEvent) {
            if (disabled || !(event.ctrlKey || event.metaKey)) return;
            event.preventDefault();
            event.stopPropagation();
            changeZoom(wheelCutTimelineZoom(zoom, event.deltaY), event.clientX);
        }
        scroll.addEventListener("wheel", onWheel, { passive: false });
        return () => scroll.removeEventListener("wheel", onWheel);
    }, [changeZoom, disabled, zoom]);

    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            if (disabled || event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey)) return;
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
    }, [changeZoom, disabled, zoom]);

    function fileDrop(kind: "overlay" | "audio", track: number) {
        return {
            onDragOver(event: React.DragEvent<HTMLDivElement>) {
                if (!disabled && event.dataTransfer.types.includes("Files")) {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "copy";
                    setFileOver(kind);
                }
            },
            onDragLeave() {
                setFileOver("");
            },
            onDrop(event: React.DragEvent<HTMLDivElement>) {
                if (!event.dataTransfer.types.includes("Files")) return;
                event.preventDefault();
                setFileOver("");
                const file = event.dataTransfer.files[0];
                if (!disabled && file) {
                    const bounds = event.currentTarget.getBoundingClientRect();
                    onImport(file, kind, Math.max(0, Math.min(duration - 1, Math.round(((event.clientX - bounds.left) / bounds.width) * duration))), track);
                }
            },
        };
    }
    const tickIntervals = Math.max(1, Math.round(zoom * 4));
    const ticks = Array.from({ length: tickIntervals + 1 }, (_, step) => (step * duration) / tickIntervals);
    const keyframes = layout.flatMap(({ clip, start, end }) =>
        (clip.framingKeys ?? [])
            .filter(({ sourceMs }) => sourceMs >= clip.inMs && (sourceMs < clip.outMs || (end === duration && sourceMs === clip.outMs)))
            .map(({ sourceMs }) => ({ id: `${clip.id}-${sourceMs}`, name: clip.asset.name, time: start + clipOffsetAt(clip, sourceMs) })),
    );
    const videoGroups = new Map<number, Layout>();
    for (const row of layout) {
        const track = cutClipTrack(row.clip);
        videoGroups.set(track, [...(videoGroups.get(track) ?? []), row]);
    }
    const videoLanes = [...videoGroups.entries()].sort((left, right) => right[0] - left[0]).map(([track, rows]) => ({ track, rows }));
    const overlayEntries = activeOverlays.map((item, index) => ({ item, index, track: cutTrackValue(item.track) })).filter(({ item }) => item.startMs < duration);
    const overlayLanes = buildTrackLanes(overlayEntries);
    const captionEntries = cues.map((item, index) => ({ item, index, track: cutTrackValue(item.track) })).filter(({ item }) => item.startMs < duration);
    const captionLanes = buildTrackLanes(captionEntries);
    const textEntries = (texts ?? []).map((item, index) => ({ item, index, track: cutTrackValue(item.track) })).filter(({ item }) => item.startMs < duration);
    const textLanes = buildTrackLanes(textEntries);
    type AudioEntry = { kind: "music"; item: CutMusic } | { kind: "layer"; item: CutAudioLayer; index: number };
    const audioEntries: Array<TrackedEntry<AudioEntry>> = [];
    if (music && music.startMs < duration) audioEntries.push({ item: { kind: "music", item: music }, index: 0, track: cutTrackValue(music.track) });
    for (const [index, layer] of (layers ?? []).entries()) {
        if (layer.startMs < duration) audioEntries.push({ item: { kind: "layer", item: layer, index }, index: index + 1, track: cutLayerTrack(layer, index) });
    }
    const audioLanes = buildTrackLanes(audioEntries);
    useLayoutEffect(() => {
        if (!selectedMusic && !selectedAudioLayerId) return;
        trackScrollRef.current?.querySelector('.cut-music-block[data-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }, [selectedMusic, selectedAudioLayerId, layers, music]);
    function trackMenu(kind: "audio" | "video", laneIndex: number, edits: CutEdit[], move?: (track: number) => void) {
        const lanes = kind === "video" ? videoLanes : audioLanes;
        const code = (i: number) => `${kind === "video" ? "V" : "A"}${lanes.length - i}`;
        const name = code(laneIndex);
        const targets = lanes.flatMap(({ track }, i) => (i === laneIndex ? [] : [{ key: String(track), label: `移至 ${code(i)}`, onClick: () => move?.(track) }]));
        return (
            <Dropdown
                trigger={["click"]}
                disabled={disabled}
                getPopupContainer={(node) => node.closest<HTMLElement>(".canvas-cut-desk") ?? document.body}
                menu={{
                    items: [
                        ...(move ? [...targets, { key: "new", label: "移至上方新轨", onClick: () => move(lanes[0].track + 1) }] : []),
                        { key: "delete", label: `删除整轨 ${name}`, danger: true, icon: <Trash2 size={14} />, onClick: () => onRemoveTrack?.(name, edits) },
                    ],
                }}
            >
                <button className="cut-track-menu" type="button" disabled={disabled} aria-label={`${name} 轨道操作`} title={`${name} 轨道操作`}>
                    {name}
                    <ChevronDown />
                </button>
            </Dropdown>
        );
    }
    function changeSound(edit: CutEdit) {
        if (edit.type === "audioLayer") onSelectSound?.(edit.layer.id);
        if (edit.type === "music") onSelectSound?.();
        onChange(edit);
    }
    const soundSelected = selectedMusic || selectedAudioLayerId !== undefined || selectedSourceId !== undefined;
    return (
        <section className="cut-timeline" aria-label="剪辑时间线">
            <header className="cut-tools">
                {center}
                <h3>时间线</h3>
                <span className="cut-time">
                    {layout.length} 段 · {formatClock(duration)}
                </span>
                {extraTools ? <span className="cut-smart-tools">{extraTools}</span> : null}
                <span className="cut-spacer" />
                <button className="cut-snap" type="button" aria-pressed={snap} title="裁切和副轨拖动时吸附到镜头边界或播放头，按住 Alt 暂停吸附" onClick={() => setSnap((value) => !value)}>
                    <Magnet />
                    吸附
                </button>
                <Button size="small" type="text" icon={<Undo2 />} aria-label="撤销" title="撤销（Ctrl / ⌘ + Z）" aria-keyshortcuts="Control+z Meta+z" disabled={!canUndo || disabled} onClick={undo} />
                <Button size="small" type="text" icon={<Redo2 />} aria-label="重做" title="重做（Ctrl / ⌘ + Shift + Z）" aria-keyshortcuts="Control+Shift+z Meta+Shift+z Control+y" disabled={!canRedo || disabled} onClick={redo} />
                <Button size="small" type="text" icon={<Copy />} aria-label="复制片段" title="复制片段" disabled={!active || disabled} onClick={() => active && onChange({ type: "duplicate", id: active.clip.id, newId: crypto.randomUUID() })} />
                <CutSplitTools active={active} position={position} disabled={disabled} onSeek={onSeek} onChange={onChange} />
                <CutTitleCardTool
                    atMs={insertionTime}
                    disabled={disabled || !active}
                    crossingAudio={[...(layers ?? []), ...(music ? [music] : [])].some((layer) => layer.volume > 0 && layer.startMs < insertionTime && insertionTime < layer.startMs + cutAudioRange(layer).durationMs)}
                    crossingOverlay={activeOverlays.some((item) => item.startMs < insertionTime && insertionTime < item.startMs + item.durationMs)}
                    onSeek={onSeek}
                    onInsert={onTitleCard}
                />
                <Button
                    size="small"
                    type="text"
                    icon={<Trash2 />}
                    aria-label={deleteLabel ?? "移除当前片段"}
                    title={`${deleteLabel ?? "移除当前片段"}（Delete / Backspace）`}
                    aria-keyshortcuts="Delete Backspace"
                    disabled={disabled || (onDelete ? Boolean(deleteDisabled) : !active)}
                    onClick={() => {
                        if (onDelete) onDelete();
                        else if (active) onChange({ type: "remove", id: active.clip.id });
                    }}
                />
                <div className="cut-zoom">
                    <Button
                        size="small"
                        type="text"
                        icon={<ZoomOut />}
                        aria-label="缩小时间线"
                        aria-keyshortcuts="Control+Minus Meta+Minus"
                        title="缩小时间线（Ctrl / ⌘ + -）"
                        disabled={zoom <= CUT_TIMELINE_ZOOM_MIN}
                        onClick={() => changeZoom(stepCutTimelineZoom(zoom, -1))}
                    />
                    <input
                        type="range"
                        aria-label="缩放时间线"
                        min={CUT_TIMELINE_ZOOM_MIN}
                        max={CUT_TIMELINE_ZOOM_MAX}
                        step={0.05}
                        value={zoom}
                        title="缩放时间线（Ctrl / ⌘ + 滚轮，Ctrl / ⌘ + / -，Ctrl / ⌘ + 0 重置）"
                        onChange={(event) => changeZoom(Number(event.target.value))}
                    />
                    <output title="Ctrl / ⌘ + 0 重置为 100%">{formatCutTimelineZoom(zoom)}</output>
                    <Button
                        size="small"
                        type="text"
                        icon={<ZoomIn />}
                        aria-label="放大时间线"
                        aria-keyshortcuts="Control+Equal Meta+Equal"
                        title="放大时间线（Ctrl / ⌘ + +）"
                        disabled={zoom >= CUT_TIMELINE_ZOOM_MAX}
                        onClick={() => changeZoom(stepCutTimelineZoom(zoom, 1))}
                    />
                </div>
            </header>
            <div ref={trackScrollRef} className="cut-track-scroll thin-scrollbar" data-cut-timeline-zoom>
                <div className="cut-tracks" style={{ width: `calc(${zoom * 100}% - ${zoom - 1} * var(--cut-gutter))`, minWidth: `${zoom * (layout.length * 64) + 72}px` }}>
                    <div className="cut-lane-title">时间</div>
                    <div className="cut-ruler">
                        <div className="cut-ticks" aria-hidden>
                            {ticks.map((time) => (
                                <span key={time}>{formatClock(time)}</span>
                            ))}
                        </div>
                        <input data-cut-playhead type="range" aria-label="时间线播放头" min={0} max={duration || 1} step={1} value={position} disabled={!duration || disabled} onChange={(event) => onSeek(Number(event.target.value))} />
                        {annotations?.map((annotation) => (
                            <button
                                key={annotation.id}
                                type="button"
                                className="cut-annotation-marker"
                                style={{ left: `${duration ? Math.min(100, Math.max(0, (annotation.timeMs / duration) * 100)) : 0}%` }}
                                title={`${cutTimecode(annotation.timeMs)} ${annotation.text}`}
                                aria-label={`定位标注 ${annotation.text}`}
                                onClick={() => onSeek(annotation.timeMs)}
                            />
                        ))}
                    </div>
                    {captionLanes.map(({ track, entries }, laneIndex) => (
                        <Fragment key={track}>
                            <div className="cut-lane-title" data-cut-track-kind="caption" data-cut-track-index={track}>
                                <Captions />
                                字幕 {captionLanes.length - laneIndex}
                            </div>
                            <div className="cut-aux-lane" data-cut-track-kind="caption" data-cut-track-index={track}>
                                {entries.map(({ item: cue, index }) => (
                                    <CutTimedBlock
                                        key={cue.id}
                                        start={cue.startMs}
                                        length={cue.endMs - cue.startMs}
                                        duration={duration}
                                        minStart={cues[index - 1]?.endMs ?? 0}
                                        maxStart={Math.min(cues[index + 1]?.startMs ?? duration, duration) - (cue.endMs - cue.startMs)}
                                        anchors={anchors}
                                        disabled={disabled}
                                        className="cut-caption-block"
                                        selected={selectedCaptionId === cue.id}
                                        track={track}
                                        trackKind="caption"
                                        label={`编辑字幕 ${cue.text}`}
                                        onOpen={() => onCaption(cue.startMs, cue.id)}
                                        onMove={(time) => onMoveCue(cue, time)}
                                        resizeMinStart={cues[index - 1]?.endMs ?? 0}
                                        resizeMaxEnd={Math.min(cues[index + 1]?.startMs ?? duration, duration)}
                                        onResize={(startMs, endMs) => {
                                            try {
                                                onChange({ type: "captions", cues: editedCueTrack(cues, [{ ...cue, startMs, endMs }], duration) });
                                            } catch {
                                                // 字幕时间仍不允许重叠，与相邻字幕冲突的裁切不会生效。
                                            }
                                        }}
                                        onDrop={(startMs, nextTrack) => {
                                            try {
                                                onChange({ type: "captions", cues: editedCueTrack(cues, [{ ...cue, startMs, track: nextTrack }], duration) });
                                            } catch {
                                                // 字幕时间仍不允许重叠，占用中的目标轨道不会生效。
                                            }
                                        }}
                                    >
                                        {cue.text}
                                    </CutTimedBlock>
                                ))}
                            </div>
                        </Fragment>
                    ))}
                    {videoLanes.map(({ track, rows }, laneIndex) => (
                        <Fragment key={track}>
                            <div className="cut-lane-title" data-cut-track-kind="video" data-cut-track-index={track} title={`视频轨 ${videoLanes.length - laneIndex}`}>
                                {onRemoveTrack ? (
                                    trackMenu(
                                        "video",
                                        laneIndex,
                                        rows.map(({ clip }) => ({ type: "remove", id: clip.id })),
                                        active && !soundSelected && rows.includes(active) ? (next) => onChange({ type: "position", id: active.clip.id, startMs: active.start, track: next }) : undefined,
                                    )
                                ) : (
                                    <>
                                        <Film />
                                        视频 {videoLanes.length - laneIndex}
                                    </>
                                )}
                            </div>
                            <CutPictureLane
                                layout={rows}
                                track={track}
                                activeId={soundSelected ? undefined : active?.clip.id}
                                storageKey={storageKey}
                                duration={duration}
                                disabled={disabled}
                                anchors={anchors}
                                onSeek={onSelectClip ?? onSeek}
                                onChange={onChange}
                            />
                        </Fragment>
                    ))}
                    {videoLanes.map(
                        ({ track, rows }, i) =>
                            rows.some(({ clip }) => clip.asset.kind !== "image") && (
                                <Fragment key={`source-${track}`}>
                                    <div className="cut-lane-title" title={`V${videoLanes.length - i} 原声`}>
                                        <AudioLines />
                                        {videoLanes.length > 1 && <span className="cut-source-number">V{videoLanes.length - i}</span>}
                                        原声
                                    </div>
                                    <div className="cut-lane cut-source-audio">
                                        {rows.map(
                                            ({ clip, start, end }) =>
                                                clip.asset.kind !== "image" && (
                                                    <Fragment key={clip.id}>
                                                        <button
                                                            key={clip.id}
                                                            type="button"
                                                            aria-label={`调整原声 ${clip.asset.name}`}
                                                            className="cut-source-wave"
                                                            style={{ left: `${(start / duration) * 100}%`, width: `${((end - start) / duration) * 100}%` }}
                                                            data-muted={clip.volume === 0}
                                                            aria-pressed={selectedSourceId === clip.id}
                                                            disabled={disabled}
                                                            onClick={() => {
                                                                onSourceAudio(start, clip.id);
                                                            }}
                                                        >
                                                            <CutWaveform asset={clip.asset} storageKey={storageKey} from={clip.inMs} to={clip.outMs} />
                                                        </button>
                                                        {onDetach && clip.volume > 0 && (
                                                            <button
                                                                type="button"
                                                                className="cut-detach"
                                                                style={{ right: `${100 - (100 * end) / duration}%`, maxWidth: `${(100 * (end - start)) / duration}%` }}
                                                                disabled={disabled}
                                                                title="提取原声到独立音轨"
                                                                aria-label={`提取原声 ${clip.asset.name}`}
                                                                onClick={() => onDetach(clip, start)}
                                                            >
                                                                <Unlink size={14} />
                                                            </button>
                                                        )}
                                                    </Fragment>
                                                ),
                                        )}
                                    </div>
                                </Fragment>
                            ),
                    )}
                    {keyframes.length > 0 && (
                        <>
                            <div className="cut-lane-title">
                                <Diamond />
                                运镜
                            </div>
                            <div className="cut-key-lane cut-aux-lane">
                                {keyframes.map(({ id, name, time }) => (
                                    <button
                                        key={id}
                                        type="button"
                                        title={`${name} · ${cutTimecode(time)}`}
                                        aria-label={`定位关键帧 ${cutTimecode(time)}`}
                                        aria-pressed={Math.abs(position - time) <= 500 / CUT_FPS}
                                        style={{ left: `clamp(8px, ${(100 * time) / duration}%, calc(100% - 8px))` }}
                                        onClick={() => onKeyframe(time)}
                                    >
                                        <Diamond />
                                    </button>
                                ))}
                            </div>
                        </>
                    )}
                    {overlayLanes.map(({ track, entries }, laneIndex) => (
                        <Fragment key={track}>
                            <div className="cut-lane-title" data-cut-track-kind="overlay" data-cut-track-index={track}>
                                <PictureInPicture2 />
                                叠加 {overlayLanes.length - laneIndex}
                            </div>
                            <div className="cut-aux-lane" data-cut-track-kind="overlay" data-cut-track-index={track} data-drop={fileOver === "overlay"} {...fileDrop("overlay", track)}>
                                {entries.map(({ item, index }) => (
                                    <CutTimedBlock
                                        key={item.id ?? `${item.asset.id}-${index}`}
                                        className="cut-overlay-block"
                                        selected={selectedOverlayIndex === index}
                                        track={track}
                                        trackKind="overlay"
                                        start={item.startMs}
                                        length={item.durationMs}
                                        duration={duration}
                                        maxStart={duration - 1}
                                        anchors={anchors}
                                        disabled={disabled}
                                        label={`调整画中画 ${item.asset.name}`}
                                        onOpen={() => {
                                            if (onSelectOverlay) onSelectOverlay(index);
                                            else onOverlay();
                                        }}
                                        onMove={(startMs) =>
                                            onChange(overlays ? { type: "overlays", overlays: activeOverlays.map((entry, entryIndex) => (entryIndex === index ? { ...entry, startMs } : entry)) } : { type: "overlay", overlay: { ...item, startMs } })
                                        }
                                        resizeMinStart={Math.max(0, item.startMs - (item.inMs ?? 0))}
                                        resizeMaxEnd={Math.min(duration, item.startMs + item.asset.durationMs - (item.inMs ?? 0))}
                                        onResize={(startMs, endMs) => {
                                            const next = { ...item, startMs, durationMs: endMs - startMs, inMs: (item.inMs ?? 0) + (startMs - item.startMs) };
                                            onChange(overlays ? { type: "overlays", overlays: activeOverlays.map((entry, entryIndex) => (entryIndex === index ? next : entry)) } : { type: "overlay", overlay: next });
                                        }}
                                        onDrop={(startMs, nextTrack) =>
                                            onChange(
                                                overlays
                                                    ? { type: "overlays", overlays: activeOverlays.map((entry, entryIndex) => (entryIndex === index ? { ...entry, startMs, track: nextTrack } : entry)) }
                                                    : { type: "overlay", overlay: { ...item, startMs, track: nextTrack } },
                                            )
                                        }
                                    >
                                        {item.asset.name}
                                    </CutTimedBlock>
                                ))}
                            </div>
                        </Fragment>
                    ))}
                    {textLanes.map(({ track, entries }, laneIndex) => (
                        <Fragment key={track}>
                            <div className="cut-lane-title" data-cut-track-kind="text" data-cut-track-index={track}>
                                <Type />
                                文本 {textLanes.length - laneIndex}
                            </div>
                            <div className="cut-aux-lane" data-cut-track-kind="text" data-cut-track-index={track}>
                                {entries.map(({ item: layer }) => (
                                    <CutTimedBlock
                                        key={layer.id}
                                        start={layer.startMs}
                                        length={layer.endMs - layer.startMs}
                                        duration={duration}
                                        maxStart={Math.max(0, duration - (layer.endMs - layer.startMs))}
                                        anchors={anchors}
                                        disabled={disabled}
                                        className="cut-text-block"
                                        selected={selectedTextId === layer.id}
                                        track={track}
                                        trackKind="text"
                                        label={`文本 ${layer.text}`}
                                        onOpen={() => onText?.(layer.id)}
                                        onMove={(startMs) => onMoveText?.(layer, startMs)}
                                        onResize={(startMs, endMs) => onMoveText?.(layer, startMs, endMs)}
                                        onDrop={(startMs, nextTrack) => onMoveText?.(layer, startMs, undefined, nextTrack)}
                                    >
                                        {layer.text}
                                    </CutTimedBlock>
                                ))}
                            </div>
                        </Fragment>
                    ))}
                    {audioLanes.map(({ track, entries }, laneIndex) => {
                        const chosen = entries.find(({ item }) => (item.kind === "music" ? selectedMusic : item.item.id === selectedAudioLayerId))?.item;
                        return (
                            <Fragment key={track}>
                                <div className="cut-lane-title" data-cut-track-kind="audio" data-cut-track-index={track}>
                                    {onRemoveTrack ? (
                                        trackMenu(
                                            "audio",
                                            laneIndex,
                                            entries.map(({ item }) => (item.kind === "music" ? { type: "music", music: null } : { type: "removeAudioLayer", id: item.item.id })),
                                            chosen ? (next) => changeSound(chosen.kind === "music" ? { type: "music", music: { ...chosen.item, track: next } } : { type: "audioLayer", layer: { ...chosen.item, track: next } }) : undefined,
                                        )
                                    ) : (
                                        <>
                                            <AudioLines />
                                            音频 {audioLanes.length - laneIndex}
                                        </>
                                    )}
                                </div>
                                <div className="cut-aux-lane" data-cut-track-kind="audio" data-cut-track-index={track} data-drop={fileOver === "audio"} {...fileDrop("audio", track)}>
                                    {entries.map(({ item }) => {
                                        const range = cutAudioRange(item.item);
                                        const cutRange = (startMs: number, endMs: number) => ({
                                            inMs: range.inMs + (startMs - item.item.startMs),
                                            outMs: range.inMs + (startMs - item.item.startMs) + (endMs - startMs),
                                            startMs: startMs,
                                        });
                                        const waveform = <CutWaveform asset={item.item.asset} storageKey={storageKey} from={range.inMs} to={Math.min(range.outMs, range.inMs + duration - item.item.startMs)} />;
                                        const resizeBounds = {
                                            resizeMinStart: Math.max(0, item.item.startMs - range.inMs),
                                            resizeMaxEnd: Math.min(duration, item.item.startMs + item.item.asset.durationMs - range.inMs),
                                        };
                                        return item.kind === "music" ? (
                                            <CutTimedBlock
                                                key="music"
                                                className="cut-music-block"
                                                start={item.item.startMs}
                                                length={range.durationMs}
                                                duration={duration}
                                                maxStart={duration - 1}
                                                anchors={anchors}
                                                disabled={disabled}
                                                {...resizeBounds}
                                                label={`调整配乐 ${item.item.asset.name}`}
                                                selected={selectedMusic === true}
                                                track={track}
                                                trackKind="audio"
                                                onOpen={onMusic}
                                                onMove={(startMs) => changeSound({ type: "music", music: { ...item.item, startMs } })}
                                                onResize={(startMs, endMs) => changeSound({ type: "music", music: { ...item.item, ...cutRange(startMs, endMs) } })}
                                                onDrop={(startMs, nextTrack) => changeSound({ type: "music", music: { ...item.item, startMs, track: nextTrack } })}
                                            >
                                                {waveform}
                                                <span>
                                                    <AudioLines aria-hidden />
                                                    {item.item.asset.name}
                                                </span>
                                            </CutTimedBlock>
                                        ) : (
                                            <CutTimedBlock
                                                key={item.item.id}
                                                className="cut-music-block"
                                                start={item.item.startMs}
                                                length={range.durationMs}
                                                duration={duration}
                                                maxStart={duration - 1}
                                                anchors={anchors}
                                                disabled={disabled}
                                                {...resizeBounds}
                                                label={`调整${item.item.role === "voice" ? "配音" : "环境声"} ${item.item.asset.name}`}
                                                selected={selectedAudioLayerId === item.item.id}
                                                track={track}
                                                trackKind="audio"
                                                onOpen={() => onLayer(item.item)}
                                                onMove={(startMs) => changeSound({ type: "audioLayer", layer: { ...item.item, startMs } })}
                                                onResize={(startMs, endMs) => changeSound({ type: "audioLayer", layer: { ...item.item, ...cutRange(startMs, endMs) } })}
                                                onDrop={(startMs, nextTrack) => changeSound({ type: "audioLayer", layer: { ...item.item, startMs, track: nextTrack } })}
                                            >
                                                {waveform}
                                                <span>
                                                    <AudioLines aria-hidden />
                                                    {item.item.asset.name}
                                                </span>
                                            </CutTimedBlock>
                                        );
                                    })}
                                </div>
                            </Fragment>
                        );
                    })}
                    {duration > 0 && (
                        <div aria-hidden className="cut-cursor-track">
                            <i style={{ left: `${(100 * position) / duration}%` }} />
                        </div>
                    )}
                </div>
            </div>
        </section>
    );
}
