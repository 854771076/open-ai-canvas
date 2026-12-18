import { Button } from "antd";
import { uid, type Entity } from "@director/core/model.ts";
import { actorLiftAt } from "@director/core/world/actor-lift.ts";
import { session } from "@director/state/editor-session.ts";
import { useEditorStore } from "@director/state/editor-store.ts";
import { useProject } from "@director/state/use-editor.ts";
import { NumberField } from "@director/shared/ui/number-field.tsx";
import { EasingEditor } from "./easing-editor.tsx";

/** 离地高度有独立主数据；修改不重建骨架，也不改位置Y。 */
export function WorldActorLiftFields({ entity }: { entity: Entity }) {
    const time = useEditorStore((state) => state.time),
        project = useProject(),
        actor = entity.worldActor;
    if (!actor) return null;
    const lift = actor.lift,
        keys = lift?.keys ?? [],
        index = keys.findIndex((key) => Math.abs(key.time - time) < 1e-7),
        current = actorLiftAt(lift, time);
    const change = (fn: () => void) => session.change(fn, false);
    return (
        <section className="keyframe-section" aria-label="世界人偶离地轨道">
            <div className="keyframe-section__head">
                <span>离地高度 · 米</span>
                <Button
                    size="small"
                    aria-label="记录离地关键帧"
                    disabled={entity.locked || index >= 0 || keys.length >= 4096}
                    onClick={() =>
                        change(() => {
                            const at = Math.round(time * project.fps) / project.fps;
                            if (keys.some((key) => Math.abs(key.time - at) < 1e-7)) throw Error("该时间已有离地关键帧");
                            actor.lift = { value: lift?.value ?? current, keys: [...keys, { id: uid(), time: at, value: current }].sort((a, b) => a.time - b.time) };
                        })
                    }
                >
                    录帧
                </Button>
            </div>
            <NumberField
                aria-label="世界人偶离地高度"
                value={current}
                min={0}
                max={1000}
                step={0.1}
                precision={3}
                disabled={entity.locked || (keys.length > 0 && index < 0)}
                onCommit={(value) =>
                    change(() => {
                        if (index >= 0) actor.lift!.keys[index].value = value;
                        else actor.lift = { value, keys: [] };
                    })
                }
            />
            <p className="muted small">离地高度控制悬空姿态，独立于位置Y。已有曲线时，先选中或记录当前帧再修改。</p>
            <ul className="keyframe-list">
                {keys.map((key) => (
                    <li key={key.id} className={index >= 0 && keys[index].id === key.id ? "is-active" : ""}>
                        <button
                            type="button"
                            className="keyframe-row"
                            aria-label={`离地关键帧 ${key.time.toFixed(3)}秒`}
                            onClick={() => {
                                session.seek(key.time);
                                useEditorStore.getState().patch({ timelineDeleteGuard: true });
                            }}
                        >
                            <span>{key.time.toFixed(3)}s</span>
                            <span>{key.value.toFixed(3)}m</span>
                        </button>
                        <Button
                            size="small"
                            danger
                            aria-label="删除离地帧"
                            disabled={entity.locked}
                            onClick={() =>
                                change(() => {
                                    actor.lift = { value: key.value, keys: keys.filter((item) => item.id !== key.id) };
                                })
                            }
                        >
                            删除
                        </Button>
                    </li>
                ))}
            </ul>
            {index >= 0 && (
                <>
                    <NumberField
                        aria-label="离地关键帧时间"
                        value={keys[index].time}
                        min={0}
                        step={1 / project.fps}
                        precision={3}
                        disabled={entity.locked}
                        onCommit={(at) =>
                            change(() => {
                                actor.lift!.keys[index].time = at;
                                actor.lift!.keys.sort((a, b) => a.time - b.time);
                                project.duration = Math.max(project.duration, at);
                            })
                        }
                    />
                    <EasingEditor
                        value={keys[index].easing}
                        disabled={entity.locked}
                        onChange={(easing) =>
                            change(() => {
                                actor.lift!.keys[index].easing = easing;
                            })
                        }
                    />
                </>
            )}
            {!!keys.length && (
                <Button
                    size="small"
                    disabled={entity.locked}
                    onClick={() =>
                        change(() => {
                            actor.lift = { value: current, keys: [] };
                        })
                    }
                >
                    冻结当前离地高度
                </Button>
            )}
        </section>
    );
}
