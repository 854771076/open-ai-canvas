import { useEffect, useState } from "react";
import { Button, Select } from "antd";
import type { Entity } from "@director/core/model.ts";
import type { PrevisMotionId } from "@/types/previs";
import { PREVIS_MOTIONS, PREVIS_MOTION_IDS } from "@/lib/canvas/previs/previs-motion";
import { session } from "@director/state/editor-session.ts";
import { useEditorStore } from "@director/state/editor-store.ts";
import { NumberField } from "@director/shared/ui/number-field.tsx";

/** 原动作按存档顺序层叠，编辑起止时间不排序、不合并，保留上半身叠加。 */
export function WorldActorMotions({ entity }: { entity: Entity }) {
    const [motion, setMotion] = useState<PrevisMotionId>("wave");
    const [selectedId, setSelectedId] = useState("");
    const timelineSelection = useEditorStore((state) => state.worldMotionSelection);
    useEffect(() => {
        if (timelineSelection?.entityId !== entity.id) return;
        setSelectedId(timelineSelection.id);
        useEditorStore.getState().patch({ worldMotionSelection: null });
    }, [timelineSelection, entity.id]);
    const time = useEditorStore((state) => state.time);
    const motions = entity.worldActor!.motions ?? [];
    const selected = motions.find((item) => item.id === selectedId) ?? motions[0];
    const edit = (fn: () => void) => session.change(fn, false);
    return (
        <div className="stack">
            <span className="muted small">原始人偶动作 · 按列表顺序叠加，骨骼覆盖和关键帧优先。</span>
            <Select aria-label="世界人偶动作" size="small" showSearch={{ optionFilterProp: "label" }} value={motion} onChange={setMotion} options={PREVIS_MOTION_IDS.map((id) => ({ value: id, label: PREVIS_MOTIONS[id].label }))} />
            <Button
                size="small"
                disabled={entity.locked || motions.length >= 32 || time >= session.project.duration}
                onClick={() => {
                    const id = crypto.randomUUID();
                    if (
                        edit(() => {
                            (entity.worldActor!.motions ??= []).push({ id, motion, start: time, duration: Math.min(2, session.project.duration - time), intensity: 1 });
                        })
                    )
                        setSelectedId(id);
                }}
            >
                添加原始动作
            </Button>
            {motions.length > 0 && (
                <Select
                    size="small"
                    aria-label="已编排原始动作"
                    showSearch={{ optionFilterProp: "label" }}
                    value={selected?.id}
                    onChange={setSelectedId}
                    options={motions.map((item, index) => ({ value: item.id, label: `${index + 1}. ${PREVIS_MOTIONS[item.motion].label} · ${item.start.toFixed(2)}–${(item.start + item.duration).toFixed(2)}秒` }))}
                />
            )}
            {(selected ? [selected] : []).map((item) => (
                <div className="stack" key={item.id}>
                    <div className="inline">
                        <strong>{PREVIS_MOTIONS[item.motion].label}</strong>
                        <Button
                            size="small"
                            disabled={entity.locked}
                            onClick={() => {
                                session.seek(item.start);
                            }}
                        >
                            定位
                        </Button>
                        <Button
                            size="small"
                            disabled={entity.locked}
                            onClick={() =>
                                edit(() => {
                                    entity.worldActor!.motions = motions.filter((entry) => entry.id !== item.id);
                                })
                            }
                        >
                            删除动作
                        </Button>
                    </div>
                    {(
                        [
                            ["start", "开始秒"],
                            ["duration", "时长秒"],
                            ["intensity", "幅度"],
                        ] as const
                    ).map(([key, label]) => (
                        <div className="field-row" key={key}>
                            <span className="field-row__label">{label}</span>
                            <NumberField
                                aria-label={`${PREVIS_MOTIONS[item.motion].label}${label}`}
                                value={item[key] ?? 1}
                                disabled={entity.locked}
                                min={key === "duration" ? 0.001 : 0}
                                max={key === "intensity" ? 2 : 3600}
                                step={key === "intensity" ? 0.1 : 1 / session.project.fps}
                                precision={3}
                                onCommit={(value) =>
                                    edit(() => {
                                        item[key] = value;
                                        session.project.duration = Math.max(session.project.duration, item.start + item.duration);
                                    })
                                }
                            />
                        </div>
                    ))}
                </div>
            ))}
            {!motions.length && <span className="muted small">选择动作后从播放头添加；移动到另一时间仍保留原动作的混合与幅度。</span>}
        </div>
    );
}
