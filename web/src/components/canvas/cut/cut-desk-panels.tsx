import { useState } from "react";
import { Button, Checkbox, Input, InputNumber, Segmented, Slider } from "antd";
import { Captions, Download, Film, Music2, Plus, Sparkles, Trash2, Upload, Volume2, X } from "lucide-react";
import { cutTimecode, type CutCue, type CutFps, type CutResolution } from "@/lib/cut/cut-document";
import { CUT_GRADE_PRESETS, NEUTRAL_CUT_GRADE } from "@/lib/cut/cut-grade";
import { CUT_CAPTION_STYLES, CUT_CAPTION_FONT_SCALE_MAX, CUT_CAPTION_FONT_SCALE_MIN, DEFAULT_CUT_CAPTION_STYLE, cutCaptionStyleWithOverride } from "@/lib/cut/cut-caption";
import { CUT_TRANSITION_PRESETS, cutTransitionLabel, type CutTransition } from "@/lib/cut/cut-transition";
import type { CanvasCutDocument } from "@/lib/canvas/canvas-cut";
import type { CanvasColorGrade } from "@/lib/canvas/canvas-color-grade";
import type { CutRenderOptions } from "@/lib/canvas-clip/render";
import type { CutAsset } from "@/lib/cut/cut-document";

export type Job = { label: string; percent?: number; kind: "export" | "captions" | "audio" };
export const durationLabel = (ms: number) => cutTimecode(ms);

/** 预览、文字导出和编码共用一套参数；缺省分辨率/帧率也由这里明确。 */
export function cutStyle(doc: CanvasCutDocument): CutRenderOptions {
    return {
        fps: doc.fps ?? 30,
        resolution: doc.resolution ?? "1080p",
        captionStyle: cutCaptionStyleWithOverride(doc.captionStyle, doc.captionStyleOverride),
        bilingualSubtitles: doc.bilingualSubtitles,
        grade: doc.grade,
        texts: doc.cut.texts,
        transitions: doc.transitions,
    };
}

export function SourceRow({ asset, selected, select, add, remove, busy }: { asset: CutAsset; selected: boolean; select: () => void; add: () => void; remove: () => void; busy: boolean }) {
    return (
        <div className="cut-source" data-selected={selected}>
            <button type="button" className="flex min-w-0 items-center gap-2 text-left" title={asset.name} aria-label={`选择素材 ${asset.name}`} onClick={select}>
                <Film className="size-4 shrink-0 opacity-60" />
                <span className="min-w-0 flex-1 truncate text-xs">{asset.name}</span>
            </button>
            <div className="cut-fields">
                <span className="cut-muted flex-1">{asset.kind === "image" ? "图片" : asset.stem === "vocals" ? "人声" : asset.stem === "instrumental" ? "伴奏" : durationLabel(asset.durationMs)}</span>
                {asset.kind === "video" && (
                    <button type="button" className="cut-icon-button" title="添加到主轨末尾" aria-label={`添加 ${asset.name} 到主轨`} disabled={busy} onClick={add}>
                        <Plus className="size-3.5" />
                    </button>
                )}
                {asset.origin === "file" && (
                    <button type="button" className="cut-icon-button" title="移除导入素材" aria-label={`移除素材 ${asset.name}`} disabled={busy} onClick={remove}>
                        <Trash2 className="size-3.5" />
                    </button>
                )}
            </div>
        </div>
    );
}

export function FormatBar({ doc, editing, disabled, change }: { doc: CanvasCutDocument; editing: boolean; disabled: boolean; change: (value: CanvasCutDocument) => void }) {
    return (
        <div className="cut-settings-row text-xs">
            <span className="cut-muted">成片</span>
            <Segmented
                size="small"
                value={doc.resolution ?? "1080p"}
                disabled={disabled || !editing}
                options={["1080p", "720p"].map((value) => ({ value, label: value }))}
                onChange={(resolution) => change({ ...doc, resolution: resolution as CutResolution })}
                aria-label="分辨率"
            />
            <Segmented size="small" value={doc.fps ?? 30} disabled={disabled || !editing} options={[24, 30, 60].map((value) => ({ value, label: `${value} fps` }))} onChange={(fps) => change({ ...doc, fps: fps as CutFps })} aria-label="帧率" />
        </div>
    );
}

