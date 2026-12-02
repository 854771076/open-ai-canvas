import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { Button, Col, Row } from "antd";
import type { Entity } from "@director/core/model.ts";
import { entityScaleAt } from "@director/core/animation/entity-scale.ts";
import { session } from "@director/state/editor-session.ts";
import { useEditorStore } from "@director/state/editor-store.ts";
import { NumberField } from "@director/shared/ui/number-field.tsx";
import { timecode } from "@director/shared/lib/format.ts";
import { useProject } from "@director/state/use-editor.ts";
import { EasingEditor } from "./easing-editor.tsx";

/** 比例和起点缓动直接写入原生轨道，独立于位置、旋转及模型构造数据。 */
export function ScaleKeyFields({ entity }: { entity: Entity }) {
    const time = useEditorStore((state) => state.time),
        project = useProject(),
        animation = entity.scaleAnimation;
    if ((entity.kind !== "prop" && !entity.worldActor) || entity.light || entity.handBinding) return null;
    const exact = animation?.keys.findIndex((key) => Math.abs(key.time - time) < 1e-7) ?? -1;
    const active = exact >= 0 ? exact : (animation?.keys.findIndex((key) => Math.abs(key.time - time) < 1 / project.fps / 2) ?? -1);
    return (
        <div className="keyframe-section">
            <div className="keyframe-section__head">
                <span>缩放关键帧</span>
                <Button
                    size="small"
                    type="text"
                    icon={<PlusOutlined />}
                    aria-label="在播放头处记录缩放关键帧"
                    title="在播放头处记录缩放关键帧"
                    disabled={entity.locked || active >= 0 || (animation?.keys.length ?? 0) >= 4096}
                    onClick={() => session.recordScaleKeyAtPlayhead()}
                />
            </div>
            {animation ? (
                <>
                    <ul className="keyframe-list">
                        {animation.keys.map((key, index) => (
                            <li key={key.id} className={index === active ? "is-active" : ""}>
                                <button
                                    type="button"
                                    className="keyframe-row"
                                    onClick={() => {
                                        session.seek(key.time);
                                        useEditorStore.getState().patch({ timelineDeleteGuard: true });
                                    }}
                                >
                                    <span className="keyframe-row__time">{timecode(key.time, project.fps)}</span>
                                    <span className="keyframe-row__value">{key.scale.map((value) => value.toFixed(3)).join(", ")}</span>
                                </button>
                                <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label="删除缩放帧" disabled={entity.locked} onClick={() => session.removeScaleKey(index)} />
                            </li>
                        ))}
                    </ul>
                    <span className="muted small">
                        当前缩放：
                        {entityScaleAt(entity, time)
                            .map((value) => value.toFixed(3))
                            .join(", ")}
                    </span>
                    {active >= 0 ? (
                        <>
                            <div className="field-row">
                                <span className="field-row__label">当前关键帧比例</span>
                                <Row gutter={6}>
                                    {(["X", "Y", "Z"] as const).map((axis, index) => (
                                        <Col span={8} key={axis}>
                                            <div className="axis-field">
                                                <span aria-hidden="true">{axis.toLowerCase()}</span>
                                                <NumberField
                                                    value={animation.keys[active].scale[index]}
                                                    step={0.01}
                                                    precision={3}
                                                    disabled={entity.locked}
                                                    aria-label={`当前关键帧比例 ${axis}`}
                                                    onCommit={(value) => session.setScaleKeyAxis(active, index as 0 | 1 | 2, value)}
                                                />
                                            </div>
                                        </Col>
                                    ))}
                                </Row>
                            </div>
                            <EasingEditor
                                value={animation.keys[active].easing}
                                disabled={entity.locked}
                                onChange={(value) =>
                                    session.change(() => {
                                        animation.keys[active].easing = value;
                                    }, false)
                                }
                            />
                        </>
                    ) : (
                        <span className="muted small">选择关键帧修改三轴比例；播放头处可添加新帧。</span>
                    )}
                    <span className="muted small">属性页与缩放手柄会整体调整缩放曲线，保留时间与缓动。</span>
                    <Button size="small" danger disabled={entity.locked} onClick={() => session.clearScaleAnimation()}>
                        冻结当前缩放
                    </Button>
                </>
            ) : (
                <p className="muted small">尚无缩放动画；在不同时间记录比例，再选择关键帧修改。</p>
            )}
        </div>
    );
}
