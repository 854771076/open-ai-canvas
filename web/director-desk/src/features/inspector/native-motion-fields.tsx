import { Select, Switch } from "antd";
import type { Clip } from "@director/core/model.ts";
import { NumberField } from "@director/shared/ui/number-field.tsx";
import { session } from "@director/state/editor-session.ts";
import { nativeAnimationLabel } from "@director/core/resources/native-animation.ts";

/** 源动画参数与片段范围分开编辑，避免把循环周期误当成时间线结束位置。 */
export function NativeMotionFields({ clip, disabled }: { clip: Clip; disabled: boolean }) {
    if (clip.action !== "native" || !clip.native) return null;
    const data = clip.native;
    return (
        <div className="stack">
            <span className="muted small">文件动画：{nativeAnimationLabel(data)}</span>
            <div className="field-row">
                <span className="field-row__label">起播等待 / 秒</span>
                <NumberField
                    value={Math.max(0, ((data.delay ?? 0) - (clip.offset ?? 0)) / clip.speed)}
                    min={0}
                    step={0.1}
                    precision={3}
                    disabled={disabled}
                    aria-label="文件动画起播等待"
                    onCommit={(value) =>
                        session.change(() => {
                            data.delay = (clip.offset ?? 0) + value * clip.speed;
                        }, false)
                    }
                />
            </div>
            <div className="field-row">
                <span className="field-row__label">循环播放</span>
                <Switch
                    size="small"
                    checked={data.loop}
                    disabled={disabled}
                    aria-label="文件动画循环播放"
                    onChange={(value) =>
                        session.change(() => {
                            data.loop = value;
                            if (!value) delete data.loopDuration;
                        }, false)
                    }
                />
            </div>
            {data.loop ? (
                <>
                    <div className="field-row">
                        <span className="field-row__label">循环周期 / 源秒</span>
                        <NumberField
                            value={data.loopDuration ?? 0}
                            min={0}
                            step={0.1}
                            precision={3}
                            disabled={disabled}
                            aria-label="文件动画循环周期"
                            onCommit={(value) =>
                                session.change(() => {
                                    if (value === 0) delete data.loopDuration;
                                    else data.loopDuration = value;
                                }, false)
                            }
                        />
                    </div>
                    <span className="muted small">0 使用文件原时长；自定义周期按源动画秒计算，播放倍率会影响实际循环用时。</span>
                </>
            ) : (
                <div className="field-row">
                    <span className="field-row__label">播放结束</span>
                    <Select
                        size="small"
                        value={data.completion ?? "hold"}
                        disabled={disabled}
                        aria-label="文件动画结束行为"
                        options={[
                            { value: "hold", label: "保持末姿态" },
                            { value: "reset", label: "回到初始姿态" },
                        ]}
                        onChange={(value) =>
                            session.change(() => {
                                if (value === "reset") data.completion = "reset";
                                else delete data.completion;
                            }, false)
                        }
                    />
                </div>
            )}
        </div>
    );
}
