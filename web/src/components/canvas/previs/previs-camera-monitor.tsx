import { useEffect, useRef, useState } from "react";
import type { PrevisCamera, PrevisRenderMode } from "@/types/previs";
import type { PrevisViewportHandle } from "./previs-viewport";

type Point = { x: number; y: number };

/** 共用主视口的渲染资源，监看选机位不改变活动镜头或场景选择。 */
export function PrevisCameraMonitor({
    sceneId,
    cameras,
    activeCameraId,
    renderMode,
    createSurface,
    onClose,
}: {
    sceneId: string;
    cameras: PrevisCamera[];
    activeCameraId: string;
    renderMode: PrevisRenderMode;
    createSurface: () => ReturnType<PrevisViewportHandle["createShotSurface"]>;
    onClose: () => void;
}) {
    const root = useRef<HTMLElement>(null);
    const host = useRef<HTMLDivElement>(null);
    const [cameraId, setCameraId] = useState(activeCameraId);
    const [collapsed, setCollapsed] = useState(false);
    const [position, setPosition] = useState<Point | null>(null);
    const [error, setError] = useState("");
    const drag = useRef<{ pointer: number; start: Point; origin: Point } | null>(null);
    const current = useRef({ createSurface, renderMode });
    current.current = { createSurface, renderMode };
    const effectiveId = cameras.some((camera) => camera.id === cameraId) ? cameraId : activeCameraId;
    const clamp = (point: Point) => {
        const element = root.current;
        const parent = element?.parentElement;
        if (!element || !parent) return point;
        return { x: Math.max(0, Math.min(point.x, parent.clientWidth - element.offsetWidth)), y: Math.max(0, Math.min(point.y, parent.clientHeight - element.offsetHeight)) };
    };
    const origin = () => ({ x: root.current?.offsetLeft ?? 0, y: root.current?.offsetTop ?? 0 });
    useEffect(() => {
        const element = root.current;
        if (!element?.parentElement) return;
        const observer = new ResizeObserver(() => setPosition((point) => (point ? clamp(point) : null)));
        observer.observe(element);
        observer.observe(element.parentElement);
        return () => observer.disconnect();
    }, []);
    useEffect(() => {
        if (collapsed || !host.current) return;
        let surface: ReturnType<PrevisViewportHandle["createShotSurface"]> | undefined;
        let frame = 0;
        let last = -Infinity;
        try {
            surface = current.current.createSurface();
            host.current.append(surface.canvas);
            const draw = (now: number) => {
                if (!document.hidden && now - last >= 100) {
                    last = now;
                    try {
                        surface!.render(current.current.renderMode, undefined, effectiveId);
                        setError("");
                    } catch (cause) {
                        setError(cause instanceof Error ? cause.message : "监看暂不可用");
                    }
                }
                frame = requestAnimationFrame(draw);
            };
            frame = requestAnimationFrame(draw);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "监看暂不可用");
        }
        return () => {
            cancelAnimationFrame(frame);
            surface?.canvas.remove();
            surface?.dispose();
        };
    }, [sceneId, effectiveId, collapsed]);
    return (
        <section ref={root} className="pv-camera-monitor" aria-label="同屏机位监看" data-canvas-no-zoom style={position ? { left: position.x, top: position.y, right: "auto" } : undefined} onWheel={(event) => event.stopPropagation()}>
            <header>
                <button
                    type="button"
                    aria-label="移动监看窗口"
                    title="拖动或用方向键移动"
                    onPointerDown={(event) => {
                        if (event.button !== 0) return;
                        event.currentTarget.setPointerCapture(event.pointerId);
                        drag.current = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin: origin() };
                    }}
                    onPointerMove={(event) => {
                        const state = drag.current;
                        if (state?.pointer === event.pointerId) setPosition(clamp({ x: state.origin.x + event.clientX - state.start.x, y: state.origin.y + event.clientY - state.start.y }));
                    }}
                    onPointerUp={() => {
                        drag.current = null;
                    }}
                    onLostPointerCapture={() => {
                        drag.current = null;
                    }}
                    onKeyDown={(event) => {
                        const deltas: Record<string, Point> = { ArrowLeft: { x: -10, y: 0 }, ArrowRight: { x: 10, y: 0 }, ArrowUp: { x: 0, y: -10 }, ArrowDown: { x: 0, y: 10 } };
                        const delta = deltas[event.key];
                        if (!delta) return;
                        event.preventDefault();
                        event.stopPropagation();
                        const from = origin();
                        setPosition(clamp({ x: from.x + delta.x, y: from.y + delta.y }));
                    }}
                >
                    ⠿
                </button>
                <select aria-label="监看机位" value={effectiveId} onChange={(event) => setCameraId(event.target.value)}>
                    {cameras.map((camera) => (
                        <option key={camera.id} value={camera.id}>
                            {camera.name}
                        </option>
                    ))}
                </select>
                <button type="button" aria-label={collapsed ? "展开监看" : "折叠监看"} aria-expanded={!collapsed} onClick={() => setCollapsed((value) => !value)}>
                    {collapsed ? "展开" : "折叠"}
                </button>
                <button type="button" aria-label="关闭同屏监看" onClick={onClose}>
                    关闭
                </button>
            </header>
            {!collapsed && (
                <>
                    <div ref={host} className="pv-camera-monitor__image" />
                    <small>监看机位可独立切换 · 导出仍使用镜头绑定机位</small>
                    {error && <p role="status">{error}</p>}
                </>
            )}
        </section>
    );
}
