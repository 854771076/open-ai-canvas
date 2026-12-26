import { memo, useEffect, useState, type ReactNode } from "react";
import { CUT_FPS, MIN_CUT_MS, cutTimecode, type CutAsset } from "@/lib/cut/cut-document";
import { cutWaveform } from "@/lib/canvas-clip/media";
import { resolveCutDropTrack, snapCutTime, useCutTrackDrag, type CutDragPoint } from "./track-drag";

export const CutWaveform = memo(function CutWaveform({ asset, storageKey, from, to }: { asset: CutAsset; storageKey: string; from: number; to: number }) {
    const [path, setPath] = useState("");
    const [error, setError] = useState("");
    useEffect(() => {
        let active = true;
        void cutWaveform(asset, storageKey)
            .then((peaks) => {
                if (active) setPath(peaks.map((peak, index) => `M${index + 0.5},${10 - peak * 10}v${Math.max(0.2, peak * 20)}`).join(" "));
            })
            .catch((reason) => {
                if (active) setError(reason instanceof Error ? reason.message : String(reason));
            });
        return () => {
            active = false;
        };
    }, [asset, storageKey]);
    if (!path)
        return (
            <small className="cut-wave-status" title={error || undefined}>
                {error ? "无可读波形" : "正在读取波形…"}
            </small>
        );
    return (
        <svg className="cut-wave" aria-label={`${asset.name} 波形`} viewBox={`${(256 * from) / asset.durationMs} 0 ${Math.max(0.01, (256 * (to - from)) / asset.durationMs)} 20`} preserveAspectRatio="none">
            <path d={path} fill="none" stroke="currentColor" strokeWidth="0.8" />
        </svg>
    );
});

