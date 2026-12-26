import { useEffect, useMemo, useState } from "react";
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
import "./canvas-production-defaults-dialog.css";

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

const tabs: Array<{ key: TabKey; label: string; hint: string; icon: typeof Palette }> = [
    { key: "style", label: "画风", hint: "统一画风", icon: Palette },
    { key: "image", label: "图片", hint: "模型与画幅", icon: ImageIcon },
    { key: "video", label: "视频", hint: "时长与声音", icon: Video },
    { key: "audio", label: "音频", hint: "音色与情绪", icon: Volume2 },
    { key: "text", label: "文本", hint: "文本模型", icon: Type },
];

const tabTitles: Record<TabKey, { title: string; subtitle: string }> = {
    style: { title: "画风", subtitle: "为这张画布定下统一的影像气质。直接复用现有画风节点与风格档案，不另造一份画风资产。" },
    image: { title: "图片默认", subtitle: "固定后续图片生成的默认模型与画面规格；节点或本次调用显式填写的值仍然优先。" },
    video: { title: "视频默认", subtitle: "为后续视频生成准备默认模型、画幅、清晰度、时长与声音开关。" },
    audio: { title: "音频默认", subtitle: "设定后续配音与朗读的默认音色、语速、格式、情绪等声音取向。" },
    text: { title: "文本默认", subtitle: "只固定新建文本节点使用的默认模型；提示词与思考强度仍由节点或用户配置决定。" },
};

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
    const activeTab = tabs.find((item) => item.key === tab) || tabs[0];
    const ActiveTabIcon = activeTab.icon;
    const title = tabTitles[tab];

    const toggleOverride = () => {
        if (!mode) return;
        if (mode === "text") {
            setDraft((current) => ({ ...current, ...(current.text ? { text: undefined } : { text: {} }) }));
            return;
        }
        setModeDefaults(mode, (current) => (current ? undefined : { options: {} }));
    };

    return (
        <AppModal open={open} centered closable={false} footer={null} width="min(920px, calc(100vw - 24px))" onCancel={onClose} flush>
            <div className="cd-shell">
                <aside className="cd-rail">
                    <div className="cd-brand">
                        <span className="cd-brand-mark">
                            <Palette className="size-[18px]" strokeWidth={2.1} />
                        </span>
                        <div className="cd-brand-copy">
                            <div className="cd-brand-title">画布生成默认</div>
                            <div className="cd-brand-sub">CANVAS PRESET</div>
                        </div>
                    </div>
                    <p className="cd-rail-lead">给这张画布一套稳定的创作基调。后续新运行与新节点会继承它，显式填写仍然优先。</p>
                    <nav className="cd-nav" role="tablist" aria-label="画布默认配置分类" aria-orientation="vertical">
                        {tabs.map((item) => {
                            const Icon = item.icon;
                            const active = tab === item.key;
                            const isSet = item.key === "style" ? Boolean(style) : Boolean(draft[item.key]);
                            return (
                                <button key={item.key} type="button" role="tab" aria-selected={active} className={`cd-nav-item ${active ? "is-active" : ""}`} onClick={() => setTab(item.key)}>
                                    <span className="cd-nav-icon">
                                        <Icon className="size-[15px]" />
                                    </span>
                                    <span className="cd-nav-copy">
                                        <span className="cd-nav-label">{item.label}</span>
                                        <span className="cd-nav-hint">{isSet ? `已覆盖 · ${item.hint}` : item.hint}</span>
                                    </span>
                                </button>
                            );
                        })}
                    </nav>
                    <div className="cd-rail-foot">
                        <strong>小影可同步修改</strong>
                        仅影响后续新运行与新节点，不追改已有内容。
                    </div>
                </aside>

                <div className="cd-main">
                    <header className="cd-head">
                        <div className="cd-head-copy">
                            <h2 className="cd-title">{title.title}</h2>
                            <p className="cd-subtitle">{title.subtitle}</p>
                        </div>
                        <button type="button" className="cd-close" aria-label="关闭画布生成默认" onClick={onClose}>
                            <X className="size-4" />
                        </button>
                    </header>

                    <div className="cd-body">
                        {tab === "style" ? (
                            <section className="cd-section" aria-label="画布默认画风">
                                <div className="cd-style-stage">
                                    <span className="cd-style-mark" aria-hidden="true">
                                        风
                                    </span>
                                    <div className="cd-style-top">
                                        <div className="cd-style-intro">
                                            <span className="cd-style-label">画布画风</span>
                                            <h3 className="cd-style-heading">{style ? style.title : currentStyleTitle ? currentStyleTitle : "尚未固定默认画风"}</h3>
                                            <p className="cd-style-desc">复用当前画布的画风节点和画风档案。Agent 生成图片/视频时会附带这份画风提示词，不会另存一套重复的画风资产。</p>
                                        </div>
                                        <div className="cd-style-actions">
                                            {style && (
                                                <button type="button" className="cd-btn cd-btn-sm cd-btn-on-dark" onClick={onClearStyle}>
                                                    <RotateCcw className="size-3.5" />
                                                    清除默认
                                                </button>
                                            )}
                                            <button type="button" className="cd-btn cd-btn-sm cd-btn-amber" disabled={styleApplying} onClick={onChooseStyle}>
                                                <Palette className="size-3.5" />
                                                {styleApplying ? "保存中…" : style || currentStyleTitle ? "更换画风" : "选择画风"}
                                            </button>
                                        </div>
                                    </div>
                                    <div className="cd-style-sheet">
                                        <div className="cd-style-status">
                                            <span className={`cd-style-state ${style ? "is-set" : ""}`}>{style ? "已固定为画布默认" : currentStyleTitle ? "正在沿用已有画风节点" : "跟随模型或项目默认"}</span>
                                            <div className="cd-style-name">{style ? "风格执行规范已就绪" : currentStyleTitle ? currentStyleTitle : "未选择画风"}</div>
                                            {style?.tags?.length ? (
                                                <div className="cd-style-tags">
                                                    {style.tags.slice(0, 5).map((tag) => (
                                                        <span key={tag} className="cd-style-tag">
                                                            {tag}
                                                        </span>
                                                    ))}
                                                </div>
                                            ) : null}
                                        </div>
                                        <div className={`cd-style-prompt ${style?.prompt ? "" : "is-empty"}`}>{style?.prompt || "不固定时沿用现有画风节点、项目画风或模型默认。选择画风后，会同时更新画布默认与画布里的画风节点。"}</div>
                                    </div>
                                    <p className="cd-style-note">画风的选择与清除立即生效；图片、视频、音频、文本的修改需点击底部「保存画布默认」。</p>
                                </div>
                            </section>
                        ) : (
                            <section className="cd-section" aria-label={`${activeTab.label}默认配置`}>
                                <div className={`cd-mode-bar ${draft[tab] ? "is-on" : ""}`}>
                                    <div>
                                        <div className="cd-mode-title">本画布覆盖{activeTab.label}默认</div>
                                        <p className="cd-mode-copy">{draft[tab] ? "已启用。保存后只影响当前画布的后续生成；节点或本次调用显式填写的值仍然优先。" : "关闭时跟随用户级默认和模型能力默认，不为当前画布单独固定任何参数。"}</p>
                                    </div>
                                    <button type="button" role="switch" aria-checked={Boolean(draft[tab])} aria-label={`本画布覆盖${activeTab.label}默认`} className={`cd-switch ${draft[tab] ? "is-on" : ""}`} onClick={toggleOverride}>
                                        <span className="cd-switch-thumb">{draft[tab] ? <Check className="size-3" strokeWidth={3} /> : null}</span>
                                    </button>
                                </div>

                                {!draft[tab] ? (
                                    <div className="cd-empty">
                                        <div className="cd-empty-inner">
                                            <span className="cd-empty-icon">
                                                <ActiveTabIcon className="size-[18px]" />
                                            </span>
                                            <div className="cd-empty-title">这张画布还没有固定{activeTab.label}默认</div>
                                            <p className="cd-empty-copy">打开上方开关后，可以为后续生成固定模型与{tab === "text" ? "模型选择" : "画面/声音参数"}；之后随时可以关闭恢复继承。</p>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="cd-stack">
                                        <div className="cd-block">
                                            <div className="cd-block-head">
                                                <div className="cd-block-title">默认模型</div>
                                                {activeModelSelection && (
                                                    <button type="button" className="cd-btn cd-btn-link" onClick={() => updateModel(undefined)}>
                                                        清除固定模型
                                                    </button>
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
                                            <p className="cd-model-hint">
                                                {activeModelSelection
                                                    ? `已固定 ${activeModelSelection.kind === "channel" ? activeModelSelection.modelKey : activeModelSelection.logicalModelId}。Agent 新生成和手动新生成都会优先使用这个模型；清除后跟随当前默认。`
                                                    : "未固定模型：沿用用户级默认模型。下面按当前可用模型的默认能力预览参数。"}
                                            </p>
                                        </div>

                                        {mode !== "text" ? (
                                            <div className="cd-options">
                                                <div className="cd-options-title">{activeTab.label}生成参数</div>
                                                {mode === "image" && <ImageSettingsPanel config={previewConfig} theme={theme} onConfigChange={(key, value) => updateOptions(key, value)} className="space-y-3" showTitle={false} />}
                                                {mode === "video" && <VideoSettingsPanel config={previewConfig} theme={theme} onConfigChange={(key, value) => updateOptions(key, value)} className="space-y-3" showTitle={false} />}
                                                {mode === "audio" && <AudioSettingsPanel config={previewConfig} theme={theme} onConfigChange={(key, value) => updateOptions(key, value)} className="space-y-3" showTitle={false} />}
                                            </div>
                                        ) : (
                                            <p className="cd-note">文本默认只固定模型选择。提示词、思考强度、上下文等仍由节点、Agent 对话或用户级配置决定；Agent 对话模型也不会被这里强制改写。</p>
                                        )}
                                    </div>
                                )}
                            </section>
                        )}
                    </div>

                    <footer className="cd-footer">
                        <div className="cd-status" aria-label="当前画布覆盖状态">
                            {tabs.map((item) => {
                                const isSet = item.key === "style" ? Boolean(style) : Boolean(draft[item.key]);
                                return (
                                    <button key={item.key} type="button" className={`cd-chip ${isSet ? "is-set" : ""}`} onClick={() => setTab(item.key)} aria-label={`${item.label}：${isSet ? "已覆盖" : "跟随默认"}`}>
                                        <span className="cd-chip-dot" />
                                        {item.label}
                                    </button>
                                );
                            })}
                        </div>
                        <div className="cd-footer-actions">
                            <button type="button" className="cd-btn" onClick={onClose}>
                                取消
                            </button>
                            <button type="button" className="cd-btn cd-btn-amber" onClick={() => onSave(cleanDefaults(draft, style))}>
                                保存画布默认
                            </button>
                        </div>
                    </footer>
                </div>
            </div>
        </AppModal>
    );
}