export function AudioSettings({
    doc,
    editing,
    disabled,
    change,
    onMusic,
    onSeek,
}: {
    doc: CanvasCutDocument;
    editing: boolean;
    disabled: boolean;
    change: (value: CanvasCutDocument) => void;
    onMusic: (asset: CutAsset) => void;
    onSeek: (ms: number) => void;
}) {
    const audio = doc.sources.filter((asset) => asset.kind === "audio");
    const layers = doc.cut.audioLayers ?? [];
    return (
        <div className="cut-section">
            <label className="cut-field">
                <Music2 className="size-3.5" />
                配乐
                <select
                    className="cut-select h-[30px] min-w-0 flex-1"
                    value={doc.cut.music?.asset.id ?? ""}
                    disabled={disabled || !editing}
                    onChange={(event) => {
                        const asset = audio.find((item) => item.id === event.target.value);
                        if (asset) onMusic(asset);
                    }}
                >
                    <option value="">无</option>
                    {audio.map((item) => (
                        <option key={item.id} value={item.id}>
                            {item.name}
                        </option>
                    ))}
                </select>
            </label>
            {doc.cut.music && (
                <label className="cut-field">
                    配乐音量
                    <Slider className="min-w-0 flex-1" min={0} max={1} step={0.05} value={doc.cut.music.volume} disabled={disabled || !editing} onChange={(volume) => change({ ...doc, cut: { ...doc.cut, music: { ...doc.cut.music!, volume } } })} />
                </label>
            )}
            {!!layers.length && <h3 className="cut-heading">附加音轨</h3>}
            {layers.map((layer) => (
                <div key={layer.id} className="cut-fields">
                    <button type="button" className="cut-option min-w-0 flex-1 truncate" title={layer.asset.name} onClick={() => onSeek(layer.startMs)}>
                        {layer.asset.name}
                    </button>
                    <Slider
                        className="w-[75px] min-w-0"
                        min={0}
                        max={1}
                        step={0.05}
                        value={layer.volume}
                        disabled={disabled || !editing}
                        aria-label={`音轨音量 ${layer.asset.name}`}
                        onChange={(volume) => change({ ...doc, cut: { ...doc.cut, audioLayers: layers.map((item) => (item.id === layer.id ? { ...item, volume } : item)) } })}
                    />
                    <button
                        type="button"
                        className="cut-icon-button"
                        aria-label={`移除附加音轨 ${layer.asset.name}`}
                        disabled={disabled || !editing}
                        onClick={() => change({ ...doc, cut: { ...doc.cut, audioLayers: layers.filter((item) => item.id !== layer.id) } })}
                    >
                        <Trash2 className="size-3.5" />
                    </button>
                </div>
            ))}
            <span className="cut-muted">分轨、混音和闪避与成片共用；右侧可试听混音。</span>
        </div>
    );
}

export function SoundRow({
    doc,
    embedded,
    selected,
    onStems,
    onAttach,
}: {
    doc: CanvasCutDocument;
    embedded: { id: string; audio: Blob; durationMs: number; asset: CutAsset }[];
    selected: string[];
    onStems: (blob: Blob, name: string) => void;
    onAttach: (blob: Blob, durationMs: number) => void;
}) {
    // 每批试听资源跟随面板生命周期，关闭时不留下 Blob URL。
    const [urls] = useState(() => new Map<string, string>());
    return (
        <div className="cut-section">
            <h3 className="cut-heading">
                <Volume2 className="size-3.5" />
                已分离音轨
            </h3>
            {!embedded.length && <span className="cut-muted">在素材上使用「本机分离」生成人声与伴奏。</span>}
            {embedded.map((item) => {
                let url = urls.get(item.id);
                if (!url) {
                    url = URL.createObjectURL(item.audio);
                    urls.set(item.id, url);
                }
                return (
                    <div key={item.id} className="cut-fields flex-wrap">
                        <audio className="min-w-[135px] flex-1" controls preload="metadata" src={url} aria-label={`分离音轨 ${item.asset.name}`} />
                        <button className="cut-icon-button" type="button" title="导出音轨" aria-label={`导出 ${item.asset.name}`} onClick={() => onStems(item.audio, `${item.asset.name}.wav`)}>
                            <Download className="size-3.5" />
                        </button>
                        <Button size="small" disabled={!selected.length} onClick={() => onAttach(item.audio, item.durationMs)}>
                            送到片段
                        </Button>
                    </div>
                );
            })}
            <span className="cut-muted">送到片段会在片段起点回写音轨并降低原声；也可先加入素材主轨末尾。{doc.output ? "导出的成片保留在画布输出节点。" : ""}</span>
        </div>
    );
}

