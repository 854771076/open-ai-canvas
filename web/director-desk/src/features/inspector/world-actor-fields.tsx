import { Select } from "antd";
import type { Entity } from "@director/core/model.ts";
import { worldActorHeight } from "@director/core/world/actor-model.ts";
import { PREVIS_ACTOR_ARCHETYPES } from "@/lib/canvas/previs/previs-scene";
import { PREVIS_MANNEQUIN_POSE_LABELS, resolvePrevisMannequinProfile } from "@/lib/canvas/previs/previs-mannequin-profile";
import { session } from "@director/state/editor-session.ts";
import { NumberField } from "@director/shared/ui/number-field.tsx";

/** 外接身高由原始体型与配件派生，不能改一个不参与实际骨架求值的height字段。 */
export function WorldActorFields({ entity, mode }: { entity: Entity; mode: "profile" | "pose" }) {
    const actor = entity.worldActor;
    if (!actor) return null;
    if (mode === "pose")
        return (
            <div className="stack">
                <span className="muted small">世界人偶姿势</span>
                <Select
                    size="small"
                    aria-label="世界人偶姿势"
                    showSearch={{ optionFilterProp: "label" }}
                    value={actor.pose}
                    disabled={entity.locked}
                    options={Object.entries(PREVIS_MANNEQUIN_POSE_LABELS).map(([value, label]) => ({ value, label }))}
                    onChange={(value) =>
                        session.change(() => {
                            actor.pose = value;
                        }, false)
                    }
                />
                <span className="muted small">骨骼关键帧或静态覆盖优先于姿势预设；保留原始规范骨架与贴地。</span>
            </div>
        );
    return (
        <div className="stack">
            <span className="muted small">原始人偶体型 · 站立身高 {entity.height.toFixed(3)} 米</span>
            <Select
                size="small"
                aria-label="世界人偶体型"
                value={actor.archetype}
                disabled={entity.locked}
                options={[...PREVIS_ACTOR_ARCHETYPES]}
                onChange={(value) =>
                    session.change(() => {
                        actor.archetype = value;
                        actor.profile = resolvePrevisMannequinProfile(value);
                        entity.height = worldActorHeight(actor);
                    })
                }
            />
            {(
                [
                    ["height", "身高比例", 0.4, 1.6],
                    ["headRatio", "头部比例", 0.6, 1.8],
                    ["shoulderWidth", "肩宽比例", 0.5, 1.8],
                    ["torsoRatio", "躯干比例", 0.6, 1.5],
                ] as const
            ).map(([key, label, min, max]) => (
                <div className="field-row" key={key}>
                    <span className="field-row__label">{label}</span>
                    <NumberField
                        aria-label={`世界人偶${label}`}
                        value={actor.profile[key]}
                        min={min}
                        max={max}
                        step={0.01}
                        precision={3}
                        disabled={entity.locked}
                        onCommit={(value) =>
                            session.change(() => {
                                actor.profile[key] = value;
                                entity.height = worldActorHeight(actor);
                            })
                        }
                    />
                </div>
            ))}
            <div className="field-row">
                <span className="field-row__label">体型配件</span>
                <Select
                    size="small"
                    aria-label="世界人偶配件"
                    value={actor.profile.accessory}
                    disabled={entity.locked}
                    options={[
                        { value: "none", label: "无" },
                        { value: "cane", label: "手杖" },
                        { value: "horns", label: "角" },
                        { value: "crown", label: "王冠" },
                    ]}
                    onChange={(value) =>
                        session.change(() => {
                            actor.profile.accessory = value;
                            entity.height = worldActorHeight(actor);
                        })
                    }
                />
            </div>
        </div>
    );
}
