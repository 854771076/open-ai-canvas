import { Button, Select } from "antd";
import type { Entity, Vec3 } from "@director/core/model.ts";
import { cameraUpRotationAt } from "@director/core/animation/camera-up.ts";
import { NumberField } from "@director/shared/ui/number-field.tsx";
import { session } from "@director/state/editor-session.ts";
import { useEditorStore } from "@director/state/editor-store.ts";

/** 取景旋转只控制目标取景的上方向；位置路径和世界运镜仍各自独立编辑。 */
export function CameraUpFields({ entity }: { entity: Entity }) {
    const time = useEditorStore((state) => state.time);
    const selectedKey = useEditorStore((state) => state.selectedCameraUpKey);
    const selectedId = selectedKey?.entityId === entity.id ? selectedKey.id : undefined;
    const camera = entity.camera!;
    const track = camera.upRotation ?? { keys: [] };
    const key = track.keys.find((item) => item.id === selectedId) ?? track.keys[0];
    const rotation = key?.rotation ?? (camera.upRotation ? entity.rotation : [0, 0, 0]);
    const disabled = entity.locked || camera.mode !== "free" || camera.aim !== "target";
    const commit = (run: () => void) => {
        if (!disabled && session.change(run, false)) {
            if (key && camera.upRotation?.keys.some((item) => item.id === key.id)) session.selectCameraUpKey(entity.id, key.id);
            else useEditorStore.getState().patch({ selectedCameraUpKey: null, timelineDeleteGuard: true });
        }
    };
    return (
        <div className="stack" aria-label="机位取景旋转轨道">
            <span>取景倾斜与荷兰角</span>
            <p className="muted small">使用四元数短弧插值，控制看向目标时的画面上方向；不改位置路线。自由机位且看向目标时生效。</p>
            {key ? (
                <Select
                    size="small"
                    aria-label="取景旋转关键帧"
                    disabled={disabled}
                    value={key.id}
                    options={track.keys.map((item) => ({ value: item.id, label: `${item.time.toFixed(3)}秒 · ${item.id}` }))}
                    onChange={(id) => {
                        session.selectCameraUpKey(entity.id, id);
                        const key = track.keys.find((item) => item.id === id);
                        if (key) session.seek(key.time);
                    }}
                />
            ) : (
                <span className="muted small">静态取景</span>
            )}
            <div className="field-pair">
                {(["X", "Y", "Z"] as const).map((axis, index) => (
                    <label key={axis}>
                        {axis}（度）
                        <NumberField
                            aria-label={`取景旋转 ${axis}`}
                            disabled={disabled}
                            value={(rotation[index] * 180) / Math.PI}
                            step={1}
                            precision={2}
                            onCommit={(degrees) =>
                                commit(() => {
                                    const next = [...rotation] as Vec3;
                                    next[index] = (degrees * Math.PI) / 180;
                                    if (key) key.rotation = next;
                                    else entity.rotation = next;
                                    camera.upRotation = track;
                                })
                            }
                        />
                    </label>
                ))}
            </div>
            {key ? (
                <>
                    <label>
                        关键帧时间（秒）
                        <NumberField
                            aria-label="取景关键帧时间"
                            disabled={disabled}
                            value={key.time}
                            min={0}
                            step={1 / session.project.fps}
                            precision={3}
                            onCommit={(value) =>
                                commit(() => {
                                    key.time = value;
                                    track.keys.sort((a, b) => a.time - b.time);
                                })
                            }
                        />
                    </label>
                    <label>
                        到下一帧的缓动
                        <Select
                            size="small"
                            aria-label="取景关键帧缓动"
                            disabled={disabled}
                            value={key.easing ?? "linear"}
                            options={[
                                { value: "linear", label: "匀速" },
                                { value: "smooth", label: "缓入缓出" },
                                { value: "step", label: "保持后跳变" },
                            ]}
                            onChange={(value) =>
                                commit(() => {
                                    key.easing = value;
                                })
                            }
                        />
                    </label>
                </>
            ) : null}
            <div className="button-row">
                <Button
                    size="small"
                    disabled={disabled || track.keys.length >= 4096}
                    onClick={() => {
                        const at = Math.round(time * session.project.fps) / session.project.fps;
                        const existing = track.keys.find((item) => Math.abs(item.time - at) < 1e-7);
                        if (existing) {
                            session.selectCameraUpKey(entity.id, existing.id);
                            return;
                        }
                        const id = crypto.randomUUID();
                        const current = cameraUpRotationAt(track, at, camera.upRotation ? entity.rotation : [0, 0, 0]);
                        commit(() => {
                            track.keys.push({ id, time: at, rotation: [...current], easing: "linear" });
                            track.keys.sort((a, b) => a.time - b.time);
                            camera.upRotation = track;
                        });
                        session.selectCameraUpKey(entity.id, id);
                    }}
                >
                    在播放头添加取景帧
                </Button>
                {key ? (
                    <Button
                        size="small"
                        danger
                        disabled={disabled}
                        onClick={() => {
                            session.selectCameraUpKey(entity.id, key.id);
                            session.removeSelectedCameraUpKey();
                        }}
                    >
                        删除取景帧
                    </Button>
                ) : null}
                {track.keys.length ? (
                    <Button
                        size="small"
                        disabled={disabled}
                        onClick={() =>
                            commit(() => {
                                entity.rotation = [...cameraUpRotationAt(track, time, entity.rotation)];
                                camera.upRotation = { keys: [] };
                            })
                        }
                    >
                        冻结当前取景旋转
                    </Button>
                ) : null}
            </div>
        </div>
    );
}
