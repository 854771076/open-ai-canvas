import type { PrevisActorTravel } from "@/types/previs";
import { resolvePrevisTravelStyle } from "@/lib/canvas/previs/previs-travel";
import type { Entity } from "@director/core/model.ts";
import { worldTravelSpans } from "@director/core/world/actor-travel-timeline.ts";
import { session } from "@director/state/editor-session.ts";
import { useEditorStore } from "@director/state/editor-store.ts";
import { beginClipDrag } from "./clip-drag.ts";

/** 显示播放区间，编辑共享源姿态；重复出现的段同时高亮，停留不提供错误的零速换算。 */
export function WorldTravelLane({ entity, travel, extent, fps }: { entity: Entity; travel: PrevisActorTravel; extent: number; fps: number }) {
    const selected = useEditorStore((state) => state.worldTravelSelection);
    const label = resolvePrevisTravelStyle(travel.style).label;
    const spans = worldTravelSpans(entity, travel, session.project.duration);
    if (!spans.length)
        return (
            <button
                type="button"
                className="lane__property-value"
                aria-label={`未播放的位移姿态 ${label}`}
                title="该源区间未被当前走位片段播放；在动作页调整源时间，或修改走位片段范围。"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => session.selectWorldTravel(entity.id, travel.id)}
            >
                未播放 · {label} · 源 {travel.start.toFixed(2)}–{(travel.start + travel.duration).toFixed(2)}秒
            </button>
        );
    return spans.map((span, index) => (
        <button
            type="button"
            key={index}
            className={`clip clip--world-travel ${span.hold ? "clip--world-travel-hold" : ""} ${selected?.entityId === entity.id && selected.id === travel.id ? "is-selected" : ""}`}
            aria-label={`位移姿态 ${label} ${span.start.toFixed(3)}至${span.end.toFixed(3)}秒${span.hold ? " 停留" : ""}`}
            aria-pressed={selected?.entityId === entity.id && selected.id === travel.id}
            title={span.hold ? "路径停留，源姿态保持；在动作页编辑位移源时间" : "拖动或拖两端裁剪；修改共享源姿态会同步影响它在其他路径片段中的出现"}
            style={{ left: `${(span.start / extent) * 100}%`, width: `${((span.end - span.start) / extent) * 100}%` }}
            onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.stopPropagation();
                session.selectWorldTravel(entity.id, travel.id);
                if (span.hold) {
                    session.seek(span.start);
                    return;
                }
                const handle = (event.target as HTMLElement).closest<HTMLElement>("[data-travel-edge]");
                const edge = handle?.dataset.travelEdge as "start" | "end" | undefined;
                beginClipDrag(event, { kind: "worldTravel", entityId: entity.id, id: travel.id, sectionIndex: span.sectionIndex, edge }, { extent, fps, onTap: () => session.seek(span.start) });
            }}
            onClick={(event) => {
                if (event.detail === 0) {
                    session.selectWorldTravel(entity.id, travel.id);
                    session.seek(span.start);
                }
            }}
        >
            {label}
            {span.hold ? " · 停留" : ""}
            {!span.hold && span.trimStart && <span data-resize="true" data-travel-edge="start" className="clip__handle clip__handle--start" aria-label="裁剪位移开始" />}
            {!span.hold && span.trimEnd && <span data-resize="true" data-travel-edge="end" className="clip__handle" aria-label="裁剪位移结束" />}
        </button>
    ));
}