export function AudioStemChooser({ disabled, selection, onSelect }: { disabled: boolean; selection: CutAsset["stem"] | "both"; onSelect: (value: CutAsset["stem"] | "both") => void }) {
    return (
        <div className="cut-fields" role="group" aria-label="分离类型">
            <Segmented
                size="small"
                disabled={disabled}
                value={selection}
                onChange={(value) => {
                    if (value === "both" || value === "vocals" || value === "instrumental") onSelect(value);
                }}
                options={[
                    { value: "both", label: "人声与伴奏" },
                    { value: "vocals", label: "人声" },
                    { value: "instrumental", label: "伴奏" },
                ]}
            />
        </div>
    );
}

export function SettingsPanel({ doc, editing, disabled, change, onImportLut }: { doc: CanvasCutDocument; editing: boolean; disabled: boolean; change: (value: CanvasCutDocument) => void; onImportLut: (file: File) => void }) {
    const lock = disabled || !editing;
    const grade: CanvasColorGrade = doc.grade ?? NEUTRAL_CUT_GRADE;
    const changeGrade = (next: CanvasColorGrade) => change({ ...doc, grade: next });
    return (
        <>
            <div className="cut-section">
                <FormatBar doc={doc} editing={editing} disabled={disabled} change={change} />
            </div>
            <div className="cut-section">
                <h3 className="cut-heading">色彩</h3>
                <select
                    className="cut-select h-[30px]"
                    aria-label="调色预设"
                    disabled={lock}
                    value={CUT_GRADE_PRESETS.find((item) => Object.entries(item.grade).every(([key, value]) => grade[key as keyof CanvasColorGrade] === value))?.id ?? "custom"}
                    onChange={(event) => changeGrade(CUT_GRADE_PRESETS.find((item) => item.id === event.target.value)?.grade ?? NEUTRAL_CUT_GRADE)}
                >
                    <option value="custom" disabled>
                        自定色彩
                    </option>
                    {CUT_GRADE_PRESETS.map((item) => (
                        <option key={item.id} value={item.id}>
                            {item.label}
                        </option>
                    ))}
                </select>
                {(["brightness", "contrast", "saturate", "hueRotate"] as const).map((field) => {
                    const neutral = NEUTRAL_CUT_GRADE[field];
                    return (
                        <label className="cut-field" key={field}>
                            <span className="w-16 shrink-0">
                                {
                                    [
                                        ["brightness", "亮度"],
                                        ["contrast", "对比度"],
                                        ["saturate", "饱和度"],
                                        ["hueRotate", "色相"],
                                    ].find(([key]) => key === field)![1]
                                }
                            </span>
                            <Slider
                                className="min-w-0 flex-1"
                                aria-label={field}
                                disabled={lock}
                                min={field === "hueRotate" ? -180 : 0}
                                max={field === "hueRotate" ? 180 : 200}
                                value={grade[field]}
                                onChange={(value) => changeGrade({ ...grade, [field]: value })}
                            />
                            <output className="w-7 text-right">{Math.round(grade[field])}</output>
                        </label>
                    );
                })}
                <div className="cut-fields">
                    <label className="cut-button">
                        <Upload className="size-3.5" />
                        选择 LUT
                        <input
                            className="sr-only"
                            type="file"
                            accept=".cube"
                            disabled={lock}
                            aria-label="导入 LUT"
                            onChange={(event) => {
                                const file = event.target.files?.[0];
                                event.target.value = "";
                                if (file) onImportLut(file);
                            }}
                        />
                    </label>
                    {doc.lut && (
                        <>
                            <span className="cut-muted min-w-0 truncate">{doc.lut.name}</span>
                            <button type="button" className="cut-icon-button" aria-label="移除 LUT" disabled={lock} onClick={() => change({ ...doc, lut: null })}>
                                <X className="size-3.5" />
                            </button>
                        </>
                    )}
                </div>
                {doc.lut && <Slider aria-label="LUT 强度" disabled={lock} min={0} max={1} step={0.05} value={doc.lut.intensity ?? 1} onChange={(intensity) => change({ ...doc, lut: { ...doc.lut!, intensity } })} />}
            </div>
            <div className="cut-section">
                <h3 className="cut-heading">
                    <Captions className="size-3.5" />
                    字幕外观
                </h3>
                <select
                    aria-label="字幕预设"
                    className="cut-select h-[30px]"
                    disabled={lock}
                    value={doc.captionStyle ?? DEFAULT_CUT_CAPTION_STYLE.id}
                    onChange={(event) => change({ ...doc, captionStyle: event.target.value, captionStyleOverride: undefined })}
                >
                    {CUT_CAPTION_STYLES.map((item) => (
                        <option key={item.id} value={item.id}>
                            {item.label}
                        </option>
                    ))}
                </select>
                {doc.transitions?.length && <span className="cut-muted">已添加 {doc.transitions.length} 处转场；当前版本导出支持相邻主轨片段。</span>}
                <Checkbox checked={!!doc.bilingualSubtitles} disabled={lock} onChange={(event) => change({ ...doc, bilingualSubtitles: event.target.checked })}>
                    双语字幕
                </Checkbox>
            </div>
        </>
    );
}

