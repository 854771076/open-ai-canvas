import { useState } from "react";
import { Button, Divider, InputNumber, Select } from "antd";
import { createPrevisCameraMove, buildPrevisCameraRecipeMoves } from "@/lib/canvas/previs/previs-camera-moves";
import { PREVIS_CAMERA_TECHNIQUES, PREVIS_CAMERA_RECIPES, PREVIS_CAMERA_FOLLOW_SIDES, PREVIS_CAMERA_FOLLOW_SHOT_SIZES, PREVIS_CAMERA_MAX_MOVES, describePrevisCameraMove } from "@/lib/canvas/previs/previs-camera-techniques";
import type { PrevisCameraTechnique, PrevisCameraMoveParams, PrevisCameraMoveSegment, PrevisPathEasing } from "@/types/previs";
import type { Entity } from "@director/core/model.ts";
import { session } from "@director/state/editor-session.ts";
import { useEditorStore } from "@director/state/editor-store.ts";
import { useProject } from "@director/state/use-editor.ts";
import { notifyError } from "@director/shared/ui/feedback.ts";

export function WorldCameraMovesPanel({ camera, subjectId, onCommit }: { camera: Entity; subjectId?: string; onCommit: () => void }) {
    const project = useProject();
    const clock = useEditorStore((state) => state.time);
    const [technique, setTechnique] = useState<PrevisCameraTechnique>("push_in");
    const [params, setParams] = useState<PrevisCameraMoveParams>({});
    const [duration, setDuration] = useState<number | null>(null);
    const [start, setStart] = useState<number | null>(null);
    const [easing, setEasing] = useState<PrevisPathEasing>("smooth");
    const [editing, setEditing] = useState<string>();
    const [recipeId, setRecipe] = useState<string>();
    const [subjectOverride, setSubjectOverride] = useState<string | null>();
    const moves = camera.camera?.worldMoves ?? [];
    const info = PREVIS_CAMERA_TECHNIQUES.find((item) => item.id === technique)!;
    const at = Math.max(0, Math.min(start ?? clock, project.duration - 0.1));
    const remaining = project.duration - at;
    const subjects = project.entities.filter((item) => !item.camera && !item.light && !item.handBinding && item.kind !== "crowd");
    const selectedSubject = subjects.find((item) => item.id === (subjectOverride === undefined ? subjectId : subjectOverride));
    const commit = (next: PrevisCameraMoveSegment[]) => {
        if (camera.locked) return;
        if (next.length > PREVIS_CAMERA_MAX_MOVES) {
            notifyError("每台摄影机最多 24 段世界运镜");
            return;
        }
        session.selectEntity(camera.id);
        session.setCameraField({ worldMoves: next.length ? next : undefined });
        onCommit();
    };
    const add = () => {
        if (editing && !moves.some((move) => move.id === editing)) {
            notifyError("此运镜片段已被修改或删除，请重新选择");
            return;
        }
        const move = createPrevisCameraMove({ technique, start: at, duration: duration ?? Math.min(info.duration ?? remaining, 60), easing, params, subjectId: info.subject === "none" ? undefined : selectedSubject?.id }, project.duration);
        move.start = Math.min(move.start, project.duration - 0.1);
        move.duration = Math.min(move.duration, project.duration - move.start);
        if (editing) move.id = editing;
        commit(editing ? moves.map((item) => (item.id === editing ? move : item)) : [...moves, move]);
    };
    return (
        <section className="stack" aria-label="世界运镜轨道">
            <Divider>世界手法与配方</Divider>
            <p className="muted small">叠加在基础机位与原生路径之后；跟拍手法可选择主体，预览和导出共用同一求值。</p>
            <label className="field-row">
                <span className="field-row__label">运镜手法</span>
                <Select
                    size="small"
                    aria-label="世界运镜手法"
                    showSearch
                    optionFilterProp="label"
                    value={technique}
                    options={PREVIS_CAMERA_TECHNIQUES.map((item) => ({ value: item.id, label: item.label }))}
                    onChange={(value) => {
                        setTechnique(value);
                        setParams({});
                        setEditing(undefined);
                    }}
                />
            </label>
            <p className="muted small">{info.hint}</p>
            {info.subject !== "none" ? (
                <label className="field-row">
                    <span className="field-row__label">运镜主体</span>
                    <Select size="small" allowClear aria-label="世界运镜主体" value={selectedSubject?.id} options={subjects.map((item) => ({ value: item.id, label: item.name }))} onChange={(value) => setSubjectOverride(value ?? null)} />
                </label>
            ) : null}
            {info.params.map((spec) => (
                <label className="field-row" key={spec.key}>
                    <span className="field-row__label">
                        {spec.label}
                        {spec.kind === "number" ? ` ${spec.unit}` : ""}
                    </span>
                    {spec.kind === "number" ? (
                        <InputNumber
                            size="small"
                            aria-label={`世界运镜${spec.label}`}
                            min={spec.min}
                            max={spec.max}
                            step={spec.step}
                            value={params[spec.key] ?? null}
                            placeholder={spec.defaultValue === undefined ? (spec.autoHint ?? "自动") : String(spec.defaultValue)}
                            onChange={(value) =>
                                setParams((current) => {
                                    const next = { ...current };
                                    if (value === null) delete next[spec.key];
                                    else next[spec.key] = value;
                                    return next;
                                })
                            }
                        />
                    ) : spec.kind === "side" ? (
                        <Select
                            size="small"
                            aria-label="世界跟拍方位"
                            value={params.side ?? "behind"}
                            options={PREVIS_CAMERA_FOLLOW_SIDES.map((item) => ({ value: item.value, label: item.label }))}
                            onChange={(side) => setParams((current) => ({ ...current, side }))}
                        />
                    ) : (
                        <Select
                            size="small"
                            allowClear
                            aria-label="世界跟拍景别"
                            value={params.shotSize}
                            options={PREVIS_CAMERA_FOLLOW_SHOT_SIZES.map((item) => ({ value: item.value, label: item.label }))}
                            onChange={(shotSize) =>
                                setParams((current) => {
                                    const next = { ...current };
                                    if (shotSize === undefined) delete next.shotSize;
                                    else next.shotSize = shotSize;
                                    return next;
                                })
                            }
                        />
                    )}
                </label>
            ))}
            <label className="field-row">
                <span className="field-row__label">开始秒数</span>
                <InputNumber size="small" aria-label="世界运镜开始秒数" min={0} max={Math.max(0, project.duration - 0.1)} value={start} placeholder={`播放头 ${clock.toFixed(2)}`} onChange={setStart} />
            </label>
            <label className="field-row">
                <span className="field-row__label">用时秒数</span>
                <InputNumber size="small" aria-label="世界运镜用时秒数" min={0.1} max={Math.min(60, remaining)} value={duration} placeholder={String(Math.min(info.duration ?? remaining, remaining))} onChange={setDuration} />
            </label>
            <label className="field-row">
                <span className="field-row__label">运动规律</span>
                <Select
                    size="small"
                    aria-label="世界运镜运动规律"
                    value={easing}
                    options={[
                        { value: "linear", label: "匀速" },
                        { value: "smooth", label: "缓入缓出" },
                        { value: "ease_in", label: "加速" },
                        { value: "ease_out", label: "减速" },
                    ]}
                    onChange={setEasing}
                />
            </label>
            <Button size="small" type="primary" disabled={camera.locked || project.duration < 0.1 || (info.subject === "required" && !selectedSubject)} onClick={add}>
                {editing ? "更新世界运镜" : "添加世界运镜"}
            </Button>
            {editing ? (
                <Button
                    size="small"
                    onClick={() => {
                        setEditing(undefined);
                        setStart(null);
                        setDuration(null);
                    }}
                >
                    结束片段编辑
                </Button>
            ) : null}
            <label className="field-row">
                <span className="field-row__label">组合配方</span>
                <Select size="small" showSearch optionFilterProp="label" aria-label="世界运镜配方" placeholder="选择组合运镜" value={recipeId} options={PREVIS_CAMERA_RECIPES.map((item) => ({ value: item.id, label: item.label }))} onChange={setRecipe} />
            </label>
            <Button
                size="small"
                disabled={camera.locked || Math.min(duration ?? remaining, remaining, 60) < 1 || !recipeId || (PREVIS_CAMERA_RECIPES.find((item) => item.id === recipeId)?.subject === "required" && !selectedSubject)}
                title="组合配方至少需要 1 秒"
                onClick={() => {
                    const recipe = PREVIS_CAMERA_RECIPES.find((item) => item.id === recipeId);
                    if (!recipe) return;
                    const built = buildPrevisCameraRecipeMoves(recipe, { start: at, duration: Math.min(duration ?? remaining, remaining, 60), subjectId: selectedSubject?.id, shotDuration: project.duration });
                    commit([...moves, ...built]);
                }}
            >
                添加组合配方
            </Button>
            {moves.map((move) => (
                <div className="stack" key={move.id}>
                    <span className="small">{describePrevisCameraMove(move)}</span>
                    <div className="field-row">
                        <Button
                            size="small"
                            onClick={() => {
                                setEditing(move.id);
                                setTechnique(move.technique);
                                setParams(move.params ?? {});
                                setStart(move.start);
                                setDuration(move.duration);
                                setEasing(move.easing ?? "smooth");
                                setSubjectOverride(move.subjectId ?? null);
                                session.seek(move.start);
                            }}
                        >
                            编辑片段
                        </Button>
                        <Button size="small" disabled={camera.locked} onClick={() => commit(moves.filter((item) => item.id !== move.id))}>
                            删除片段
                        </Button>
                    </div>
                </div>
            ))}
        </section>
    );
}
