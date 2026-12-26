import { useEffect, useMemo, useState } from "react";
import { Button } from "antd";
import { Check, Image as ImageIcon, Palette, RotateCcw, Type, Video, Volume2, X } from "lucide-react";

import { AudioSettingsPanel } from "@/components/audio-settings-panel";
import { ImageSettingsPanel } from "@/components/image-settings-panel";
import { ModelPicker } from "@/components/model-picker";
import { AppModal } from "@/components/ui/product/app-modal";
import { VideoSettingsPanel } from "@/components/video-settings-panel";
import { canvasThemes } from "@/lib/canvas-theme";
import { resolveGenerationSelection } from "@/lib/canvas/generation-contract";
import type { MediaDefaults, ModelSelection, Options, ProductionDefaults, StyleDefaults, TextDefaults } from "@/lib/canvas/generation-contract.generated";
import { applyCanvasProductionDefaults, defaultModelValueForMode, modelSelectionFromConfigValue, type CanvasProductionDefaultsMode } from "@/lib/canvas/production-defaults";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";

type CanvasProductionDefaultsDialogProps = {
    open: boolean;
    defaults?: ProductionDefaults;
    currentStyleTitle?: string;
    styleApplying?: boolean;
    onClose: () => void;
    onSave: (defaults: ProductionDefaults | undefined) => void;
    onChooseStyle: () => void;
    onClearStyle: () => void;
};

type TabKey = "style" | CanvasProductionDefaultsMode;

const tabs: Array<{ key: TabKey; label: string; icon: typeof Palette }> = [
    { key: "style", label: "画风", icon: Palette },
    { key: "image", label: "图片", icon: ImageIcon },
    { key: "video", label: "视频", icon: Video },
    { key: "audio", label: "音频", icon: Volume2 },
    { key: "text", label: "文本", icon: Type },
];

function cloneDefaults(defaults?: ProductionDefaults): ProductionDefaults {
    if (!defaults) return {};
    return JSON.parse(JSON.stringify({ image: defaults.image, video: defaults.video, audio: defaults.audio, text: defaults.text })) as ProductionDefaults;
}

function hasOptions(options: Options | undefined) {
    return Boolean(options && Object.values(options).some((value) => value !== undefined && value !== ""));
}

function cleanMediaDefaults(defaults: MediaDefaults | undefined): MediaDefaults | undefined {
    if (!defaults) return undefined;
    const options = Object.fromEntries(Object.entries(defaults.options || {}).filter(([, value]) => value !== undefined && value !== "")) as Options;
    if (!defaults.modelSelection && !hasOptions(options)) return undefined;
    return { ...(defaults.modelSelection ? { modelSelection: defaults.modelSelection } : {}), options };
}

function cleanDefaults(draft: ProductionDefaults, style: StyleDefaults | undefined): ProductionDefaults | undefined {
    const next: ProductionDefaults = {};
    const image = cleanMediaDefaults(draft.image);
    const video = cleanMediaDefaults(draft.video);
    const audio = cleanMediaDefaults(draft.audio);
    if (image) next.image = image;
    if (video) next.video = video;
    if (audio) next.audio = audio;
    if (draft.text?.modelSelection) next.text = { modelSelection: draft.text.modelSelection };
    if (style) next.style = style;
    return Object.keys(next).length ? next : undefined;
}

function parseBoolean(value: string) {
    return value === "true" || value === "1";
}

