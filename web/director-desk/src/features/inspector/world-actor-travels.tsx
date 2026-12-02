import { useState, useEffect } from "react";
import { Button, Select } from "antd";
import { uid, type Entity } from "@director/core/model.ts";
import type { PrevisTravelStyle } from "@/types/previs";
import { PREVIS_TRAVEL_STYLES, resolvePrevisTravelStyle } from "@/lib/canvas/previs/previs-travel";
import { session } from "@director/state/editor-session.ts";
import { NumberField } from "@director/shared/ui/number-field.tsx";
import { useEditorStore } from "@director/state/editor-store.ts";
import { assertWorldTravelRange } from "@director/core/world/actor-travel-timeline.ts";

/** 位移段描述姿态和起落，位置沿用走位页的路径；源时间随路径片段变速。 */
export function WorldActorTravels({ entity }: { entity: Entity }) {
    const [selectedId, setSelectedId] = useState("");
    const [style, setStyle] = useState<PrevisTravelStyle>("fly");
    const timelineSelection = useEditorStore((state) => state.worldTravelSelection);
    useEffect(() => {
        if (timelineSelection?.entityId === entity.id) setSelectedId(timelineSelection.id);
    }, [timelineSelection, entity.id]);
    const travels = entity.worldActor!.travels ?? [];
    const selected = travels.find((travel) => travel.id === selectedId) ?? travels[0];
    const points = entity.path?.points ?? [];
    const start = points[0]?.time ?? 0;
    const duration = (points.at(-1)?.time ?? start) - start;
    const overlaps = travels.some((travel) => travel.start < start + duration && travel.start + travel.duration > start);
    return (
        <section className="stack" aria-label="世界人偶特殊位移">
            <strong>特殊位移姿态</strong>
            <p className="muted small">先在走位页绘制路径，再添加飞行、御剑等姿态。以下时间为路径源秒；分割、变速后跟随路径时钟，位置仍在走位页编辑。</p>
            <Select aria-label="新增位移方式" size="small" value={style} disabled={entity.locked} options={PREVIS_TRAVEL_STYLES} onChange={setStyle} />
            <Button
                size="small"
                disabled={entity.locked || travels.length >= 32 || duration < 0.1 || duration > 60 || overlaps}
                onClick={() => {
                    const id = uid();
                    if (
                        session.change(() => {
                            (entity.worldActor!.travels ??= []).push({ id, style, start, duration, height: resolvePrevisTravelStyle(style).height });
                        }, false)
                    )
                        setSelectedId(id);
                }}
            >
                为当前路径添加位移姿态
            </Button>
            {overlaps && <span className="muted small">当前路径已有位移段，请在下方选择并编辑，避免重叠姿态互相遮盖。</span>}
            {!!travels.length && (
                <Select
                    aria-label="已编排特殊位移"
                    size="small"
                    value={selected?.id}
                    onChange={(id) => {
                        setSelectedId(id);
                        session.selectWorldTravel(entity.id, id);
                    }}
                    options={travels.map((travel) => ({ value: travel.id, label: `${resolvePrevisTravelStyle(travel.style).label} · ${travel.start.toFixed(2)}–${(travel.start + travel.duration).toFixed(2)}秒` }))}
                />
            )}
            {selected && (
                <div className="stack" key={selected.id}>
                    <Select
                        aria-label="位移方式"
                        size="small"
                        value={selected.style}
                        disabled={entity.locked}
                        options={PREVIS_TRAVEL_STYLES}
                        onChange={(value) =>
                            session.change(() => {
                                selected.style = value;
                            }, false)
                        }
                    />
                    {(
                        [
                            ["start", "位移开始源秒", 0, 3600],
                            ["duration", "位移时长源秒", 0.1, 60],
                            ["height", "位移离地高度", 0, 1000],
                        ] as const
                    ).map(([key, label, min, max]) => (
                        <div className="field-row" key={key}>
                            <span className="field-row__label">{label}</span>
                            <NumberField
                                aria-label={label}
                                value={selected[key] ?? resolvePrevisTravelStyle(selected.style).height}
                                min={min}
                                max={max}
                                step={0.1}
                                precision={3}
                                disabled={entity.locked}
                                onCommit={(value) =>
                                    session.change(() => {
                                        if (key === "start" || key === "duration") assertWorldTravelRange(entity, { ...selected, [key]: value }, session.project.duration);
                                        selected[key] = value;
                                    }, false)
                                }
                            />
                        </div>
                    ))}
                    <span className="muted small">离地高度用于飞行、御剑、悬浮和跳跃。闪现姿态抑制迈步，位置瞬移须将走位路径设为保持缓动。修改或删除姿态保留走位路径。</span>
                    <Button
                        size="small"
                        disabled={entity.locked}
                        onClick={() =>
                            session.change(() => {
                                entity.worldActor!.travels = travels.filter((travel) => travel.id !== selected.id);
                            }, false)
                        }
                    >
                        删除位移姿态
                    </Button>
                </div>
            )}
        </section>
    );
}
