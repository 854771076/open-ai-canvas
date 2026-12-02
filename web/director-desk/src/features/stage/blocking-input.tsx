import { useEffect } from "react";
import { FreehandPathInput } from "@director/core/editor/freehand-path-input.ts";
import { session } from "@director/state/editor-session.ts";
import { useEditorStore } from "@director/state/editor-store.ts";
import { hasBlockingLayer, isTypingTarget } from "@director/shared/lib/keyboard.ts";

/** 与对象路径草稿互斥；笔画只在松开后提交，失焦、取消和跨戏段均不写入。 */
export function BlockingInput() {
    const ready = useEditorStore((state) => state.engineReady);
    useEffect(() => {
        const engine = session.engineOrNull;
        if (!ready || !engine) return;
        const canvas = engine.editorRenderer.domElement;
        const events = new AbortController();
        let orbit = true,
            picking = true;
        let context = "",
            revision = -1;
        let markerPointer: { id: number; x: number; y: number } | null = null;
        const capture = () => {
            context = JSON.stringify(session.history.context);
            revision = useEditorStore.getState().revision;
            orbit = engine.orbit.enabled;
            picking = engine.pickingEnabled;
            engine.orbit.enabled = false;
            engine.pickingEnabled = false;
            engine.referenceDrawing = true;
        };
        const restore = () => {
            engine.orbit.enabled = orbit;
            engine.pickingEnabled = picking;
            engine.referenceDrawing = false;
        };
        const current = () => session.engineOrNull === engine && context === JSON.stringify(session.history.context) && revision === useEditorStore.getState().revision;
        const freehand = new FreehandPathInput({
            canvas,
            enabled: () => useEditorStore.getState().blockingMode === "path" && !useEditorStore.getState().busy && !session.history.pending,
            start: () => null,
            hit: (points) => points.map(([x, y]) => engine.blockingGroundAt(x, y)),
            active: (value) => (value ? capture() : restore()),
            commit: (points) => {
                if (current() && useEditorStore.getState().blockingMode === "path") session.editBlocking({ type: "path_add", points });
            },
            invalidate: () => engine.invalidate(),
        });
        engine.scene.add(freehand.line);
        const cancelMarker = () => {
            if (!markerPointer) return;
            const id = markerPointer.id;
            markerPointer = null;
            if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
            restore();
        };
        canvas.addEventListener(
            "pointerdown",
            (event) => {
                const state = useEditorStore.getState();
                if (event.button !== 0 || state.blockingMode !== "marker" || state.busy || session.history.pending) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                capture();
                canvas.focus({ preventScroll: true });
                markerPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
                canvas.setPointerCapture(event.pointerId);
            },
            { capture: true, signal: events.signal },
        );
        canvas.addEventListener(
            "pointerup",
            (event) => {
                if (markerPointer?.id !== event.pointerId) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                const start = markerPointer;
                const point = engine.blockingGroundAt(event.clientX, event.clientY);
                const valid = current() && Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 5;
                cancelMarker();
                if (valid && point) session.editBlocking({ type: "marker_add", position: point });
            },
            { capture: true, signal: events.signal },
        );
        canvas.addEventListener("pointercancel", cancelMarker, { signal: events.signal });
        canvas.addEventListener("lostpointercapture", cancelMarker, { signal: events.signal });
        window.addEventListener("blur", cancelMarker, { signal: events.signal });
        document.addEventListener(
            "visibilitychange",
            () => {
                if (document.hidden) cancelMarker();
            },
            { signal: events.signal },
        );
        document.addEventListener(
            "keydown",
            (event) => {
                if (event.key !== "Escape" || !useEditorStore.getState().blockingMode || isTypingTarget(event.target) || hasBlockingLayer()) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                freehand.cancel();
                cancelMarker();
                session.setBlockingMode(null);
            },
            { capture: true, signal: events.signal },
        );
        let previousMode = useEditorStore.getState().blockingMode;
        const unsubscribe = useEditorStore.subscribe((state) => {
            if (state.blockingMode !== previousMode || !state.blockingMode || state.view === "shot" || state.busy) {
                freehand.cancel();
                cancelMarker();
            }
            previousMode = state.blockingMode;
        });
        return () => {
            events.abort();
            unsubscribe();
            freehand.dispose();
            cancelMarker();
        };
    }, [ready]);
    return null;
}
