import { Clapperboard, FolderPlus, LockKeyhole, Scissors } from "lucide-react";
import { canvasCutDuration, readCanvasCutDocument } from "@/lib/canvas/canvas-cut";
import type { CanvasTheme } from "@/lib/canvas-theme";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { useCanvasNodeActions } from "../canvas-node-action-context";
import { useUpstreamNodes } from "../canvas-node-graph-context";

export function CutNodeContent({ node, theme, contentReadOnly }: { node: CanvasNodeData; theme: CanvasTheme; contentReadOnly?: boolean }) {
    const { openCutDesk, addCutMaterial } = useCanvasNodeActions();
    const upstream = useUpstreamNodes(node.id);
    const mediaTypes = new Set<string>([CanvasNodeType.Video, CanvasNodeType.Audio, CanvasNodeType.Image]);
    const nodeMedia = new Set(upstream.filter((item) => mediaTypes.has(item.type)).map((item) => item.id));
    const doc = readCanvasCutDocument(node.metadata?.cut);
    const duration = doc ? canvasCutDuration(doc) : 0;
    const seconds =
        Math.floor(duration / 60000)
            .toString()
            .padStart(2, "0") +
        ":" +
        Math.floor((duration % 60000) / 1000)
            .toString()
            .padStart(2, "0");
    const offline = !contentReadOnly && Boolean(openCutDesk);
    const locked = Boolean(node.metadata?.locked);
    const stop = (event: React.PointerEvent) => event.stopPropagation();
    return (
        <div className="flex h-full min-h-0 w-full flex-col gap-2 overflow-hidden rounded-[inherit] p-3" style={{ background: theme.node.fill, color: theme.node.text }} onPointerDown={stop}>
            <div className="flex min-w-0 items-center gap-2">
                <Scissors className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate text-[var(--fs-label)] font-semibold">{node.title || "剪辑"}</span>
                {locked && <LockKeyhole className="size-3 shrink-0" aria-label="已锁定" />}
            </div>
            <div className="min-h-0 flex-1 text-[var(--fs-tiny)] leading-6" style={{ color: theme.node.muted }}>
                <div>
                    {doc ? `${doc.cut.clips.length} 段画面` : "尚未打开剪辑"} · {nodeMedia.size} 个连线素材
                </div>
                {doc && <div className="truncate">{duration > 0 ? `${seconds} · ${doc.ratio} · ${doc.fps ?? 30} fps` : "等待素材加入主轨"}</div>}
                {doc?.output && <div className="truncate">最近导出已完成</div>}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
                <button
                    type="button"
                    disabled={!offline}
                    className="inline-flex h-8 items-center gap-1.5 px-2 text-[var(--fs-tiny)] disabled:opacity-50"
                    style={{ color: theme.accent.primary }}
                    onClick={(event) => {
                        event.stopPropagation();
                        openCutDesk?.(node);
                    }}
                    onPointerDown={stop}
                >
                    <Clapperboard className="size-3.5" aria-hidden="true" />
                    {locked ? "查看剪辑" : "打开剪辑台"}
                </button>
                {!locked && addCutMaterial && (
                    <button
                        type="button"
                        disabled={!offline}
                        className="inline-flex h-8 items-center gap-1.5 px-2 text-[var(--fs-tiny)] disabled:opacity-50"
                        onClick={(event) => {
                            event.stopPropagation();
                            addCutMaterial(node);
                        }}
                        onPointerDown={stop}
                        aria-label="从素材库添加剪辑素材"
                    >
                        <FolderPlus className="size-3.5" aria-hidden="true" />
                        添加素材
                    </button>
                )}
            </div>
        </div>
    );
}