export function CaptionPanel({
    doc,
    cues,
    duration,
    editing,
    disabled,
    transcribing,
    onTranscribe,
    onChange,
    onSelect,
    onCaptionStyle,
    onImport,
}: {
    doc: CanvasCutDocument;
    cues: CutCue[];
    duration: number;
    editing: boolean;
    disabled: boolean;
    transcribing: boolean;
    onTranscribe: () => void;
    onChange: (cues: CutCue[]) => void;
    onSelect: (ms: number, id?: string) => void;
    onCaptionStyle: (change: Partial<CanvasCutDocument>) => void;
    onImport: (file: File) => void;
}) {
    const [text, setText] = useState("");
    const [error, setError] = useState("");
    const lock = disabled || !editing;
    const style = cutCaptionStyleWithOverride(doc.captionStyle, doc.captionStyleOverride);
    return (
        <>
            <div className="cut-section">
                <h3 className="cut-heading">
                    <Sparkles className="size-3.5" />
                    离线字幕识别
                </h3>
                <span className="cut-muted">浏览器内使用 Whisper Tiny 英语模型，识别当前时间线的混音。首次需读取约 39 MB 模型，不提交音频到在线语音服务。</span>
                <Button size="small" disabled={!editing || transcribing || !doc.cut.clips.length} onClick={onTranscribe}>
                    识别并生成英语字幕
                </Button>
                <label className="cut-button">
                    <Upload className="size-3.5" />
                    导入 SRT / VTT
                    <input
                        className="sr-only"
                        type="file"
                        accept=".srt,.vtt,text/vtt,application/x-subrip"
                        aria-label="字幕文件"
                        disabled={lock}
                        onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (file) {
                                try {
                                    onImport(file);
                                    setError("");
                                } catch (reason) {
                                    setError(reason instanceof Error ? reason.message : String(reason));
                                }
                            }
                        }}
                    />
                </label>
            </div>
            <div className="cut-section">
                <label className="cut-heading">
                    编辑字幕文字
                    <Input.TextArea
                        aria-label="字幕文字"
                        value={text}
                        disabled={lock}
                        onChange={(event) => {
                            setText(event.target.value);
                            setError("");
                        }}
                        autoSize={{ minRows: 3, maxRows: 5 }}
                    />
                </label>
                <Button
                    size="small"
                    type="primary"
                    disabled={lock || !text.trim()}
                    onClick={() => {
                        try {
                            const lines = text.trim().split("\n"),
                                match = /^(\d+(?:\.\d+)?)\s*[-—→]\s*(\d+(?:\.\d+)?)$/.exec(lines[0]);
                            const start = match ? Math.round(Number(match[1]) * 1000) : 0,
                                end = match ? Math.round(Number(match[2]) * 1000) : Math.min(duration, start + 2000);
                            const body = lines
                                .slice(match ? 1 : 0)
                                .join("\n")
                                .trim();
                            if (!body || end <= start) throw new Error("请填写字幕文字与有效时间段");
                            const cue = { id: crypto.randomUUID(), startMs: start, endMs: end, text: body };
                            onChange([...cues, cue]);
                            onSelect(start, cue.id);
                            setError("");
                        } catch (reason) {
                            setError(reason instanceof Error ? reason.message : String(reason));
                        }
                    }}
                >
                    按时间段添加字幕
                </Button>
                {!!error && (
                    <span role="alert" className="cut-notice">
                        {error}
                    </span>
                )}
            </div>
            <div className="cut-section">
                <h3 className="cut-heading">字幕轨 · {cues.length} 条</h3>
                {cues.map((cue) => (
                    <div key={cue.id} className="cut-fields">
                        <button
                            type="button"
                            className="cut-option min-w-0 flex-1 truncate text-left"
                            onClick={() => {
                                onSelect(cue.startMs, cue.id);
                                setText(`${cue.startMs / 1000} - ${cue.endMs / 1000}\n${cue.text}`);
                            }}
                        >
                            <small>{durationLabel(cue.startMs)}</small> {cue.text}
                        </button>
                        <button type="button" disabled={lock} aria-label={`删除字幕 ${cue.text}`} className="cut-icon-button" onClick={() => onChange(cues.filter((item) => item.id !== cue.id))}>
                            <Trash2 className="size-3.5" />
                        </button>
                    </div>
                ))}
                <label className="cut-field">
                    字幕字号
                    <Slider
                        className="min-w-0 flex-1"
                        aria-label="字幕字号"
                        disabled={lock}
                        min={CUT_CAPTION_FONT_SCALE_MIN}
                        max={CUT_CAPTION_FONT_SCALE_MAX}
                        step={0.25}
                        value={style.fontSizeRatio / DEFAULT_CUT_CAPTION_STYLE.fontSizeRatio}
                        onChange={(value) => onCaptionStyle({ captionStyleOverride: { ...doc.captionStyleOverride, fontSizeRatio: value * DEFAULT_CUT_CAPTION_STYLE.fontSizeRatio } })}
                    />
                </label>
                <label className="cut-field">
                    底部位置
                    <Slider className="min-w-0 flex-1" aria-label="字幕位置" disabled={lock} min={0.5} max={0.97} step={0.01} value={style.bottom} onChange={(bottom) => onCaptionStyle({ captionStyleOverride: { ...doc.captionStyleOverride, bottom } })} />
                </label>
            </div>
        </>
    );
}

