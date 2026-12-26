export const CUT_TIMELINE_ZOOM_MIN = 0.25;
export const CUT_TIMELINE_ZOOM_MAX = 8;

export function clampCutTimelineZoom(value: number) {
    if (!Number.isFinite(value)) return 1;
    return Math.min(CUT_TIMELINE_ZOOM_MAX, Math.max(CUT_TIMELINE_ZOOM_MIN, Math.round(value * 100) / 100));
}

export function stepCutTimelineZoom(current: number, direction: 1 | -1) {
    return clampCutTimelineZoom(current * (direction > 0 ? 2 : 0.5));
}

/** Ctrl / ⌘ + 滚轮和触控板双指捏合会带 ctrlKey（macOS 的捏合）或 metaKey 的 wheel 事件。 */
export function wheelCutTimelineZoom(current: number, deltaY: number) {
    const delta = Math.max(-240, Math.min(240, deltaY));
    return clampCutTimelineZoom(current * Math.exp(-delta * 0.0025));
}

export function formatCutTimelineZoom(value: number) {
    return `${Math.round(value * 100) / 100}×`;
}
