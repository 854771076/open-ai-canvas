import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

export type CutDragPoint = { offset: number; delta: number; width: number; alt: boolean; clientX: number; clientY: number };
type CutDragActions = {
    preview: (point: CutDragPoint) => void;
    commit: (point: CutDragPoint) => void;
    clear: () => void;
};

export function useCutTrackDrag(disabled: boolean) {
    const cancel = useRef<(() => void) | null>(null);
    const suppressClick = useRef(false);
    useEffect(() => () => cancel.current?.(), [disabled]);

    function begin(event: ReactPointerEvent<HTMLElement>, lane: HTMLElement, actions: CutDragActions) {
        if (disabled || !event.isPrimary || event.button !== 0 || cancel.current) return;
        const target = event.currentTarget;
        target.focus({ preventScroll: true });
        const scrollerElement = lane.closest<HTMLElement>(".cut-track-scroll, .cut-node-timeline-scroll");
        if (!scrollerElement) return;
        const scroller = scrollerElement;
        const viewport = scroller.getBoundingClientRect();
        const bounds = lane.getBoundingClientRect();
        const initialScroll = scroller.scrollLeft;
        const maxScroll = scroller.scrollWidth - scroller.clientWidth;
        const initialX = event.clientX;
        const initialY = event.clientY;
        let pointerClientY = initialY;
        const pointerId = event.pointerId;
        let clientX = initialX;
        let alt = event.altKey;
        let moved = false;
        let frame: number | null = null;
        let lastFrameTime = 0;
        let highlighted: HTMLElement | undefined;
        function highlightTrack() {
            const kind = lane.dataset.cutTrackKind;
            if (!kind || !target.matches(".cut-block,.cut-music-block")) return;
            const track = resolveCutDropTrack(lane, initialY, pointerClientY);
            const next = track === null || track === Number(lane.dataset.cutTrackIndex) ? undefined : (scroller.querySelector<HTMLElement>(`[data-cut-track-kind="${kind}"][data-cut-track-index="${track}"]:not(.cut-lane-title)`) ?? undefined);
            if (next === highlighted) return;
            highlighted?.removeAttribute("data-track-target");
            highlighted = next;
            highlighted?.setAttribute("data-track-target", "true");
        }
        suppressClick.current = false;

        function point(): CutDragPoint {
            const scrollDelta = scroller.scrollLeft - initialScroll;
            return { offset: clientX - bounds.left + scrollDelta, delta: clientX - initialX + scrollDelta, width: bounds.width, alt, clientX, clientY: pointerClientY };
        }
        function schedule() {
            if (moved && frame === null) frame = window.requestAnimationFrame(paint);
        }
        function paint(time: number) {
            frame = null;
            const edge = Math.min(48, viewport.width / 5);
            const left = Math.max(0, viewport.left + edge - clientX);
            const right = Math.max(0, clientX - viewport.right + edge);
            const velocity = edge ? Math.min(1, Math.max(-1, (right - left) / edge)) : 0;
            const elapsed = lastFrameTime ? Math.min(32, time - lastFrameTime) : 16;
            lastFrameTime = time;
            const nextScroll = Math.max(0, Math.min(maxScroll, scroller.scrollLeft + Math.round(velocity * elapsed)));
            if (nextScroll !== scroller.scrollLeft) {
                scroller.scrollLeft = nextScroll;
                schedule();
            }
            highlightTrack();
            actions.preview(point());
        }
        function move(next: PointerEvent) {
            if (next.pointerId !== pointerId) return;
            clientX = next.clientX;
            pointerClientY = next.clientY;
            alt = next.altKey;
            if (Math.abs(clientX - initialX) >= 4 || Math.abs(pointerClientY - initialY) >= 4) moved = true;
            schedule();
        }
        function clean() {
            highlighted?.removeAttribute("data-track-target");
            cancel.current = null;
            if (frame !== null) window.cancelAnimationFrame(frame);
            target.removeEventListener("pointermove", move);
            target.removeEventListener("pointerup", finish);
            target.removeEventListener("pointercancel", lost);
            target.removeEventListener("lostpointercapture", lost);
            scroller.removeEventListener("scroll", schedule);
            window.removeEventListener("blur", abort);
            window.removeEventListener("keydown", escape, true);
            if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
            actions.clear();
        }
        function finish(next: PointerEvent) {
            if (next.pointerId !== pointerId) return;
            move(next);
            const finalPoint = point();
            suppressClick.current = moved;
            clean();
            if (moved) actions.commit(finalPoint);
        }
        function abort() {
            suppressClick.current = true;
            clean();
        }
        function lost(next: PointerEvent) {
            if (next.pointerId === pointerId) abort();
        }
        function escape(next: KeyboardEvent) {
            if (next.key !== "Escape") return;
            next.preventDefault();
            next.stopPropagation();
            abort();
        }
        target.setPointerCapture(pointerId);
        target.addEventListener("pointermove", move);
        target.addEventListener("pointerup", finish);
        target.addEventListener("pointercancel", lost);
        target.addEventListener("lostpointercapture", lost);
        scroller.addEventListener("scroll", schedule, { passive: true });
        window.addEventListener("blur", abort);
        window.addEventListener("keydown", escape, true);
        cancel.current = abort;
    }

    function allowClick(detail: number) {
        const allowed = detail === 0 || !suppressClick.current;
        suppressClick.current = false;
        return allowed;
    }
    return { begin, allowClick };
}

export function snapCutTime(value: number, min: number, max: number, anchors: number[], tolerance: number, length = 0) {
    const time = Math.round(Math.max(min, Math.min(max, value)));
    let nearest = time;
    let distance = tolerance;
    for (const anchor of anchors) {
        for (const candidate of length ? [anchor, anchor - length] : [anchor]) {
            const gap = Math.abs(time - candidate);
            if (candidate >= min && candidate <= max && gap < distance) {
                nearest = candidate;
                distance = gap;
            }
        }
    }
    return nearest;
}

/** 按实际行框命中，避免轨道间距、滚动和不同轨高累积为落点偏差。 */
export function resolveCutDropTrack(lane: HTMLElement, originY: number, pointerY: number) {
    const kind = lane.dataset.cutTrackKind;
    const current = Number(lane.dataset.cutTrackIndex);
    if (!kind || !Number.isInteger(current)) return null;
    const container = lane.closest(".cut-tracks") ?? document;
    const lanes = [...container.querySelectorAll<HTMLElement>(`[data-cut-track-kind="${kind}"]`)].filter((item) => !item.classList.contains("cut-lane-title")).sort((left, right) => left.getBoundingClientRect().top - right.getBoundingClientRect().top);
    if (!lanes.includes(lane) || Math.abs(pointerY - originY) < 4) return current;
    const first = lanes[0];
    const last = lanes[lanes.length - 1];
    if (pointerY < first.getBoundingClientRect().top - 6) return Number(first.dataset.cutTrackIndex) + 1;
    if (pointerY > last.getBoundingClientRect().bottom + 6) return Number(last.dataset.cutTrackIndex) - 1;
    let nearest = current;
    let distance = Infinity;
    for (const item of lanes) {
        const rect = item.getBoundingClientRect();
        const gap = Math.max(rect.top - pointerY, pointerY - rect.bottom, 0);
        if (gap < distance) {
            distance = gap;
            nearest = Number(item.dataset.cutTrackIndex);
        }
    }
    return nearest;
}
