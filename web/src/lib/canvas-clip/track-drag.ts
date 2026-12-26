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

/** 拖动 50% 轨道高度才切换轨道；超出最上/最下轨时返回相邻的新轨道编号。 */
export function resolveCutDropTrack(lane: HTMLElement, originY: number, pointerY: number) {
    const kind = lane.dataset.cutTrackKind;
    const current = Number(lane.dataset.cutTrackIndex);
    if (!kind || !Number.isInteger(current)) return null;
    const container = lane.closest(".cut-tracks") ?? document;
    const lanes = [...container.querySelectorAll<HTMLElement>(`[data-cut-track-kind="${kind}"]`)].filter((item) => !item.classList.contains("cut-lane-title")).sort((left, right) => left.getBoundingClientRect().top - right.getBoundingClientRect().top);
    const originIndex = lanes.indexOf(lane);
    if (originIndex < 0) return current;
    const height = lane.getBoundingClientRect().height || 1;
    const steps = Math.sign(pointerY - originY) * Math.floor(Math.abs(pointerY - originY) / height + 0.5);
    if (!steps) return current;
    const target = originIndex + steps;
    if (target >= 0 && target < lanes.length) return Number(lanes[target].dataset.cutTrackIndex);
    const tracks = lanes.map((item) => Number(item.dataset.cutTrackIndex)).filter(Number.isInteger);
    if (!tracks.length) return current;
    return target < 0 ? Math.max(...tracks) + 1 : Math.min(...tracks) - 1;
}
