import { useState, type PointerEvent } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { CUT_FPS, MIN_CUT_MS, cutClipTrack, cutTimecode, type cutLayout, type CutClip, type CutEdit } from "@/lib/cut/cut-document";
import { formatClock } from "@/lib/canvas-clip/shared";
import { CutFilmstrip } from "./filmstrip";
import { resolveCutDropTrack, snapCutTime, useCutTrackDrag, type CutDragPoint } from "./track-drag";

type Layout = ReturnType<typeof cutLayout>;
type CutLaneProps = { duration: number; disabled: boolean; anchors: number[]; onChange: (edit: CutEdit) => void; onSeek: (time: number, id: string) => void };

function CutTrimHandle({ clip, edge, start, end, duration, disabled, anchors, onChange, onSeek }: CutLaneProps & { clip: CutClip; edge: "inMs" | "outMs"; start: number; end: number }) {
    const gesture = useCutTrackDrag(disabled);
    const [ghost, setGhost] = useState<{ value: number; pixels: number } | null>(null);
    const left = edge === "inMs";
    const min = left ? 0 : clip.inMs + MIN_CUT_MS;
    const max = left ? clip.outMs - MIN_CUT_MS : clip.asset.durationMs;
    const speed = clip.speed ?? 1;
    function commit(value: number) {
        if (value !== clip[edge]) onChange({ type: "trim", id: clip.id, inMs: clip.inMs, outMs: clip.outMs, [edge]: value });
    }
    function trim({ delta, width, alt }: CutDragPoint) {
        const time = left ? start : end;
        const msPerPixel = duration / width;
        const limit = snapCutTime(time + delta * msPerPixel, time + (min - clip[edge]) / speed, time + (max - clip[edge]) / speed, alt ? [] : anchors, 8 * msPerPixel);
        const value = Math.max(min, Math.min(max, Math.round(clip[edge] + (limit - time) * speed)));
        return { value, pixels: (value - clip[edge]) / (speed * msPerPixel) };
    }
    return (
        <span
            className={`cut-trim-handle ${left ? "is-left" : "is-right"}`}
            data-trimming={ghost !== null || undefined}
            style={ghost ? { transform: `translateX(${ghost.pixels}px)` } : undefined}
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-disabled={disabled}
            aria-label={`${left ? "裁切入点" : "裁切出点"} ${clip.asset.name}`}
            aria-valuemin={min / 1000}
            aria-valuemax={max / 1000}
            aria-valuenow={(ghost?.value ?? clip[edge]) / 1000}
            title={left ? "拖动裁切开头" : "拖动裁切结尾"}
            onPointerDown={(event) => {
                if (disabled || !event.isPrimary || event.button !== 0) return;
                event.preventDefault();
                event.currentTarget.focus({ preventScroll: true });
                onSeek(start, clip.id);
                gesture.begin(event, event.currentTarget.closest<HTMLElement>(".cut-picture-lane")!, {
                    preview: (point) => setGhost(trim(point)),
                    commit: (point) => commit(trim(point).value),
                    clear: () => setGhost(null),
                });
            }}
            onKeyDown={(event) => {
                if (disabled || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                event.preventDefault();
                event.stopPropagation();
                onSeek(start, clip.id);
                const step = ((speed * 1000) / CUT_FPS) * (event.shiftKey ? 10 : 1);
                commit(event.key === "Home" ? min : event.key === "End" ? max : Math.round(Math.max(min, Math.min(max, clip[edge] + (event.key === "ArrowRight" ? step : -step)))));
            }}
        >
            {ghost && <output>{(ghost.value / 1000).toFixed(2)} s</output>}
        </span>
    );
}

export function CutPictureLane({ layout, activeId, storageKey, track, ...props }: CutLaneProps & { layout: Layout; activeId?: string; storageKey: string; track: number }) {
    const { duration, disabled, onSeek, onChange, anchors } = props;
    const gesture = useCutTrackDrag(disabled);
    const [dragStart, setDragStart] = useState<{ index: number; start: number } | null>(null);

    function begin(event: PointerEvent<HTMLButtonElement>, index: number) {
        const { clip, start, end } = layout[index];
        const clipLength = end - start;
        const button = event.currentTarget;
        const cell = event.currentTarget.parentElement!;
        const lane = cell.parentElement!;
        const bounds = cell.getBoundingClientRect();
        const laneBounds = lane.getBoundingClientRect();
        const originY = event.clientY;
        const grabOffset = Math.max(0, Math.min(clipLength - 1, Math.round(((event.clientX - bounds.left) / bounds.width) * clipLength)));
        const minStart = 0;
        const maxStart = Math.max(minStart, duration);
        const snapTolerance = (8 * duration) / Math.max(1, laneBounds.width);
        function targetStart(point: CutDragPoint) {
            const raw = start + Math.round((point.delta / Math.max(1, laneBounds.width)) * duration);
            return snapCutTime(raw, minStart, maxStart, point.alt ? [] : anchors, snapTolerance, clipLength);
        }
        function targetTrack(point: CutDragPoint) {
            return resolveCutDropTrack(lane, originY, point.clientY) ?? cutClipTrack(clip);
        }
        gesture.begin(event, lane, {
            preview(point) {
                const target = targetStart(point);
                setDragStart({ index, start: target });
                cell.style.setProperty("--cut-drag-x", `${((target - start) / duration) * laneBounds.width}px`);
                cell.style.setProperty("--cut-drag-y", `${point.clientY - originY}px`);
            },
            commit(point) {
                const target = targetStart(point);
                const nextTrack = targetTrack(point);
                const trackChanged = nextTrack !== cutClipTrack(clip);
                button.focus({ preventScroll: true });
                if (target !== start || trackChanged) onChange({ type: "position", id: clip.id, startMs: target, track: nextTrack });
                onSeek(Math.max(0, Math.min(duration, target + grabOffset)), clip.id);
            },
            clear() {
                setDragStart(null);
                cell.style.removeProperty("--cut-drag-x");
                cell.style.removeProperty("--cut-drag-y");
            },
        });
    }

    return (
        <div className="cut-lane cut-picture-lane" data-sliding={dragStart !== null || undefined} data-cut-track-kind="video" data-cut-track-index={track} onDragStart={(event) => event.preventDefault()}>
            {layout.map(({ clip, start, end }, index) => {
                const sourceRange = `${cutTimecode(clip.inMs)} – ${cutTimecode(clip.outMs)}`;
                return (
                    <div
                        key={clip.id}
                        className="cut-clip-cell"
                        data-selected={activeId === clip.id}
                        data-drag-source={dragStart?.index === index || undefined}
                        style={{ left: `${(start / duration) * 100}%`, width: `${((end - start) / duration) * 100}%` }}
                    >
                        <button
                            type="button"
                            disabled={disabled}
                            aria-label={`选择片段 ${index + 1} ${clip.asset.name}`}
                            aria-description={`源区间 ${sourceRange}`}
                            aria-pressed={activeId === clip.id}
                            title={`第 ${index + 1} 段 · ${clip.asset.name}\n源 ${sourceRange}\n拖动可移到任意时间（留出空白），Alt 关闭吸附`}
                            className="cut-block"
                            onPointerDown={(event) => begin(event, index)}
                            onClick={(event) => {
                                if (!gesture.allowClick(event.detail)) return;
                                event.currentTarget.focus({ preventScroll: true });
                                const bounds = event.currentTarget.getBoundingClientRect();
                                const offset = event.detail ? Math.round(((event.clientX - bounds.left) / bounds.width) * (end - start)) : 0;
                                onSeek(start + Math.min(end - start - 1, Math.max(0, offset)), clip.id);
                            }}
                        >
                            <CutFilmstrip clip={clip} storageKey={storageKey} />
                            <span className="cut-clip-stamp" aria-hidden>
                                {String(index + 1).padStart(2, "0")}
                                <span> · {cutTimecode(clip.inMs)}</span>
                            </span>
                            <span className="cut-block-copy">
                                <strong>{clip.asset.name}</strong>
                                <small>
                                    {clip.volume > 0 ? <Volume2 /> : <VolumeX />}
                                    {formatClock(end - start)}
                                    {clip.speed && clip.speed !== 1 ? ` · ${clip.speed}×` : ""}
                                </small>
                            </span>
                        </button>
                        {(["inMs", "outMs"] as const).map((edge) => (
                            <CutTrimHandle key={edge} clip={clip} edge={edge} start={start} end={end} {...props} />
                        ))}
                    </div>
                );
            })}
            {dragStart !== null && (
                <div className="cut-insertion" style={{ left: `${(dragStart.start / duration) * 100}%` }}>
                    <output>{formatClock(dragStart.start)}</output>
                </div>
            )}
        </div>
    );
}