export function CutTimedBlock({
    start,
    length,
    duration,
    maxStart,
    minStart = 0,
    anchors,
    className,
    label,
    selected = false,
    track,
    trackKind,
    onDrop,
    disabled,
    onMove,
    onOpen,
    onResize,
    resizeMinStart = 0,
    resizeMaxEnd = duration,
    children,
}: {
    start: number;
    length: number;
    duration: number;
    maxStart: number;
    minStart?: number;
    anchors: number[];
    className: string;
    label: string;
    selected?: boolean;
    track?: number;
    trackKind?: string;
    /** 跨轨道拖动时一次提交目标时间与目标轨道，避免两次基于旧状态的编辑互相覆盖。 */
    onDrop?: (time: number, track: number) => void;
    disabled: boolean;
    onMove: (time: number) => void;
    onOpen: () => void;
    /** 左右手柄裁切：给出裁切后的 [startMs, endMs]。未传则不提供手柄。 */
    onResize?: (startMs: number, endMs: number) => void;
    resizeMinStart?: number;
    resizeMaxEnd?: number;
    children: ReactNode;
}) {
    const gesture = useCutTrackDrag(disabled);
    const trimGesture = useCutTrackDrag(disabled);
    const [preview, setPreview] = useState<number | null>(null);
    const [previewY, setPreviewY] = useState(0);
    const [trim, setTrim] = useState<{ edge: "left" | "right"; startMs: number; endMs: number } | null>(null);
    const end = start + length;
    function moveTime({ delta, width, alt }: CutDragPoint) {
        const msPerPixel = duration / width;
        return snapCutTime(start + delta * msPerPixel, minStart, maxStart, alt ? [] : anchors, 8 * msPerPixel, length);
    }
    function trimAt(edge: "left" | "right", { delta, width, alt }: CutDragPoint) {
        const msPerPixel = duration / width;
        const tolerance = 8 * msPerPixel;
        if (edge === "left")
            return {
                edge,
                startMs: snapCutTime(start + delta * msPerPixel, resizeMinStart, end - MIN_CUT_MS, alt ? [] : anchors, tolerance),
                endMs: end,
            };
        return {
            edge,
            startMs: start,
            endMs: snapCutTime(end + delta * msPerPixel, start + MIN_CUT_MS, resizeMaxEnd, alt ? [] : anchors, tolerance),
        };
    }
    function commitTrim(edge: "left" | "right", point: CutDragPoint) {
        const next = trimAt(edge, point);
        if (next.startMs !== start || next.endMs !== end) onResize?.(next.startMs, next.endMs);
    }
    function resizeByKey(edge: "left" | "right", key: string, shiftKey: boolean) {
        const step = (1000 / CUT_FPS) * (shiftKey ? 10 : 1);
        if (edge === "left") {
            const next = key === "Home" ? resizeMinStart : key === "End" ? end - MIN_CUT_MS : Math.round(Math.max(resizeMinStart, Math.min(end - MIN_CUT_MS, start + (key === "ArrowRight" ? step : -step))));
            if (next !== start) onResize?.(next, end);
            return;
        }
        const next = key === "Home" ? start + MIN_CUT_MS : key === "End" ? resizeMaxEnd : Math.round(Math.max(start + MIN_CUT_MS, Math.min(resizeMaxEnd, end + (key === "ArrowRight" ? step : -step))));
        if (next !== end) onResize?.(start, next);
    }
    function trimHandle(edge: "left" | "right") {
        if (!onResize || disabled) return null;
        const left = edge === "left";
        const value = left ? start : end;
        const min = left ? resizeMinStart : start + MIN_CUT_MS;
        const max = left ? end - MIN_CUT_MS : resizeMaxEnd;
        const labelText = `${left ? "裁切入点" : "裁切出点"} ${label}`;
        return (
            <span
                className={`cut-trim-handle ${left ? "is-left" : "is-right"}`}
                data-trimming={trim?.edge === edge || undefined}
                role="slider"
                tabIndex={0}
                aria-label={labelText}
                aria-valuemin={min / 1000}
                aria-valuemax={max / 1000}
                aria-valuenow={(trim && trim.edge === edge ? (left ? trim.startMs : trim.endMs) : value) / 1000}
                title={left ? `${labelText} · 拖动裁切开头，方向键微调` : `${labelText} · 拖动裁切结尾，方向键微调`}
                onPointerDown={(event) => {
                    if (disabled || !event.isPrimary || event.button !== 0) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const lane = event.currentTarget.closest<HTMLElement>(".cut-aux-lane");
                    if (!lane) return;
                    trimGesture.begin(event, lane, {
                        preview: (point) => setTrim(trimAt(edge, point)),
                        commit: (point) => commitTrim(edge, point),
                        clear: () => setTrim(null),
                    });
                }}
                onKeyDown={(event) => {
                    if (disabled || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    resizeByKey(edge, event.key, event.shiftKey);
                }}
            >
                {trim?.edge === edge && <output>{cutTimecode(left ? trim.startMs : trim.endMs)}</output>}
            </span>
        );
    }
    const blockStart = trim ? trim.startMs : (preview ?? start);
    const blockLength = trim ? trim.endMs - trim.startMs : length;
    return (
        <div
            className="cut-timed-cell"
            data-selected={selected || undefined}
            data-dragging={preview !== null || undefined}
            data-resizing={trim !== null || undefined}
            style={{
                left: `${(blockStart * 100) / duration}%`,
                width: `${(100 * Math.min(blockLength, duration - blockStart)) / duration}%`,
                transform: preview !== null && previewY ? `translate3d(0, ${previewY}px, 0)` : undefined,
            }}
        >
            <button
                type="button"
                className={`cut-timed-block ${className}`}
                disabled={disabled}
                aria-label={label}
                aria-pressed={selected || undefined}
                data-selected={selected || undefined}
                data-dragging={preview !== null || undefined}
                title={`${label} · 拖动调整时间，方向键微调；左右边缘可裁切`}
                onPointerDown={(event) => {
                    const lane = event.currentTarget.parentElement!.parentElement!;
                    const originY = event.clientY;
                    gesture.begin(event, lane, {
                        preview: (point) => {
                            setPreview(moveTime(point));
                            setPreviewY(point.clientY - originY);
                        },
                        commit(point) {
                            const next = moveTime(point);
                            if (trackKind) {
                                const nextTrack = resolveCutDropTrack(lane, originY, point.clientY);
                                if (nextTrack !== null && nextTrack !== (track ?? 0)) {
                                    onDrop?.(next, nextTrack);
                                    return;
                                }
                            }
                            if (next !== start) onMove(next);
                        },
                        clear: () => {
                            setPreview(null);
                            setPreviewY(0);
                        },
                    });
                }}
                onClick={(event) => {
                    if (gesture.allowClick(event.detail)) {
                        event.currentTarget.focus({ preventScroll: true });
                        onOpen();
                    }
                }}
                onKeyDown={(event) => {
                    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                    event.preventDefault();
                    event.stopPropagation();
                    const step = (event.shiftKey ? 10 : 1) * (event.key === "ArrowLeft" ? -1 : 1);
                    const next = snapCutTime(((Math.round((start * CUT_FPS) / 1000) + step) * 1000) / CUT_FPS, minStart, maxStart, [], 0);
                    if (next !== start) onMove(next);
                }}
            >
                {children}
                {preview !== null && <output>{cutTimecode(preview)}</output>}
            </button>
            {trimHandle("left")}
            {trimHandle("right")}
        </div>
    );
}