export function TransitionEditor({ transitions, clips, disabled, onChange }: { transitions: CutTransition[]; clips: CanvasCutDocument["cut"]["clips"]; disabled: boolean; onChange: (value: CutTransition[]) => void }) {
    return (
        <div className="cut-section">
            <h3 className="cut-heading">相邻镜头转场</h3>
            {clips.slice(1).map((clip, index) => {
                const before = clips[index],
                    current = transitions.find((item) => item.afterClipId === clip.id && item.beforeClipId === before.id);
                const limit = Math.max(100, Math.min(before.outMs - before.inMs, clip.outMs - clip.inMs, 2000) / 2);
                return (
                    <div className="cut-fields" key={clip.id}>
                        <select
                            className="cut-select h-[30px] min-w-0 flex-1"
                            disabled={disabled}
                            aria-label={`${before.asset.name} 到 ${clip.asset.name} 的转场`}
                            value={current?.kind ?? ""}
                            onChange={(event) =>
                                onChange(
                                    event.target.value
                                        ? [...transitions.filter((item) => item !== current), { beforeClipId: before.id, afterClipId: clip.id, kind: event.target.value as CutTransition["kind"], durationMs: current?.durationMs ?? Math.min(500, limit) }]
                                        : transitions.filter((item) => item !== current),
                                )
                            }
                        >
                            <option value="">无转场</option>
                            {CUT_TRANSITION_PRESETS.map((item) => (
                                <option key={item.kind} value={item.kind}>
                                    {item.label}
                                </option>
                            ))}
                        </select>
                        {current && (
                            <InputNumber
                                size="small"
                                min={0.1}
                                max={limit / 1000}
                                step={0.1}
                                value={current.durationMs / 1000}
                                aria-label={`转场时长 ${cutTransitionLabel(current.kind)}`}
                                disabled={disabled}
                                onChange={(value) => {
                                    if (value !== null) onChange(transitions.map((item) => (item === current ? { ...item, durationMs: Math.round(value * 1000) } : item)));
                                }}
                            />
                        )}
                    </div>
                );
            })}
        </div>
    );
}
