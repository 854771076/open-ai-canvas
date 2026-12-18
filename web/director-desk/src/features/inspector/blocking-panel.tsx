import { Button, Input, Select } from "antd";
import { useState } from "react";
import { session } from "@director/state/editor-session.ts";
import { useProject } from "@director/state/use-editor.ts";
import { useEditorStore } from "@director/state/editor-store.ts";
import { NumberField } from "@director/shared/ui/number-field.tsx";
import type { Vec3 } from "@director/core/model.ts";

export function BlockingPanel() {
    const project = useProject();
    const mode = useEditorStore((state) => state.blockingMode);
    const selection = useEditorStore((state) => state.blockingSelection);
    const busy = useEditorStore((state) => state.busy || Boolean(state.pathDraft));
    const [pointIndex, setPointIndex] = useState(0);
    const [targetId, setTargetId] = useState<string>();
    const [duration, setDuration] = useState(3);
    const markers = project.blocking?.markers ?? [],
        paths = project.blocking?.paths ?? [];
    const marker = selection?.kind === "marker" ? markers.find((item) => item.id === selection.id) : undefined;
    const path = selection?.kind === "path" ? paths.find((item) => item.id === selection.id) : undefined;
    const index = path ? Math.min(pointIndex, path.points.length - 1) : 0;
    const position = marker?.position ?? path?.points[index];
    const targets = project.entities.filter((item) => !item.locked && !item.light && !item.handBinding && ["actor", "prop", "camera"].includes(item.kind) && (!item.camera || item.camera.mode === "free"));
    return (
        <div className="stack" aria-label="空间标记与参考轨迹">
            <div className="inline">
                <Button size="small" disabled={busy || markers.length >= 64} aria-pressed={mode === "marker"} onClick={() => session.setBlockingMode(mode === "marker" ? null : "marker")}>
                    点击放标记
                </Button>
                <Button size="small" disabled={busy || paths.length >= 32} aria-pressed={mode === "path"} onClick={() => session.setBlockingMode(mode === "path" ? null : "path")}>
                    画参考轨迹
                </Button>
            </div>
            {mode ? (
                <Button size="small" onClick={() => session.setBlockingMode(null)}>
                    结束参考绘制
                </Button>
            ) : null}
            <p className="muted small">
                {mode === "marker" ? "在导演视角点击地面放置标记，可连续添加；Esc 结束。" : mode === "path" ? "在导演视角按住左键画参考线，松开完成一条；Esc 取消当前笔画。" : "标记与参考线供空间调度使用，不进入节目画面；画线本身不会移动对象。"}
            </p>
            <label>
                标记点 <Select size="small" aria-label="选择空间标记" placeholder="暂无选择" value={marker?.id} options={markers.map((item) => ({ value: item.id, label: item.label }))} onChange={(id) => session.selectBlocking({ kind: "marker", id })} />
            </label>
            <label>
                参考轨迹{" "}
                <Select
                    size="small"
                    aria-label="选择参考轨迹"
                    placeholder="暂无选择"
                    value={path?.id}
                    options={paths.map((item) => ({ value: item.id, label: item.label }))}
                    onChange={(id) => {
                        setPointIndex(0);
                        session.selectBlocking({ kind: "path", id });
                    }}
                />
            </label>
            {marker || path ? (
                <>
                    <label>
                        名称{" "}
                        <Input
                            size="small"
                            aria-label="空间参考名称"
                            key={(marker ?? path)!.id + (marker ?? path)!.label}
                            defaultValue={(marker ?? path)!.label}
                            onBlur={(event) => session.editBlocking(marker ? { type: "marker_update", id: marker.id, label: event.target.value } : { type: "path_update", id: path!.id, label: event.target.value })}
                            onPressEnter={(event) => event.currentTarget.blur()}
                        />
                    </label>
                    {path ? <Select size="small" aria-label="参考轨迹途经点" value={index} options={path.points.map((_, i) => ({ value: i, label: `途经点 ${i + 1}` }))} onChange={setPointIndex} /> : null}
                    {position ? (
                        <div className="field-pair">
                            {(["X", "Y", "Z"] as const).map((axis, i) => (
                                <label key={axis}>
                                    {axis}
                                    <NumberField
                                        aria-label={`空间参考 ${axis}`}
                                        value={position[i]}
                                        min={-100000}
                                        max={100000}
                                        step={0.1}
                                        precision={2}
                                        onCommit={(value) => {
                                            const next = [...position] as Vec3;
                                            next[i] = value;
                                            session.editBlocking(marker ? { type: "marker_update", id: marker.id, position: next } : { type: "path_update", id: path!.id, points: path!.points.map((point, j) => (j === index ? next : point)) });
                                        }}
                                    />
                                </label>
                            ))}
                        </div>
                    ) : null}
                    {path ? (
                        <>
                            <div className="inline">
                                <Button
                                    size="small"
                                    disabled={path.points.length >= 64}
                                    onClick={() => session.editBlocking({ type: "path_update", id: path.id, points: [...path.points, [path.points.at(-1)![0] + 1, path.points.at(-1)![1], path.points.at(-1)![2]]] })}
                                >
                                    增加途经点
                                </Button>
                                <Button size="small" disabled={path.points.length <= 2} onClick={() => session.editBlocking({ type: "path_update", id: path.id, points: path.points.filter((_, i) => i !== index) })}>
                                    删除途经点
                                </Button>
                            </div>
                            <label>
                                应用到对象 <Select size="small" aria-label="参考轨迹目标对象" value={targetId} options={targets.map((item) => ({ value: item.id, label: item.name }))} onChange={setTargetId} />
                            </label>
                            <label>
                                运动时长（秒）
                                <NumberField aria-label="参考轨迹运动时长" value={Math.min(duration, project.duration)} min={1 / project.fps} max={project.duration} step={0.1} precision={2} onCommit={setDuration} />
                            </label>
                            <Button
                                size="small"
                                disabled={!targets.some((item) => item.id === targetId) || busy}
                                onClick={() => session.editBlocking({ type: "path_apply", id: path.id, entityId: targetId!, duration: Math.min(duration, project.duration) })}
                            >
                                应用为对象运动
                            </Button>
                            <span className="muted small">从0秒起按距离分配时间，保留动作片段；对象运动与参考线随后独立编辑。</span>
                        </>
                    ) : null}
                    <Button size="small" danger onClick={() => session.editBlocking(marker ? { type: "marker_remove", id: marker.id } : { type: "path_remove", id: path!.id })}>
                        删除当前空间参考
                    </Button>
                </>
            ) : null}
        </div>
    );
}