export function CanvasProductionDefaultsDialog({ open, defaults, currentStyleTitle, styleApplying, onClose, onSave, onChooseStyle, onClearStyle }: CanvasProductionDefaultsDialogProps) {
    const config = useEffectiveConfig();
    const theme = canvasThemes[useActiveTheme()];
    const [tab, setTab] = useState<TabKey>("style");
    const [draft, setDraft] = useState<ProductionDefaults>(() => cloneDefaults(defaults));
    const style = defaults?.style;

    useEffect(() => {
        if (!open) return;
        setDraft(cloneDefaults(defaults));
        setTab("style");
        // Only reset the editable draft when the dialog opens; live style changes are kept in defaults.style.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    const mode = tab === "style" ? undefined : tab;
    const modelKey = mode === "image" ? "imageModel" : mode === "video" ? "videoModel" : mode === "audio" ? "audioModel" : "textModel";
    const previewConfig = useMemo(() => {
        if (!mode) return config;
        const fallback = defaultModelValueForMode(config, mode);
        const base: AiConfig = { ...config, model: fallback };
        (base as unknown as Record<string, unknown>)[modelKey] = fallback;
        return applyCanvasProductionDefaults(base, draft, mode);
    }, [config, draft, mode, modelKey]);

    const setModeDefaults = (target: CanvasProductionDefaultsMode, updater: (current: MediaDefaults | undefined) => MediaDefaults | undefined) => {
        setDraft((current) => {
            const next = { ...current };
            if (target === "text") return next;
            const value = updater(current[target]);
            if (value) next[target] = value;
            else delete next[target];
            return next;
        });
    };

    const updateOptions = (key: string, value: string) => {
        if (!mode || mode === "text") return;
        setModeDefaults(mode, (current) => {
            const options: Record<string, unknown> = { ...(current?.options || {}) };
            if (value === "") delete options[key];
            else if (key === "count") options.count = Math.max(1, Math.floor(Number(value) || 1));
            else if (["transparentBackground", "generateAudio", "watermark", "arkPrivateAssetUpload"].includes(key)) options[key] = parseBoolean(value);
            else if (key === "durationSeconds") options.durationSeconds = Math.max(0, Number(value) || 0);
            else options[key] = value;
            return { ...(current || {}), options: options as Options };
        });
    };

    const updateModel = (selection: ModelSelection | undefined) => {
        if (!mode) return;
        if (mode === "text") {
            setDraft((current) => {
                const next = { ...current };
                if (selection) next.text = { modelSelection: selection } satisfies TextDefaults;
                else delete next.text;
                return next;
            });
            return;
        }
        setModeDefaults(mode, (current) => ({ ...(current || { options: {} }), ...(selection ? { modelSelection: selection } : { modelSelection: undefined }), options: current?.options || {} }));
    };

    const activeModelSelection = mode ? (mode === "text" ? draft.text?.modelSelection : draft[mode]?.modelSelection) : undefined;
    const activeModelValue = resolveGenerationSelection(config, activeModelSelection);

    const toggleOverride = () => {
        if (!mode) return;
        if (mode === "text") {
            setDraft((current) => ({ ...current, ...(current.text ? { text: undefined } : { text: {} }) }));
            return;
        }
        setModeDefaults(mode, (current) => (current ? undefined : { options: {} }));
    };

    return (
        <AppModal open={open} centered closable={false} footer={null} width="min(760px, calc(100vw - 24px))" onCancel={onClose} flush>
            <div className="flex max-h-[min(760px,calc(100dvh-32px))] min-h-0 flex-col overflow-hidden bg-background text-foreground">
                <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
                    <div className="min-w-0">
                        <div className="flex items-center gap-2 text-base font-semibold">
                            <span className="grid size-8 place-items-center rounded-lg border border-border bg-foreground/5">
                                <Palette className="size-4" />
                            </span>
                            画布生成默认
                        </div>
                        <p className="mt-1.5 text-xs leading-5 text-foreground/60">这里只覆盖当前画布。显式节点/本次调用参数优先；已有节点和已开始的运行不会被追改。</p>
                    </div>
                    <Button type="text" shape="circle" icon={<X className="size-4" />} onClick={onClose} aria-label="关闭画布生成默认" />
                </header>

                <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-4 py-2" role="tablist" aria-label="画布默认配置分类">
                    {tabs.map((item) => {
                        const Icon = item.icon;
                        const active = tab === item.key;
                        return (
                            <button
                                key={item.key}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => setTab(item.key)}
                                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors"
                                style={{ background: active ? "var(--button-secondary-bg)" : "transparent", color: active ? "var(--foreground)" : "var(--foreground-60)" }}
                            >
                                <Icon className="size-3.5" />
                                {item.label}
                            </button>
                        );
                    })}
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                    {tab === "style" ? (
                        <section className="space-y-4" aria-label="画布默认画风">
                            <div className="rounded-xl border border-border p-4">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <div className="text-sm font-medium">画布默认画风</div>
                                        <p className="mt-1 text-xs leading-5 text-foreground/60">复用当前画布的画风节点和画风档案，Agent 生成图片/视频时会附带这份画风提示词；不会另存一套重复的画风资产。</p>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-2">
                                        {style && (
                                            <Button size="small" icon={<RotateCcw className="size-3.5" />} onClick={onClearStyle}>
                                                清除默认
                                            </Button>
                                        )}
                                        <Button type="primary" size="small" loading={styleApplying} icon={<Palette className="size-3.5" />} onClick={onChooseStyle}>
                                            {style || currentStyleTitle ? "更换画风" : "选择画风"}
                                        </Button>
                                    </div>
                                </div>
                                <div className="mt-4 rounded-lg border border-border bg-foreground/[0.03] p-3">
                                    <div className="flex items-center gap-2 text-xs font-medium">
                                        <span className="size-1.5 rounded-full" style={{ background: style ? "var(--status-success)" : "var(--status-loading)" }} />
                                        {style ? `已固定：${style.title}` : currentStyleTitle ? `当前画风节点：${currentStyleTitle}（未固定为画布默认）` : "尚未选择画布默认画风"}
                                    </div>
                                    {style?.prompt && <p className="mt-2 line-clamp-4 whitespace-pre-wrap break-words text-xs leading-5 text-foreground/65">{style.prompt}</p>}
                                    {!style && <p className="mt-1.5 text-xs leading-5 text-foreground/55">不固定时沿用现有画风节点/项目画风或模型默认；选择或清除画风会立即同步到画布画风节点，无需等待底部保存。</p>}
                                    {style && <p className="mt-1.5 text-xs leading-5 text-foreground/50">画风的选择与清除立即生效；本页其他模式的修改需点击底部保存。</p>}
                                </div>
                            </div>
                        </section>
                    ) : (
                        <section className="space-y-4" aria-label={`${tabs.find((item) => item.key === tab)?.label || ""}默认配置`}>
                            <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3">
                                <div>
                                    <div className="text-sm font-medium">本画布覆盖{tabs.find((item) => item.key === tab)?.label}默认</div>
                                    <p className="mt-0.5 text-xs leading-5 text-foreground/55">{draft[tab] ? "已启用；保存后仅影响当前画布的后续生成。" : "关闭时跟随用户级默认和模型能力默认。"}</p>
                                </div>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={Boolean(draft[tab])}
                                    aria-label={`本画布覆盖${tabs.find((item) => item.key === tab)?.label}默认`}
                                    onClick={toggleOverride}
                                    className="relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                                    style={{ background: draft[tab] ? "var(--status-success)" : "var(--border)" }}
                                >
                                    <span className="absolute top-0.5 grid size-5 place-items-center rounded-full bg-white shadow-sm transition-transform" style={{ transform: draft[tab] ? "translateX(22px)" : "translateX(2px)" }}>
                                        {draft[tab] ? <Check className="size-3 text-emerald-600" /> : null}
                                    </span>
                                </button>
                            </div>

                            {!draft[tab] ? (
                                <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-xs leading-5 text-foreground/55">
                                    本画布未设置{tabs.find((item) => item.key === tab)?.label}覆盖。打开上方开关后可固定默认模型或调整画面参数。
                                </div>
                            ) : (
                                <div className="space-y-4">
                                    <div className="rounded-xl border border-border p-4">
                                        <div className="mb-2 flex items-center justify-between gap-2">
                                            <div className="text-sm font-medium">默认模型</div>
                                            {activeModelSelection && (
                                                <Button type="link" size="small" className="!h-auto !p-0 text-xs" onClick={() => updateModel(undefined)}>
                                                    清除固定模型
                                                </Button>
                                            )}
                                        </div>
                                        <ModelPicker
                                            config={{ ...config, model: activeModelValue || defaultModelValueForMode(config, mode!) }}
                                            value={activeModelValue || defaultModelValueForMode(config, mode!)}
                                            capability={mode}
                                            onChange={(value) => updateModel(modelSelectionFromConfigValue(config, value))}
                                            variant="creation"
                                            fullWidth
                                            showSelectedPrice={false}
                                            showOptionPrices={false}
                                            placeholder="选择模型"
                                        />
                                        <p className="mt-2 text-xs leading-5 text-foreground/55">
                                            {activeModelSelection
                                                ? `已固定 ${activeModelSelection.kind === "channel" ? activeModelSelection.modelKey : activeModelSelection.logicalModelId}；Agent 新生成和手动新生成会优先使用这个模型。`
                                                : "未固定：沿用用户级默认模型；下方参数按当前可用模型的默认能力预览。"}
                                        </p>
                                    </div>

                                    {mode !== "text" && (
                                        <div className="rounded-xl border border-border p-4">
                                            <div className="mb-3 text-sm font-medium">{tabs.find((item) => item.key === tab)?.label}生成参数</div>
                                            {mode === "image" && <ImageSettingsPanel config={previewConfig} theme={theme} onConfigChange={(key, value) => updateOptions(key, value)} className="space-y-3" showTitle={false} />}
                                            {mode === "video" && <VideoSettingsPanel config={previewConfig} theme={theme} onConfigChange={(key, value) => updateOptions(key, value)} className="space-y-3" showTitle={false} />}
                                            {mode === "audio" && <AudioSettingsPanel config={previewConfig} theme={theme} onConfigChange={(key, value) => updateOptions(key, value)} className="space-y-3" showTitle={false} />}
                                        </div>
                                    )}
                                    {mode === "text" && <p className="rounded-xl border border-border px-4 py-3 text-xs leading-5 text-foreground/55">文本默认只固定模型选择；文本提示词、思考强度等仍由节点、Agent 对话或用户级配置决定。</p>}
                                </div>
                            )}
                        </section>
                    )}
                </div>

                <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border px-5 py-3">
                    <span className="text-[var(--fs-tiny)] text-foreground/50">支持 Agent 通过 canvas_defaults_read / update 同步修改</span>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>取消</Button>
                        <Button type="primary" onClick={() => onSave(cleanDefaults(draft, style))}>
                            保存画布默认
                        </Button>
                    </div>
                </footer>
            </div>
        </AppModal>
    );
}
