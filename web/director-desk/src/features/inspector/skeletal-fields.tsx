import { useEffect, useState } from "react";
import { Button, Select, Row, Col } from "antd";
import { Euler, Quaternion, MathUtils } from "three";
import type { Entity } from "@director/core/model.ts";
import type { BoneQuaternion } from "@director/core/resources/skeletal-animation.ts";
import { previsBoneLabel } from "@/lib/canvas/previs/previs-scene";
import { session } from "@director/state/editor-session.ts";
import { useEditorStore } from "@director/state/editor-store.ts";
import { NumberField } from "@director/shared/ui/number-field.tsx";
import { EasingEditor } from "./easing-editor.tsx";
import { actorSkeletalAnimation } from "@director/core/world/actor-model.ts";

/** 直接编辑真实文件骨骼，显示角度仅用于输入，不重写未编辑的原始四元数。 */
export function SkeletalFields({ entity }: { entity: Entity }) {
    const [boneId, setBoneId] = useState(""),
        [keyId, setKeyId] = useState("");
    const time = useEditorStore((state) => state.time);
    const boneLabel = entity.worldActor ? "规范骨骼" : "文件骨骼";
    const selection = useEditorStore((state) => state.skeletalSelection);
    useEffect(() => {
        if (selection?.entityId !== entity.id) return;
        setBoneId(selection.boneId);
        setKeyId(selection.keyId ?? "");
        useEditorStore.getState().patch({ skeletalSelection: null });
    }, [selection, entity.id]);
    const tracks = actorSkeletalAnimation(entity)!.tracks;
    const track = tracks.find((item) => item.id === boneId) ?? tracks[0];
    const key = track.keys.find((item) => item.id === keyId);
    const node = session.engineOrNull?.models.get(entity.id)?.getObjectByName(track.name);
    const sample = (): BoneQuaternion => (node ? (node.quaternion.toArray() as BoneQuaternion) : (track.override ?? [0, 0, 0, 1]));
    const angles = new Euler().setFromQuaternion(new Quaternion(...(key?.rotation ?? sample())));
    const disabled = entity.locked || !node;
    const rotation = (axis: number, value: number) => {
        const next = [angles.x, angles.y, angles.z];
        next[axis] = MathUtils.degToRad(value);
        const quaternion = new Quaternion().setFromEuler(new Euler(next[0], next[1], next[2])).toArray() as BoneQuaternion;
        let created = "";
        session.change(() => {
            if (key) key.rotation = quaternion;
            else if (track.keys.length) {
                const existing = track.keys.find((item) => Math.abs(item.time - time) < 1e-7);
                if (existing) existing.rotation = quaternion;
                else {
                    created = crypto.randomUUID();
                    track.keys.push({ id: created, time, rotation: quaternion });
                    track.keys.sort((a, b) => a.time - b.time);
                }
            } else track.override = quaternion;
        }, false);
        if (created) setKeyId(created);
    };
    return (
        <div className="stack">
            <span className="muted small">{entity.worldActor ? "规范骨骼" : "文件骨骼"} · 局部绝对旋转</span>
            <Select
                size="small"
                aria-label={boneLabel}
                showSearch={{ optionFilterProp: "label" }}
                value={track.id}
                options={tracks.map((item) => ({ value: item.id, label: item.name === item.id ? previsBoneLabel(item.id) : `${previsBoneLabel(item.id)} · ${item.name}` }))}
                onChange={(id) => {
                    setBoneId(id);
                    setKeyId("");
                }}
            />
            <span className="muted small">源节点：{track.name}</span>
            <Select
                size="small"
                aria-label={`${boneLabel}关键帧`}
                value={key?.id ?? ""}
                options={[{ value: "", label: track.keys.length ? "当前播放头（修改即录帧）" : "当前播放头／静态覆盖" }, ...track.keys.map((item) => ({ value: item.id, label: `${item.time.toFixed(3)} 秒` }))]}
                onChange={(id) => {
                    setKeyId(id);
                    const key = track.keys.find((item) => item.id === id);
                    if (key) session.seek(key.time);
                }}
            />
            <span className="muted small">局部旋转 / 度</span>
            <Row gutter={6}>
                {[angles.x, angles.y, angles.z].map((value, axis) => (
                    <Col span={8} key={axis}>
                        <div className="axis-field">
                            <span aria-hidden="true">{"xyz"[axis]}</span>
                            <NumberField aria-label={`${boneLabel}旋转${"XYZ"[axis]}`} value={MathUtils.radToDeg(value)} step={1} precision={2} disabled={disabled} onCommit={(value) => rotation(axis, value)} />
                        </div>
                    </Col>
                ))}
            </Row>
            {key ? (
                <>
                    <span className="muted small">关键帧时间 / 秒</span>
                    <NumberField
                        aria-label={`${boneLabel}帧时间`}
                        value={key.time}
                        min={0}
                        max={session.project.duration}
                        step={1 / session.project.fps}
                        precision={3}
                        disabled={disabled}
                        onCommit={(value) =>
                            session.change(() => {
                                key.time = value;
                                track.keys.sort((a, b) => a.time - b.time);
                            }, false)
                        }
                    />
                    <EasingEditor
                        value={key.easing ?? "linear"}
                        disabled={disabled}
                        onChange={(value) =>
                            session.change(() => {
                                key.easing = value;
                            }, false)
                        }
                    />
                </>
            ) : null}
            <div className="button-row">
                <Button
                    size="small"
                    disabled={disabled}
                    onClick={() => {
                        const rotation = sample();
                        let id = "";
                        session.change(() => {
                            const existing = track.keys.find((item) => Math.abs(item.time - time) < 1e-7);
                            id = existing?.id ?? crypto.randomUUID();
                            if (existing) existing.rotation = rotation;
                            else track.keys.push({ id, time, rotation });
                            track.keys.sort((a, b) => a.time - b.time);
                        }, false);
                        setKeyId(id);
                    }}
                >
                    录入骨骼关键帧
                </Button>
                <Button
                    size="small"
                    disabled={disabled || !key}
                    onClick={() => {
                        session.change(() => {
                            track.keys = track.keys.filter((item) => item.id !== key!.id);
                        }, false);
                        setKeyId("");
                    }}
                >
                    删除所选骨骼帧
                </Button>
            </div>
            <div className="button-row">
                <Button
                    size="small"
                    disabled={disabled || !track.keys.length}
                    onClick={() => {
                        const rotation = sample();
                        session.change(() => {
                            track.override = rotation;
                            track.keys = [];
                        }, false);
                        setKeyId("");
                    }}
                >
                    冻结当前骨骼
                </Button>
                <Button
                    size="small"
                    disabled={disabled || !track.override}
                    onClick={() =>
                        session.change(() => {
                            delete track.override;
                        }, false)
                    }
                >
                    清除骨骼覆盖
                </Button>
            </div>
            <p className="muted small">关键帧优先于静态覆盖和文件动作。清除覆盖保留关键帧；冻结会将当前姿态替换为静态覆盖。修改可撤销。</p>
        </div>
    );
}
