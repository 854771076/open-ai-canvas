import { useEffect, useMemo, useState } from "react";
import { evaluatePrevisCamera, type PrevisCameraEvaluationScene } from "@/lib/canvas/previs/previs-camera-moves";
import type { PrevisCamera, PrevisVec3 } from "@/types/previs";

/** 示意图直接采样真实求值器，预览只读候选机位，不提交场景。 */
export function PrevisCameraMotionPreview({ scene, camera, start, duration }: { scene: PrevisCameraEvaluationScene; camera: PrevisCamera; start: number; duration: number }) {
    const [running, setRunning] = useState(false);
    const [progress, setProgress] = useState(0);
    const samples = useMemo(() => {
        const points = Array.from({ length: 49 }, (_, index) => evaluatePrevisCamera(scene, camera, start + (duration * index) / 48));
        const project = ([x, y, z]: PrevisVec3) => [(x - z) * 0.82, (x + z) * 0.28 - y * 0.9];
        const all = points.flatMap((point) => [project(point.position), project(point.target)]);
        const minX = Math.min(...all.map((point) => point[0]));
        const minY = Math.min(...all.map((point) => point[1]));
        const width = Math.max(0.1, Math.max(...all.map((point) => point[0])) - minX);
        const height = Math.max(0.1, Math.max(...all.map((point) => point[1])) - minY);
        const scale = Math.min(250 / width, 120 / height);
        const toSvg = (point: PrevisVec3) => {
            const p = project(point);
            return [25 + (250 - width * scale) / 2 + (p[0] - minX) * scale, 20 + (120 - height * scale) / 2 + (p[1] - minY) * scale];
        };
        return points.map((point) => ({ position: toSvg(point.position), target: toSvg(point.target) }));
    }, [scene, camera, start, duration]);
    useEffect(() => {
        setRunning(false);
        setProgress(0);
    }, [samples]);
    useEffect(() => {
        if (!running) return;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            setProgress(1);
            setRunning(false);
            return;
        }
        const began = performance.now();
        const timer = window.setInterval(() => {
            const next = Math.min(1, (performance.now() - began) / Math.max(100, duration * 1000));
            setProgress(next);
            if (next === 1) setRunning(false);
        }, 80);
        return () => window.clearInterval(timer);
    }, [running, duration]);
    const current = samples[Math.round(progress * (samples.length - 1))];
    return (
        <div className="pv-motion-preview">
            <svg viewBox="0 0 300 160" role="img" aria-label="候选运镜示意：实线为摄影机轨迹，圆点为机位，连线指向取景目标">
                <polyline points={samples.map((point) => point.position.join(",")).join(" ")} fill="none" stroke="currentColor" strokeWidth="2" />
                <line x1={current.position[0]} y1={current.position[1]} x2={current.target[0]} y2={current.target[1]} stroke="currentColor" strokeDasharray="4 4" />
                <circle cx={current.position[0]} cy={current.position[1]} r="5" fill="currentColor" />
                <circle cx={current.target[0]} cy={current.target[1]} r="7" fill="none" stroke="currentColor" />
            </svg>
            <div className="pv-director-actions">
                <button
                    type="button"
                    className="pv-btn"
                    onClick={() => {
                        setProgress(0);
                        setRunning((value) => !value);
                    }}
                >
                    {running ? "停止示意" : "预览运镜示意"}
                </button>
                <span>{(start + duration * progress).toFixed(1)}s</span>
            </div>
            <p className="previs-inspector-note">示意不修改镜头；应用后在同屏监看检查实际构图。</p>
        </div>
    );
}
