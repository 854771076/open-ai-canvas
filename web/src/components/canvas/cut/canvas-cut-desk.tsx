import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { useMediaQuery } from "@/hooks/use-media-query";
import { App, Button, ConfigProvider, Dropdown, Input, InputNumber, Select, Slider, theme as antdTheme } from "antd";
import { createPortal } from "react-dom";
import { createStore, useStore } from "zustand";
import {
    ArrowLeft,
    ArrowRight,
    AudioLines,
    Captions,
    ChevronDown,
    Clapperboard,
    Download,
    Film,
    FolderOpen,
    Maximize2,
    Minimize2,
    Music2,
    Palette,
    Pause,
    PencilLine,
    Play,
    Plus,
    Search,
    Scissors,
    Settings2,
    PanelLeftClose,
    SkipBack,
    SkipForward,
    Sparkles,
    StepBack,
    StepForward,
    Type,
    Volume2,
    VolumeX,
    X,
} from "lucide-react";

import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { CachedResourceImage } from "@/components/cached-resource-image";
import { AppModal } from "@/components/ui/product/app-modal";
import { CutAudioTools } from "@/lib/canvas-clip/audio-tools";
import { CutCueTools } from "@/lib/canvas-clip/cue-tools";
import { CutOverlayTools, CutPictureTools } from "@/lib/canvas-clip/picture-tools";
import { CutPreview } from "@/lib/canvas-clip/preview";
import { CutTaskProgress } from "@/lib/canvas-clip/task-progress";
import { CutTimeline } from "@/lib/canvas-clip/timeline";
import {
    canvasCutAssetFromNode,
    applyCanvasCutTranscription,
    cutFileDropLane,
    cutRequestClip,
    sameCutAudioInput,
    finishCutRequest,
    pruneCanvasCutDeletedSources,
    reconcileConnectedCanvasCutSources,
    type CutRequest,
    type CutResult,
    editCanvasCutDocument,
    placeCanvasCutStems,
    sameCanvasCutSource,
    upsertCanvasCutSource,
    withConnectedCanvasCutClip,
    withInitialCanvasCutClip,
    type CanvasCutAnnotation,
    type CanvasCutDocument,
    type CanvasCutStemAsset,
    type CutCaptionLanguage,
} from "@/lib/canvas/canvas-cut";
import {
    applyCutEdit,
    canSplitClip,
    cutAudioDuration,
    clipDuration,
    clipOffsetAt,
    cutClipTrack,
    cutLayerTrack,
    CUT_FPS,
    CUT_FPS_OPTIONS,
    cutFramingAt,
    cutFrameSize,
    cutOverlays,
    cutTimecode,
    cutUsesFreePositions,
    MIN_CUT_MS,
    ORIGINAL_FRAMING,
    setCutFps,
    sourceAt,
    wholeClip,
    type CutAsset,
    type CutCue,
    type CutEdit,
    type CutFps,
    type CutFraming,
    type CutOverlay,
} from "@/lib/cut/cut-document";
import { cutCaptionTrack, cutCueCaptionText, editedCueTrack } from "@/lib/cut/cut-captions";
import { transcribeCutAudio } from "@/components/canvas/cut/cut-offline-model";
import { CUT_CAPTION_STYLES, cutCaptionStyleById, cutCaptionStyleWithOverride, type CutCaptionStyleOverride } from "@/lib/cut/cut-caption";
import { CUT_GRADE_PRESETS, NEUTRAL_CUT_GRADE, gradeFromImagePixels, isNeutralCutGrade, isSameCutGrade } from "@/lib/cut/cut-grade";
import { parseCutLutCube, scaleCutLutCube, type CutLut } from "@/lib/cut/cut-lut";
import { CUT_TEXT_PRESETS, activeCutTexts, cutTextStyleById, type CutTextLayer } from "@/lib/cut/cut-text";
import { CUT_TRANSITION_PRESETS, cutLayoutWithTransitions, normalizeCutTransitions, shiftTransitionCaptions, shiftTransitionRow, type CutTransition, type CutTransitionKind } from "@/lib/cut/cut-transition";
import { colorGradeCssFilter, type CanvasColorGrade } from "@/lib/canvas/canvas-color-grade";
import { smartSplitTimes, sceneSignatureDifference } from "@/lib/cut/cut-smart-split";
import { cutClipAroundSilences, findSilenceRanges } from "@/lib/cut/cut-rough-cut";
import { captureVideoFrames } from "@/lib/canvas/canvas-video-frame";
import { AUDIO_STEM_LABELS } from "@/lib/audio-stem/contracts";
import { separateAudioLocally as separateAudioStems } from "@/services/audio-stem";
import { probeMediaDurationMs } from "@/lib/media-metadata";
import { resourceFileUrl, uploadResourceFile } from "@/services/api/resources";
import { cutAssetBlob, cutLocalThumbnails, cutWaveform, downloadCutFile } from "@/lib/canvas-clip/media";
import type { CutRenderProgress } from "@/lib/canvas-clip/render";
import { canvasEditLeases } from "@/services/canvas-edit-leases";
import type { CanvasNodeData, CanvasConnection } from "@/types/canvas";

import "@/lib/canvas-clip/episode-cut.css";
import "./canvas-cut-desk.css";

type PanelId = "media" | "captions" | "transitions" | "grade" | "text" | "settings";
type History = { past: CanvasCutDocument[]; present: CanvasCutDocument; future: CanvasCutDocument[] };
type TimelineSelection = { kind: "video" | "source"; id: string } | { kind: "overlay"; index: number } | { kind: "caption"; id: string } | { kind: "text"; id: string } | { kind: "music" } | { kind: "audio"; id: string };

const PANELS: Array<{ id: PanelId; label: string; icon: typeof Film }> = [
    { id: "media", label: "媒体资源", icon: FolderOpen },
    { id: "captions", label: "字幕", icon: Captions },
    { id: "transitions", label: "转场", icon: Sparkles },
    { id: "grade", label: "智能调色", icon: Palette },
    { id: "text", label: "文本", icon: Type },
];

const SETTINGS_TABS = [
    ["clip", "画面"],
    ["mix", "混音"],
    ["overlay", "画中画"],
    ["project", "全局设置"],
] as const;

const RATIO_PRESETS = ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] as const;

const CAPTION_LANGUAGE_OPTIONS: Array<{ value: CutCaptionLanguage; label: string }> = [
    { value: "auto", label: "英语（离线 Tiny 模型）" },
    { value: "en", label: "English（离线 Tiny 模型）" },
];

function formatClock(ms: number) {
    const seconds = Math.max(0, Math.round(ms / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function kindLabel(kind: CutAsset["kind"]) {
    if (kind === "audio") return "音频";
    if (kind === "image") return "图片";
    return "视频";
}

function CanvasCutMediaThumb({ asset, cacheKey }: { asset: CutAsset; cacheKey: string }) {
    const [url, setUrl] = useState("");
    useEffect(() => {
        if (asset.kind !== "video") return;
        let live = true;
        let objectUrl = "";
        void cutLocalThumbnails(asset, cacheKey)
            .then((frames) => {
                if (!live || !frames[0]) return;
                objectUrl = URL.createObjectURL(frames[0].blob);
                setUrl(objectUrl);
            })
            .catch(() => undefined);
        return () => {
            live = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [asset, cacheKey]);
    if (asset.kind === "image") {
        return <CachedResourceImage storageKey={asset.storageKey || (asset.resourceId ? `resource:${asset.resourceId}` : "")} variant="original" alt="" className="h-full w-full object-cover" fallback={<Film className="size-6" aria-hidden />} />;
    }
    if (!url) return <Film className="size-6" aria-hidden />;
    return <img src={url} alt="" className="h-full w-full object-cover" draggable={false} />;
}

export type CanvasCutDeskProps = {
    nodeId: string;
    nodeTitle: string;
    canvasId: string;
    initialDocument: CanvasCutDocument;
    connections: CanvasConnection[];
    nodes: CanvasNodeData[];
    onCommit: (nodeId: string, document: CanvasCutDocument) => void;
    onClose: () => void;
    insertCutAssets: (payloads: InsertAssetPayload[], cutNodeId: string) => Promise<CanvasNodeData[]>;
    attachCutOutput: (cutNodeId: string, output: { resourceId: string; durationMs: number; width: number; height: number }) => CanvasNodeData | null;
    /** 把「告诉我你想怎么剪」提交给画布 Agent 的入口；缺省隐藏。 */
    onAskAgent?: (message: string) => void;
};

export function CanvasCutDesk({ nodeId, nodeTitle, canvasId, initialDocument, nodes, connections, onCommit, onClose, insertCutAssets, attachCutOutput, onAskAgent }: CanvasCutDeskProps) {
    const { message, modal } = App.useApp();
    const toast = {
        success: (content: string) => message.success({ content, className: "canvas-cut-toast" }),
        error: (content: string) => message.error({ content, className: "canvas-cut-toast" }),
        warning: (content: string) => message.warning({ content, className: "canvas-cut-toast" }),
    };
    const [history, setHistory] = useState<History>(() => ({ past: [], present: initialDocument, future: [] }));
    const cutDocument = history.present;
    const narrow = useMediaQuery("(max-width: 760px)");
    const compactTools = useMediaQuery("(max-width: 1100px)");
    const [panel, setPanel] = useState<PanelId | null>("media");
    const hasClips = cutDocument.cut.clips.length > 0;
    useLayoutEffect(() => {
        if (narrow && hasClips) setPanel(null);
    }, [narrow, hasClips]);
    const [settingsTab, setSettingsTab] = useState<(typeof SETTINGS_TABS)[number][0]>("project");
    const [pickerOpen, setPickerOpen] = useState(false);
    const [error, setError] = useState("");
    const [head, setHead] = useState(() => {
        const target = cutRequestClip(initialDocument.cut.clips, initialDocument.agentRequest);
        const row = cutLayoutWithTransitions(initialDocument.cut.clips, initialDocument.transitions).find((row) => row.clip.id === target?.id);
        return row ? Math.floor((row.start + row.end) / 2) : 0;
    });
    const [seekSerial, setSeekSerial] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [timelineHeight, setTimelineHeight] = useState<number | null>(null);
    const timelineShellRef = useRef<HTMLDivElement>(null);
    const [framingPreview, setFramingPreview] = useState<CutFraming | null>(null);
    const [gradePreview, setGradePreview] = useState<CanvasCutDocument["grade"] | null>(null);
    const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
    const [selectedOverlayIndex, setSelectedOverlayIndex] = useState(0);
    const [selectedTimelineItem, setSelectedTimelineItem] = useState<TimelineSelection | null>(null);
    const [boundaryAfterId, setBoundaryAfterId] = useState<string | null>(null);
    const [mediaQuery, setMediaQuery] = useState("");
    const [mediaKind, setMediaKind] = useState<"all" | "video" | "audio" | "image">("all");
    const [captionView, setCaptionView] = useState<"edit" | "style">("edit");
    const [captionDialogLanguage, setCaptionDialogLanguage] = useState<CutCaptionLanguage | null>(null);
    const [captionCategory, setCaptionCategory] = useState<"all" | "basic" | "film" | "life">("all");
    const [captionStylePreview, setCaptionStylePreview] = useState<CutCaptionStyleOverride | null>(null);
    const [, setFpsTick] = useState(0);
    const [gradeLut, setGradeLut] = useState<{ lut: CutLut; cube: string } | null>(null);
    const [lutIntensityDraft, setLutIntensityDraft] = useState<number | null>(null);
    const [gradeSampleUrl, setGradeSampleUrl] = useState("");
    const [gradeView, setGradeView] = useState<"presets" | "custom">("presets");
    const [gradeSource, setGradeSource] = useState<"official" | "mine">("official");
    const [gradeScope, setGradeScope] = useState<"all" | "clip">("all");
    const [textCategory, setTextCategory] = useState<"all" | "basic" | "film">("all");
    const [aiPrompt, setAiPrompt] = useState("");
    const [customRatioOpen, setCustomRatioOpen] = useState(false);
    const [customRatioDraft, setCustomRatioDraft] = useState("");
    const [annotationOpen, setAnnotationOpen] = useState(false);
    const [annotationDraft, setAnnotationDraft] = useState("");
    const [previewMuted, setPreviewMuted] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [cueTarget, setCueTarget] = useState<{ id?: string; startMs: number; serial: number }>({ startMs: 0, serial: 0 });
    const [mixPreview, setMixPreview] = useState<{ input: CanvasCutDocument; url: string } | null>(null);
    const [progressStore] = useState(() => createStore<CutRenderProgress | null>(() => null));
    const busy = useStore(progressStore, Boolean);
    const pending = useRef<AbortController | null>(null);
    const videoInput = useRef<HTMLInputElement>(null);
    const audioInput = useRef<HTMLInputElement>(null);
    const overlayInput = useRef<HTMLInputElement>(null);
    const overlayReplaceIndex = useRef<number | undefined>(undefined);
    const gradeImageInput = useRef<HTMLInputElement>(null);
    const deskRef = useRef<HTMLDivElement>(null);
    const latest = useRef(cutDocument);
    latest.current = cutDocument;
    const deleteKeyHandler = useRef<(event: KeyboardEvent) => void>(() => {});
    const committed = useRef(JSON.stringify(initialDocument));
    const executing = useRef<CutRequest | null>(null);
    const commitCallback = useRef(onCommit);
    commitCallback.current = onCommit;

    const storageKey = `canvas-cut:${canvasId}:${nodeId}`;
    const layout = useMemo(() => cutLayoutWithTransitions(cutDocument.cut.clips, cutDocument.transitions), [cutDocument.cut.clips, cutDocument.transitions]);
    const duration = layout.reduce((max, row) => Math.max(max, row.end), cutAudioDuration(cutDocument.cut));
    const position = Math.min(head, duration);
    const cues = useMemo(() => cutCaptionTrack(cutDocument.cut, cutDocument.transitions), [cutDocument.cut, cutDocument.transitions]);
    const captionStyle = useMemo(() => cutCaptionStyleWithOverride(cutDocument.captionStyle, captionStylePreview ?? cutDocument.captionStyleOverride), [cutDocument.captionStyle, cutDocument.captionStyleOverride, captionStylePreview]);
    const cue = cues.find((item) => item.startMs <= position && position < item.endMs);
    const cueCaption = cutCueCaptionText(cue, cutDocument.bilingualSubtitles ?? false);
    const editingCue = cues.find((item) => item.id === cueTarget.id);
    const transitionIndex = layout.findIndex((row, rowIndex) => rowIndex > 0 && row.transition && position >= row.start && position < layout[rowIndex - 1].end);
    const transitionFrom = transitionIndex > 0 ? layout[transitionIndex - 1] : undefined;
    const transitionRow = transitionIndex > 0 ? layout[transitionIndex] : undefined;
    const activeRow =
        transitionFrom ??
        layout.filter((item) => position >= item.start && position < item.end).sort((left, right) => cutClipTrack(right.clip) - cutClipTrack(left.clip) || right.end - left.end)[0] ??
        (position >= duration && layout.length ? (layout.filter((item) => item.end === duration).sort((left, right) => cutClipTrack(right.clip) - cutClipTrack(left.clip))[0] ?? layout[layout.length - 1]) : undefined);
    // 监看遵循合成顺序，编辑则跟随用户点中的片段，即使它被上层画面覆盖。
    const previewIndex = activeRow ? layout.indexOf(activeRow) : -1;
    const picked = selectedTimelineItem?.kind === "video" || selectedTimelineItem?.kind === "source" ? layout.find((row) => row.clip.id === selectedTimelineItem.id) : undefined;
    const active = picked ?? activeRow;
    const index = active ? layout.indexOf(active) : -1;
    const selected = active?.clip;
    const overlays = useMemo(() => cutOverlays(cutDocument.cut), [cutDocument.cut]);
    const selectedOverlayIndexSafe = Math.min(selectedOverlayIndex, Math.max(0, overlays.length - 1));
    const selectedOverlay = overlays[selectedOverlayIndexSafe] ?? null;
    const sourceMs = active ? sourceAt(active.clip, position - active.start) : 0;
    const framing = framingPreview ?? (selected ? cutFramingAt(selected, sourceMs) : ORIGINAL_FRAMING);
    const mixPreviewUrl = mixPreview?.url;
    const mixUrl = mixPreview && sameCutAudioInput(cutDocument, mixPreview.input) ? mixPreviewUrl : undefined;
    const disabled = busy;
    const request = cutDocument.agentRequest;
    const requestedClip = cutRequestClip(cutDocument.cut.clips, request);
    const requestLabels = {
        transcribe: "上传混音至语音服务并替换字幕轨",
        separate: "上传片段原声至语音服务并分离人声和伴奏",
        exportVideo: "导出 MP4、上传成片并写回画布",
        exportAudio: "下载 M4A 音频",
        smartSplit: "按镜头变化拆分片段",
        roughCut: "按静音段剪短片段",
        mix: "生成混音试听",
    };
    const gradeScopeActive = gradeScope === "clip" && selected ? "clip" : "all";
    const grade = gradePreview ?? (gradeScopeActive === "clip" ? (selected?.grade ?? null) : (cutDocument.grade ?? null));
    const documentFps = cutDocument.fps ?? 30;
    const lutIntensity = lutIntensityDraft ?? cutDocument.lut?.intensity ?? 1;
    const activeTexts = activeCutTexts(cutDocument.texts, position);
    const selectedText = cutDocument.texts?.find((layer) => layer.id === selectedTextId);
    const selectedCaptionId = selectedTimelineItem?.kind === "caption" ? selectedTimelineItem.id : undefined;
    const selectedTextTimelineId = selectedTimelineItem?.kind === "text" ? selectedTimelineItem.id : undefined;
    const selectedOverlayTimelineIndex = selectedTimelineItem?.kind === "overlay" ? selectedTimelineItem.index : undefined;
    const selectedMusic = selectedTimelineItem?.kind === "music";
    const selectedAudioLayerId = selectedTimelineItem?.kind === "audio" ? selectedTimelineItem.id : undefined;
    const selectedTimelineDeleteLabel =
        selectedTimelineItem?.kind === "source"
            ? "静音所选原声"
            : selectedTimelineItem?.kind === "overlay"
              ? "移除所选画中画"
              : selectedTimelineItem?.kind === "caption"
                ? "移除所选字幕"
                : selectedTimelineItem?.kind === "text"
                  ? "移除所选文本"
                  : selectedTimelineItem?.kind === "music"
                    ? "移除所选配乐"
                    : selectedTimelineItem?.kind === "audio"
                      ? "移除所选音频"
                      : "移除当前片段";
    const boundaryOptions = cutDocument.cut.clips.slice(1).map((clip, i) => ({ afterClipId: clip.id, beforeClipId: cutDocument.cut.clips[i].id }));
    const boundaryChoice = boundaryOptions.find((item) => item.afterClipId === boundaryAfterId) ?? boundaryOptions[Math.min(Math.max(index, 0), Math.max(0, boundaryOptions.length - 1))];
    const boundaryTransition = boundaryChoice ? cutDocument.transitions?.find((item) => item.afterClipId === boundaryChoice.afterClipId) : undefined;
    const previousRow = index >= 0 ? layout[index - 1] : [...layout].reverse().find((row) => row.end <= position);
    const nextRow = index >= 0 ? layout[index + 1] : layout.find((row) => row.start > position);
    const transitionPreview = transitionFrom && transitionRow?.transition ? { clip: transitionRow.clip, startMs: transitionRow.start, endMs: transitionFrom.end, kind: transitionRow.transition.kind } : undefined;
    const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
    const visibleSources = cutDocument.sources.filter((asset) => (mediaKind === "all" || asset.kind === mediaKind) && (!mediaQuery.trim() || asset.name.toLowerCase().includes(mediaQuery.trim().toLowerCase())));
    const visibleSourceIds = new Set(visibleSources.map((asset) => asset.id));
    const stemGroups = new Map<string, CutAsset[]>();
    for (const asset of visibleSources) {
        if (!asset.stemOf || !visibleSourceIds.has(asset.stemOf)) continue;
        const stems = stemGroups.get(asset.stemOf) ?? [];
        stems.push(asset);
        stemGroups.set(asset.stemOf, stems);
    }
    const standaloneSources = visibleSources.filter((asset) => !asset.stemOf || !visibleSourceIds.has(asset.stemOf));
    const gradeSampleSource = cutDocument.sources.find((asset) => asset.kind === "video");
    useSyncExternalStore(canvasEditLeases.subscribe, canvasEditLeases.snapshot, () => 0);
    const leaseState = canvasEditLeases.state(canvasId, nodeId);

    useEffect(() => {
        canvasEditLeases.input(canvasId, nodeId);
    }, [canvasId, nodeId]);

    useEffect(() => {
        const root = deskRef.current;
        if (!root) return;
        const applyMuted = () => {
            root.querySelectorAll<HTMLMediaElement>("video:not(.cut-inset-video):not(.cut-transition-video), audio").forEach((element) => {
                element.muted = previewMuted;
            });
        };
        applyMuted();
        const observer = new MutationObserver(applyMuted);
        observer.observe(root, { childList: true, subtree: true });
        return () => observer.disconnect();
    }, [previewMuted]);

    useEffect(() => {
        const update = () => setIsFullscreen(document.fullscreenElement === deskRef.current);
        document.addEventListener("fullscreenchange", update);
        return () => document.removeEventListener("fullscreenchange", update);
    }, []);

    useEffect(() => {
        const reference = cutDocument.lut;
        let live = true;
        if (!reference) {
            setGradeLut(null);
            setLutIntensityDraft(null);
            return;
        }
        void (async () => {
            try {
                const response = await fetch(resourceFileUrl(reference.resourceId), { credentials: "include" });
                if (!response.ok) throw new Error(`LUT 文件读取失败（${response.status}）`);
                const cube = await response.text();
                const lut = parseCutLutCube(cube);
                if (live) setGradeLut({ lut, cube });
            } catch (error) {
                if (!live) return;
                setGradeLut(null);
                void toast.error(error instanceof Error ? error.message : "LUT 文件读取失败");
            }
        })();
        return () => {
            live = false;
        };
    }, [cutDocument.lut?.resourceId]);

    useEffect(() => {
        setCutFps(documentFps);
        setFpsTick((value) => value + 1);
        return () => setCutFps(30);
    }, [documentFps]);

    useEffect(() => {
        if (!gradeSampleSource) {
            setGradeSampleUrl("");
            return;
        }
        let live = true;
        let objectUrl = "";
        void cutLocalThumbnails(gradeSampleSource, storageKey)
            .then((frames) => {
                if (!live || !frames[0]) return;
                objectUrl = URL.createObjectURL(frames[0].blob);
                setGradeSampleUrl(objectUrl);
            })
            .catch(() => {
                if (live) setGradeSampleUrl("");
            });
        return () => {
            live = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [gradeSampleSource?.id, gradeSampleSource?.resourceId, storageKey]);

    const previewGradeLut = useMemo(() => (gradeLut && cutDocument.lut ? { lut: gradeLut.lut, intensity: lutIntensity } : null), [gradeLut, cutDocument.lut, lutIntensity]);

    useEffect(() => {
        if (!playing || active || !duration) return;
        const target = nextRow?.start ?? duration;
        const from = performance.now();
        const startedAt = head;
        const timer = window.setInterval(() => {
            const next = Math.min(target, Math.round(startedAt + performance.now() - from));
            setHead(next);
            if (next >= target) {
                window.clearInterval(timer);
                if (target >= duration) setPlaying(false);
            }
        }, 50);
        return () => window.clearInterval(timer);
    }, [playing, active, duration, nextRow]);

    useEffect(() => {
        const listener = (event: KeyboardEvent) => deleteKeyHandler.current(event);
        document.addEventListener("keydown", listener);
        return () => document.removeEventListener("keydown", listener);
    }, []);

    const commitNow = useCallback(() => {
        const encoded = JSON.stringify(latest.current);
        if (encoded === committed.current) return;
        committed.current = encoded;
        commitCallback.current(nodeId, latest.current);
    }, [nodeId]);

    // 同步写回画布内存，持久化仍由画布统一调度。外部新版本不能被旧副本延时覆盖。
    useLayoutEffect(() => {
        const remote = JSON.stringify(initialDocument);
        if (remote !== committed.current) {
            committed.current = remote;
            latest.current = initialDocument;
            setSelectedTimelineItem(null);
            setHistory({ past: [], present: initialDocument, future: [] });
            return;
        }
        commitNow();
    }, [initialDocument, cutDocument, commitNow]);

    useEffect(() => {
        if (busy) return;
        const byId = new Map(nodes.map((n) => [n.id, n]));
        const links = connections.flatMap((edge) => {
            const source = edge.toNodeId === nodeId && byId.get(edge.fromNodeId);
            const asset = source && canvasCutAssetFromNode(source);
            return asset ? [{ connectionId: edge.id, asset }] : [];
        });
        setHistory((current) => {
            const present = reconcileConnectedCanvasCutSources(pruneCanvasCutDeletedSources(current.present, new Set(byId.keys())), links);
            return present === current.present ? current : { ...current, present };
        });
    }, [nodes, connections, nodeId, busy]);

    useEffect(
        () => () => {
            if (executing.current) latest.current = finishCutRequest(latest.current, executing.current, "cancelled");
            commitNow();
            pending.current?.abort();
        },
        [commitNow],
    );

    useEffect(() => {
        if (!mixPreviewUrl) return;
        return () => URL.revokeObjectURL(mixPreviewUrl);
    }, [mixPreviewUrl]);

    useEffect(() => {
        const flush = () => commitNow();
        window.addEventListener("pagehide", flush);
        return () => window.removeEventListener("pagehide", flush);
    }, [commitNow]);

    function mutateDocument(update: (current: CanvasCutDocument) => CanvasCutDocument) {
        canvasEditLeases.input(canvasId, nodeId);
        setHistory((current) => {
            const next = update(current.present);
            if (next === current.present) return current;
            return { past: [...current.past.slice(-49), current.present], present: next, future: [] };
        });
    }

    function change(edit: CutEdit) {
        setMixPreview(null);
        setError("");
        setFramingPreview(null);
        setPlaying(false);
        if (active && "id" in edit && edit.id === active.clip.id) {
            if (edit.type === "remove") setHead(active.start);
            if (edit.type === "duplicate") setHead(active.end);
            if (edit.type === "split") setHead(active.start + clipOffsetAt(active.clip, sourceAt(active.clip, edit.offsetMs)));
        }
        mutateDocument((current) => {
            let source = current.cut;
            if (edit.type === "position" && current.transitions?.length && !cutUsesFreePositions(source.clips)) {
                const rows = cutLayoutWithTransitions(source.clips, current.transitions);
                source = { ...source, clips: source.clips.map((clip, clipIndex) => ({ ...clip, startMs: rows[clipIndex].start, gapBeforeMs: undefined })) };
            }
            const cut = applyCutEdit(source, edit);
            if (cut === source) return current;
            const transitions = normalizeCutTransitions(cut.clips, current.transitions);
            return { ...current, cut, transitions };
        });
    }

    function historyStep(direction: "undo" | "redo") {
        setSelectedTimelineItem(null);
        setMixPreview(null);
        setError("");
        setFramingPreview(null);
        setPlaying(false);
        setHistory((current) => {
            const { agentRequest, agentQueue, agentResults, autoClipConnectionIds, audioConnectionsSynced } = current.present;
            const restore = (doc: CanvasCutDocument) => ({ ...doc, agentRequest, agentQueue, agentResults, autoClipConnectionIds, audioConnectionsSynced });
            if (direction === "undo") {
                if (!current.past.length) return current;
                return { past: current.past.slice(0, -1), present: restore(current.past.at(-1)!), future: [current.present, ...current.future] };
            }
            if (!current.future.length) return current;
            return { past: [...current.past, current.present], present: restore(current.future[0]), future: current.future.slice(1) };
        });
    }

    function changeSelectedOverlay(edit: CutEdit) {
        if (edit.type !== "overlay") return;
        const nextOverlay = edit.overlay;
        if (nextOverlay === null) {
            change({ type: "overlays", overlays: overlays.filter((_, index) => index !== selectedOverlayIndexSafe) });
            setSelectedOverlayIndex(Math.max(0, selectedOverlayIndexSafe - 1));
            return;
        }
        change({
            type: "overlays",
            overlays: overlays.map((overlay, index) => (index === selectedOverlayIndexSafe ? { ...nextOverlay, id: nextOverlay.id ?? overlay.id ?? crypto.randomUUID() } : overlay)),
        });
    }

    function deleteSelectedTimelineItem() {
        const selection = selectedTimelineItem;
        if (!selection) return false;
        if (selection.kind === "video") change({ type: "remove", id: selection.id });
        else if (selection.kind === "source") change({ type: "volume", id: selection.id, value: 0 });
        else if (selection.kind === "overlay") {
            change({ type: "overlays", overlays: overlays.filter((_, index) => index !== selection.index) });
            setSelectedOverlayIndex(Math.max(0, Math.min(selection.index, overlays.length - 2)));
        } else if (selection.kind === "caption") {
            change({ type: "captions", cues: cues.filter((cue) => cue.id !== selection.id) });
            if (cueTarget.id === selection.id) setCueTarget({ startMs: position, serial: cueTarget.serial + 1 });
        } else if (selection.kind === "text") {
            removeTextLayer(selection.id);
        } else if (selection.kind === "music") {
            change({ type: "music", music: null });
        } else if (selection.kind === "audio") {
            change({ type: "removeAudioLayer", id: selection.id });
        }
        setSelectedTimelineItem(null);
        return true;
    }

    deleteKeyHandler.current = (event) => {
        if (disabled || event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
        if (event.key !== "Delete" && event.key !== "Backspace") return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (target?.closest("input:not([data-cut-playhead]), textarea, video, select, [role=slider]:not([data-cut-playhead]), [role=combobox], [role=radio], [contenteditable=true], .ant-modal-root, .ant-popover, .ant-dropdown")) return;
        if (!active && !selectedTimelineItem) return;
        event.preventDefault();
        if (event.repeat) return;
        if (!deleteSelectedTimelineItem() && active) change({ type: "remove", id: active.clip.id });
    };

    function seek(ms: number) {
        setFramingPreview(null);
        setPlaying(false);
        setSelectedTimelineItem(null);
        setHead(Math.max(0, Math.min(duration, ms)));
        setSeekSerial((current) => current + 1);
    }

    function beginTimelineResize(event: ReactPointerEvent<HTMLDivElement>) {
        if (event.button !== 0) return;
        const shell = timelineShellRef.current;
        if (!shell) return;
        event.preventDefault();
        const startHeight = shell.getBoundingClientRect().height;
        const startY = event.clientY;
        const minHeight = 160;
        const maxHeight = Math.max(minHeight, (shell.parentElement?.clientHeight ?? window.innerHeight) - 160);
        function move(pointer: PointerEvent) {
            setTimelineHeight(Math.max(minHeight, Math.min(maxHeight, Math.round(startHeight + startY - pointer.clientY))));
        }
        function finish() {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", finish);
            window.removeEventListener("pointercancel", finish);
        }
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", finish);
        window.addEventListener("pointercancel", finish);
    }

    function togglePlayback() {
        if (!duration || disabled) return;
        if (!playing) setSelectedTimelineItem(null);
        if (!playing && position >= duration) seek(0);
        setPlaying(!playing);
    }

    function stepFrame(delta: number) {
        seek(Math.round(((Math.round((position * CUT_FPS) / 1000) + delta) * 1000) / CUT_FPS));
    }

    function openCaptions(time: number, id?: string) {
        seek(time);
        setCueTarget((current) => ({ id, startMs: time, serial: current.serial + 1 }));
        setPanel("captions");
        if (id) {
            setSelectedTextId(null);
            setSelectedTimelineItem({ kind: "caption", id });
        }
    }

    function fail(reason: unknown) {
        setPlaying(false);
        setError(reason instanceof Error ? reason.message : String(reason));
    }

    function settleRequest(entry: CutRequest, status: CutResult["status"]) {
        setHistory((current) => ({ ...current, present: finishCutRequest(current.present, entry, status) }));
    }

    async function runTask(label: string, task: (signal: AbortSignal, report: (progress: CutRenderProgress) => void) => Promise<void>) {
        if (pending.current) return;
        const controller = new AbortController();
        pending.current = controller;
        const entry = executing.current;
        let status: CutResult["status"] = "completed";
        setPlaying(false);
        setError("");
        progressStore.setState({ kind: "indeterminate", label }, true);
        try {
            await task(controller.signal, (progress) => {
                if (!controller.signal.aborted && pending.current === controller) progressStore.setState(progress, true);
            });
        } catch (reason) {
            status = "failed";
            if (!controller.signal.aborted) fail(reason);
        } finally {
            pending.current = null;
            if (entry) {
                executing.current = null;
                settleRequest(entry, controller.signal.aborted ? "cancelled" : status);
            }
            progressStore.setState(null, true);
        }
    }

    async function importFile(file: File | undefined, kind: "video" | "audio" | "voice" | "ambience" | "overlay", dropTime?: number, replaceOverlayIndex?: number, track?: number) {
        if (!file) return;
        void runTask(`正在导入 ${file.name}`, async (signal) => {
            const mediaType = kind === "video" || kind === "overlay" ? "video" : "audio";
            if (!file.type.startsWith(`${mediaType}/`)) throw new Error(mediaType === "audio" ? "请选择音频文件" : "请选择视频文件");
            const durationMs = await probeMediaDurationMs(file);
            if (!durationMs) throw new Error(`无法读取「${file.name}」的时长`);
            const resource = await uploadResourceFile(file, mediaType, { fileName: file.name, durationMs, signal });
            signal.throwIfAborted();
            const payload: InsertAssetPayload =
                mediaType === "video"
                    ? { kind: "video", url: resourceFileUrl(resource.id), storageKey: `resource:${resource.id}`, title: file.name, durationMs, bytes: file.size, mimeType: file.type || "video/mp4", width: resource.width, height: resource.height }
                    : { kind: "audio", url: resourceFileUrl(resource.id), storageKey: `resource:${resource.id}`, title: file.name, durationMs, bytes: file.size, mimeType: file.type || "audio/mpeg" };
            const created = await insertCutAssets([payload], nodeId);
            const asset = created.map(canvasCutAssetFromNode).find(Boolean);
            if (!asset) throw new Error("素材没有落到画布节点");
            mutateDocument((current) => {
                let next = upsertCanvasCutSource(current, asset);
                const currentDuration = cutLayoutWithTransitions(current.cut.clips, current.transitions).reduce((max, row) => Math.max(max, row.end), 0);
                const at = dropTime ?? (position < currentDuration ? position : 0);
                let cut = next.cut;
                if (kind === "overlay") {
                    const currentOverlays = cutOverlays(cut);
                    const replaced = replaceOverlayIndex === undefined ? undefined : currentOverlays[replaceOverlayIndex];
                    const overlay: CutOverlay = replaced
                        ? { ...replaced, asset, durationMs: Math.min(replaced.durationMs, asset.durationMs) }
                        : {
                              id: crypto.randomUUID(),
                              asset,
                              startMs: at,
                              track,
                              durationMs: Math.min(Math.max(0, currentDuration - at), asset.durationMs),
                              corner: (["tr", "br", "bl", "tl"] as const)[currentOverlays.length % 4],
                              scale: 0.35,
                          };
                    const nextOverlays = replaced ? currentOverlays.map((item, itemIndex) => (itemIndex === replaceOverlayIndex ? overlay : item)) : [...currentOverlays, overlay];
                    cut = applyCutEdit(cut, { type: "overlays", overlays: nextOverlays });
                } else if (kind === "audio") {
                    cut =
                        dropTime !== undefined && cut.music
                            ? applyCutEdit(cut, { type: "audioLayer", layer: { id: crypto.randomUUID(), asset, role: "voice", startMs: dropTime, volume: 1, track } })
                            : applyCutEdit(cut, { type: "music", music: { asset, startMs: dropTime ?? 0, volume: 1, track } });
                } else if (kind === "voice" || kind === "ambience") {
                    cut = applyCutEdit(cut, { type: "audioLayer", layer: { id: crypto.randomUUID(), role: kind, asset, startMs: at, volume: 1 } });
                } else {
                    cut = applyCutEdit(cut, { type: "append", clip: wholeClip(asset, crypto.randomUUID()) });
                }
                return cut === next.cut ? next : { ...next, cut };
            });
            if (kind === "overlay") setSelectedOverlayIndex(replaceOverlayIndex ?? overlays.length);
        });
    }

    function exportCut() {
        void runTask("正在准备本机导出…", async (signal, report) => {
            const sequence = latest.current.cut;
            if (latest.current.lut && !gradeLut) throw new Error("LUT 文件尚未加载完成，请稍后再导出");
            const lutOption = latest.current.lut && gradeLut ? { cube: (latest.current.lut.intensity ?? 1) >= 1 ? gradeLut.cube : scaleCutLutCube(gradeLut.lut, latest.current.lut.intensity ?? 1) } : undefined;
            const { blob, durationMs } = await (
                await import("@/lib/canvas-clip/render")
            ).renderEpisodeCut(sequence, storageKey, latest.current.ratio, signal, report, false, {
                includeAudioTail: true,
                captionStyle: cutCaptionStyleWithOverride(latest.current.captionStyle, latest.current.captionStyleOverride),
                grade: latest.current.grade ?? null,
                texts: latest.current.texts,
                transitions: latest.current.transitions,
                bilingualSubtitles: latest.current.bilingualSubtitles ?? false,
                resolution: latest.current.resolution ?? "1080p",
                ...(lutOption ? { lut: lutOption } : {}),
            });
            signal.throwIfAborted();
            report({ kind: "indeterminate", label: "正在上传成片…" });
            const resource = await uploadResourceFile(blob, "video", { fileName: `${nodeTitle || "剪辑"}-成片.mp4`, durationMs, signal, idempotencyKey: crypto.randomUUID() });
            signal.throwIfAborted();
            const frame = cutFrameSize(latest.current.ratio, latest.current.resolution ?? "1080p");
            const videoNode = attachCutOutput(nodeId, { resourceId: resource.id, durationMs, width: frame.width, height: frame.height });
            if (!videoNode) throw new Error("找不到剪辑节点，无法回填成片");
            mutateDocument((current) => ({ ...current, output: { nodeId: videoNode.id, resourceId: resource.id, durationMs, exportedAt: new Date().toISOString() } }));
            downloadCutFile(blob, `${nodeTitle || "剪辑"}-成片.mp4`);
            void toast.success("成片已导出，并作为视频节点添加到画布");
        });
    }

    function exportAudio() {
        void runTask("正在导出音频…", async (signal, report) => {
            const { blob } = await (
                await import("@/lib/canvas-clip/render")
            ).renderEpisodeCut(latest.current.cut, storageKey, latest.current.ratio, signal, report, true, {
                includeAudioTail: true,
                transitions: latest.current.transitions,
            });
            signal.throwIfAborted();
            downloadCutFile(blob, `${nodeTitle || "剪辑"}-音频.m4a`);
            void toast.success("已导出音频（M4A）");
        });
    }

    function close() {
        if (pending.current) {
            pending.current.abort();
        }
        commitNow();
        onClose();
    }

    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape" && !event.defaultPrevented) {
                const target = event.target as HTMLElement | null;
                if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
                event.preventDefault();
                if (narrow && panel) setPanel(null);
                else close();
            }
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [commitNow, narrow, panel]);

    function dropMedia(files: File[]) {
        void runTask("正在导入素材…", async (signal) => {
            const payloads: InsertAssetPayload[] = [];
            for (const file of files) {
                const kind = file.type.split("/")[0];
                if (kind !== "audio" && kind !== "video" && kind !== "image") throw new Error(`不支持的素材：${file.name}`);
                const durationMs = kind === "image" ? undefined : await probeMediaDurationMs(file);
                if (kind !== "image" && !durationMs) throw new Error(`无法读取「${file.name}」的时长`);
                const resource = await uploadResourceFile(file, kind, { fileName: file.name, durationMs, signal });
                signal.throwIfAborted();
                const data = { title: file.name, storageKey: `resource:${resource.id}`, width: resource.width, height: resource.height, bytes: file.size, mimeType: file.type };
                const url = resourceFileUrl(resource.id);
                payloads.push(kind === "image" ? { ...data, kind, dataUrl: url } : { ...data, kind, url, durationMs });
            }
            await addMedia(payloads);
        });
    }

    async function addMedia(payloads: InsertAssetPayload[]) {
        const created = await insertCutAssets(payloads, nodeId);
        const assets = created.map(canvasCutAssetFromNode).filter((asset): asset is CutAsset => Boolean(asset));
        mutateDocument((current) => {
            let next = current;
            for (const asset of assets) {
                if (next.sources.some((source) => sameCanvasCutSource(source, asset))) continue;
                next = upsertCanvasCutSource(next, asset);
                next = withConnectedCanvasCutClip(next, asset);
            }
            return next;
        });
        if (assets.length !== payloads.length) throw new Error(`已导入 ${assets.length}/${payloads.length} 项，请检查素材是否已保存为图片、音频或视频`);
    }

    function handlePickerInsert(payloads: InsertAssetPayload[]) {
        void (async () => {
            try {
                await addMedia(payloads);
                setPickerOpen(false);
            } catch (reason) {
                fail(reason);
            }
        })();
    }

    function addSourceAsset(asset: CutAsset, mode: "append" | "music" | "voice" | "ambience") {
        if (mode === "append") {
            change({ type: "append", clip: wholeClip(asset, crypto.randomUUID()) });
            seek(duration);
            setPanel("media");
            return;
        }
        if (mode === "music") {
            change({ type: "music", music: { asset, startMs: position < duration ? position : 0, volume: 1 } });
            setSettingsTab("mix");
            setPanel("settings");
            return;
        }
        change({
            type: "audioLayer",
            layer: { id: crypto.randomUUID(), role: mode, asset, startMs: position < duration ? position : 0, volume: 1 },
        });
        setSettingsTab("mix");
        setPanel("settings");
    }

    function onMix() {
        if (mixUrl && !executing.current) {
            setPlaying(false);
            setMixPreview(null);
            return;
        }
        void runTask("正在渲染混音试听…", async (signal, report) => {
            const input = latest.current;
            const { blob } = await (
                await import("@/lib/canvas-clip/render")
            ).renderEpisodeCut(input.cut, storageKey, input.ratio, signal, report, true, {
                includeAudioTail: true,
                transitions: input.transitions,
            });
            signal.throwIfAborted();
            if (!sameCutAudioInput(latest.current, input)) throw new Error("时间线已变更，请重新混音");
            setMixPreview({ input, url: URL.createObjectURL(blob) });
            setSelectedTimelineItem(null);
            if (position >= duration) seek(0);
            setPlaying(true);
        });
    }

    function addTextLayer() {
        if (!duration) return;
        const startMs = Math.min(position, Math.max(0, duration - 1000));
        const endMs = Math.min(duration, startMs + 3000);
        const id = crypto.randomUUID();
        mutateDocument((current) => ({
            ...current,
            texts: [...(current.texts ?? []), { id, text: "输入标题文字", startMs, endMs, styleId: CUT_TEXT_PRESETS[0].id }],
        }));
        setSelectedTextId(id);
        setSelectedTimelineItem({ kind: "text", id });
    }

    function updateTextLayer(id: string, patch: Partial<CutTextLayer>) {
        mutateDocument((current) => ({ ...current, texts: (current.texts ?? []).map((layer) => (layer.id === id ? { ...layer, ...patch } : layer)) }));
    }

    function removeTextLayer(id: string) {
        mutateDocument((current) => ({ ...current, texts: (current.texts ?? []).filter((layer) => layer.id !== id) }));
        if (selectedTextId === id) setSelectedTextId(null);
    }

    function selectTextLayer(id: string | null) {
        setSelectedTextId(id);
        if (id) {
            setPanel("text");
            setSelectedTimelineItem({ kind: "text", id });
        } else if (selectedTimelineItem?.kind === "text") {
            setSelectedTimelineItem(null);
        }
    }

    function deleteTextLayer(id: string) {
        removeTextLayer(id);
        if (selectedTimelineItem?.kind === "text" && selectedTimelineItem.id === id) setSelectedTimelineItem(null);
    }

    function selectCaptionLayer(id: string | null) {
        if (!id) {
            if (selectedTimelineItem?.kind === "caption") setSelectedTimelineItem(null);
            return;
        }
        const target = cues.find((item) => item.id === id);
        if (!target) return;
        setSelectedTextId(null);
        setCueTarget((current) => ({ id, startMs: target.startMs, serial: current.serial + 1 }));
        setPanel("captions");
        setSelectedTimelineItem({ kind: "caption", id });
    }

    function updateCaptionLayer(id: string, patch: Partial<Pick<CutCue, "text" | "x" | "y" | "fontScale">>) {
        const target = cues.find((item) => item.id === id);
        if (!target) return;
        const next = { ...target, ...patch };
        if (patch.text !== undefined) next.text = patch.text.trim();
        if (!next.text) return;
        try {
            change({ type: "captions", cues: editedCueTrack(cues, [next], duration) });
        } catch (reason) {
            fail(reason);
        }
    }

    function deleteCaptionLayer(id: string) {
        change({ type: "captions", cues: cues.filter((item) => item.id !== id) });
        if (selectedTimelineItem?.kind === "caption" && selectedTimelineItem.id === id) setSelectedTimelineItem(null);
        if (cueTarget.id === id) setCueTarget({ startMs: position, serial: cueTarget.serial + 1 });
    }

    function addAnnotation() {
        const text = annotationDraft.trim();
        if (!text) return;
        mutateDocument((current) => ({
            ...current,
            annotations: [...(current.annotations ?? []), { id: crypto.randomUUID(), timeMs: Math.round(position), text }].sort((left, right) => left.timeMs - right.timeMs),
        }));
        setAnnotationDraft("");
        setAnnotationOpen(false);
    }

    function removeAnnotation(id: string) {
        mutateDocument((current) => ({ ...current, annotations: (current.annotations ?? []).filter((annotation) => annotation.id !== id) }));
    }

    function updateGrade(next: CanvasColorGrade | null) {
        if (gradeScopeActive === "clip" && selected) {
            mutateDocument((current) => ({
                ...current,
                cut: { ...current.cut, clips: current.cut.clips.map((clip) => (clip.id === selected.id ? { ...clip, grade: next } : clip)) },
            }));
            return;
        }
        mutateDocument((current) => ({ ...current, grade: next }));
    }

    function saveCurrentGrade() {
        if (isNeutralCutGrade(grade)) {
            void toast.warning("当前是原片，先在官方预设或自定义参数里调一个颜色");
            return;
        }
        const name = `我的预设 ${(cutDocument.savedGrades?.length ?? 0) + 1}`;
        mutateDocument((current) => ({
            ...current,
            savedGrades: [...(current.savedGrades ?? []), { id: crypto.randomUUID(), name, grade: { ...(grade ?? NEUTRAL_CUT_GRADE) } }],
        }));
        void toast.success(`已保存为「${name}」，可在「我的」里再次套用`);
    }

    function setBoundaryTransition(kind: CutTransitionKind | null, durationMs?: number) {
        if (!boundaryChoice) return;
        const afterClipId = boundaryChoice.afterClipId;
        if (kind) {
            const afterClip = cutDocument.cut.clips.find((clip) => clip.id === afterClipId);
            if (cutUsesFreePositions(cutDocument.cut.clips)) {
                void toast.warning("自由定位后的主轨暂不支持转场");
                return;
            }
            if (afterClip?.gapBeforeMs) {
                void toast.warning("该片段前面有空白，先把它拖到上一片段末尾再添加转场");
                return;
            }
        }
        const applyTransition = (current: CanvasCutDocument): CanvasCutDocument | null => {
            const clips = current.cut.clips;
            const clipIndex = clips.findIndex((clip) => clip.id === afterClipId);
            const before = clips[clipIndex - 1];
            const after = clips[clipIndex];
            if (!before || !after) return current;
            const oldLayout = cutLayoutWithTransitions(clips, current.transitions);
            const oldRowIndex = oldLayout.findIndex((row) => row.clip.id === afterClipId);
            const oldTransition = oldLayout[oldRowIndex]?.transition;
            const oldOverlap = oldTransition?.durationMs ?? 0;
            const oldBoundary = oldLayout[oldRowIndex]?.start ?? 0;
            const maxDuration = Math.floor(Math.min(clipDuration(before), clipDuration(after)) / 2);
            const nextDuration = Math.min(maxDuration, Math.max(MIN_CUT_MS, Math.round(durationMs ?? oldTransition?.durationMs ?? 500)));
            const nextTransitions = (current.transitions ?? []).filter((transition) => transition.afterClipId !== afterClipId);
            if (kind && maxDuration >= MIN_CUT_MS) nextTransitions.push({ beforeClipId: before.id, afterClipId: after.id, kind, durationMs: nextDuration });
            const transitions = normalizeCutTransitions(clips, nextTransitions) ?? [];
            const nextOverlap = transitions.find((transition) => transition.afterClipId === afterClipId)?.durationMs ?? 0;
            const delta = nextOverlap - oldOverlap;
            if (!delta) return { ...current, transitions };
            const shift = <T extends { startMs: number }>(row: T) => shiftTransitionRow(row, oldBoundary, delta, afterClipId, oldOverlap);
            const captions = shiftTransitionCaptions(current.cut.captions, oldBoundary, delta, current.fps, afterClipId, oldOverlap);
            if (captions === null) return null;
            const music = current.cut.music && shift(current.cut.music);
            const audioLayers = current.cut.audioLayers?.map(shift);
            const overlays = cutOverlays(current.cut).map(shift);
            const texts = current.texts?.map(shift);
            return { ...current, transitions, cut: { ...current.cut, captions, music, audioLayers, overlays, overlay: null }, texts };
        };
        const next = applyTransition(cutDocument);
        if (!next) {
            void toast.warning("转场会覆盖字幕，请缩短转场或先调整字幕");
            return;
        }
        mutateDocument((current) => (current === cutDocument ? next : (applyTransition(current) ?? current)));
    }

    function smartSplitActiveClip() {
        const clip = executing.current ? requestedClip : active?.clip;
        if (!clip || disabled) return;
        void runTask("正在分析画面切换点…", async (signal) => {
            const blob = await cutAssetBlob(clip.asset, storageKey);
            signal.throwIfAborted();
            const span = clip.outMs - clip.inMs;
            const step = Math.max(250, Math.round(span / 48));
            const times: number[] = [];
            for (let time = clip.inMs; time < clip.outMs; time += step) times.push(time);
            times.push(clip.outMs);
            if (times.length < 3) throw new Error("片段太短，无法进行智能分割");
            const { frames } = await captureVideoFrames(blob, times, 64);
            signal.throwIfAborted();
            if (frames.length < 3) throw new Error("读取到的画面不足，无法进行智能分割");
            const signatures: number[][] = [];
            for (const frame of frames) {
                const bitmap = await createImageBitmap(frame.blob);
                const canvas = document.createElement("canvas");
                canvas.width = 16;
                canvas.height = 16;
                const context = canvas.getContext("2d");
                if (!context) throw new Error("浏览器无法创建图片画布");
                context.drawImage(bitmap, 0, 0, 16, 16);
                bitmap.close();
                const pixels = context.getImageData(0, 0, 16, 16).data;
                const signature: number[] = [];
                for (let index = 0; index < pixels.length; index += 4) signature.push(Math.round(0.299 * pixels[index] + 0.587 * pixels[index + 1] + 0.114 * pixels[index + 2]));
                signatures.push(signature);
            }
            const diffs = signatures.map((signature, index) => (index === 0 ? 0 : sceneSignatureDifference(signatures[index - 1], signature)));
            const candidateTimes = smartSplitTimes(
                frames.map((frame) => frame.timeMs),
                diffs,
            );
            const offsets = candidateTimes.map((time) => clipOffsetAt(clip, time)).filter((offset) => canSplitClip(clip, offset));
            if (!offsets.length) throw new Error("没有检测到明显的镜头切换点");
            if (!latest.current.cut.clips.includes(clip)) throw new Error("片段已变更，请重新分割");
            mutateDocument((current) => {
                if (!current.cut.clips.includes(clip)) return current;
                let cut = current.cut;
                for (const offset of [...offsets].sort((left, right) => right - left)) {
                    const next = applyCutEdit(cut, { type: "split", id: clip.id, offsetMs: offset, newId: crypto.randomUUID() });
                    if (next !== cut) cut = next;
                }
                if (cut === current.cut) return current;
                return { ...current, cut, transitions: normalizeCutTransitions(cut.clips, current.transitions) };
            });
            void toast.success(`智能分割：已添加 ${offsets.length} 个切点`);
        });
    }

    function separateActiveClipAudio() {
        const clip = executing.current ? requestedClip : active?.clip;
        if (!clip || disabled) return;
        const ratio = latest.current.ratio;
        void runTask("正在准备声音分离…", async (signal, report) => {
            const { renderEpisodeCut } = await import("@/lib/canvas-clip/render");
            const source = { ...clip, startMs: 0, track: undefined, gapBeforeMs: undefined, volume: 1 };
            const { blob } = await renderEpisodeCut({ clips: [source], music: null }, storageKey, ratio, signal, report, true);
            signal.throwIfAborted();
            const outputs = await separateAudioStems(blob, "both", signal, (progress) => {
                const label = progress.phase === "reading" ? "正在读取音频…" : progress.phase === "model" ? "正在上传音频，等待分离…" : progress.phase === "inference" ? "正在下载分离音轨…" : "正在保存分离结果…";
                report({ kind: "determinate", label, percent: progress.percent });
            });
            signal.throwIfAborted();
            const assets: CanvasCutStemAsset[] = [];
            for (const output of outputs) {
                const label = AUDIO_STEM_LABELS[output.stem];
                report({ kind: "indeterminate", label: `正在保存分离结果：${label}…` });
                const file = new File([output.blob], `${clip.asset.name} - ${label}.wav`, { type: "audio/wav" });
                const durationMs = await probeMediaDurationMs(file);
                if (!durationMs) throw new Error(`无法读取${label}音轨的时长`);
                signal.throwIfAborted();
                const resource = await uploadResourceFile(file, "audio", {
                    fileName: file.name,
                    durationMs,
                    signal,
                });
                signal.throwIfAborted();
                const created = await insertCutAssets(
                    [
                        {
                            kind: "audio",
                            url: resourceFileUrl(resource.id),
                            storageKey: `resource:${resource.id}`,
                            title: `${clip.asset.name} · ${label}`,
                            durationMs,
                            bytes: output.blob.size,
                            mimeType: output.blob.type || "audio/wav",
                        },
                    ],
                    nodeId,
                );
                const asset = created.map(canvasCutAssetFromNode).find(Boolean);
                if (!asset) throw new Error(`无法加入${label}素材`);
                assets.push({ ...asset, stemOf: clip.asset.id, stem: output.stem });
            }
            signal.throwIfAborted();
            const current = latest.current;
            const next = placeCanvasCutStems(current, clip, assets);
            mutateDocument((document) => (document === current ? next : placeCanvasCutStems(document, clip, assets)));
            setMixPreview(null);
            if (next.cut !== current.cut) {
                void toast.success("人声和伴奏已加入时间轴");
            } else {
                void toast.warning("声音分离完成，结果已保存到素材池，请手动加入时间轴");
            }
        });
    }

    function smartRoughCutActiveClip() {
        const clip = executing.current ? requestedClip : active?.clip;
        if (!clip || disabled) return;
        void runTask("正在分析原声静音段…", async (signal) => {
            const blob = await cutAssetBlob(clip.asset, storageKey);
            signal.throwIfAborted();
            const context = new AudioContext();
            try {
                const buffer = await context.decodeAudioData(await blob.arrayBuffer());
                signal.throwIfAborted();
                const startSample = Math.max(0, Math.floor((clip.inMs / 1000) * buffer.sampleRate));
                const endSample = Math.min(buffer.length, Math.max(startSample, Math.ceil((clip.outMs / 1000) * buffer.sampleRate)));
                const length = endSample - startSample;
                if (length <= 0) throw new Error("片段范围无法读取音频");
                const mono = new Float32Array(length);
                for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
                    const data = buffer.getChannelData(channel);
                    for (let index = 0; index < length; index++) mono[index] += data[startSample + index] / buffer.numberOfChannels;
                }
                const silences = findSilenceRanges(mono, buffer.sampleRate).map(([start, end]) => [start + clip.inMs, end + clip.inMs] as [number, number]);
                if (!silences.length) throw new Error("没有检测到明显的静音段");
                const pieces = cutClipAroundSilences(clip, silences, () => crypto.randomUUID());
                if (!pieces.length || (pieces.length === 1 && pieces[0].inMs === clip.inMs && pieces[0].outMs === clip.outMs)) throw new Error("没有检测到可剪掉的静音段");
                let pieceStart = clip.startMs;
                const positionedPieces = pieces.map((piece) => {
                    if (pieceStart === undefined) return piece;
                    const startMs = pieceStart;
                    pieceStart += clipDuration(piece);
                    return { ...piece, startMs, gapBeforeMs: undefined };
                });
                if (!latest.current.cut.clips.includes(clip)) throw new Error("片段已变更，请重新粗剪");
                mutateDocument((current) => {
                    const index = current.cut.clips.indexOf(clip);
                    if (index < 0) return current;
                    const clips = [...current.cut.clips.slice(0, index), ...positionedPieces, ...current.cut.clips.slice(index + 1)];
                    return { ...current, cut: { ...current.cut, clips }, transitions: normalizeCutTransitions(clips, current.transitions) };
                });
                void toast.success(`智能粗剪：剪掉 ${silences.length} 段静音，当前片段分为 ${pieces.length} 段`);
            } finally {
                await context.close().catch(() => undefined);
            }
        });
    }

    function applyGradeReference(file: File | undefined) {
        if (!file) return;
        if (/\.cube$/i.test(file.name)) {
            applyLutFile(file);
            return;
        }
        if (!file.type.startsWith("image/")) {
            void toast.warning("只支持参考图片或 .cube 3D LUT");
            return;
        }
        void runTask("正在分析参考图…", async () => {
            const bitmap = await createImageBitmap(file);
            const canvas = document.createElement("canvas");
            canvas.width = 64;
            canvas.height = 64;
            const context = canvas.getContext("2d", { willReadFrequently: true });
            if (!context) throw new Error("浏览器无法创建图片画布");
            context.drawImage(bitmap, 0, 0, 64, 64);
            bitmap.close();
            const grade = gradeFromImagePixels(context.getImageData(0, 0, 64, 64).data);
            if (!grade) throw new Error("无法读取参考图颜色");
            updateGrade(grade);
            setGradeView("presets");
            void toast.success("已按参考图生成调色参数，可在「自定义参数」里微调");
        });
    }

    function applyLutFile(file: File) {
        void runTask("正在读取 LUT…", async (signal) => {
            const cube = await file.text();
            signal.throwIfAborted();
            const lut = parseCutLutCube(cube);
            const resource = await uploadResourceFile(file, "file", { fileName: file.name, signal, idempotencyKey: crypto.randomUUID() });
            signal.throwIfAborted();
            setGradeLut({ lut, cube });
            setLutIntensityDraft(null);
            mutateDocument((current) => ({ ...current, lut: { name: file.name, resourceId: resource.id, size: lut.size, intensity: current.lut?.intensity ?? 1 } }));
            void toast.success(`已应用 LUT · ${file.name}（${lut.size}³）`);
        });
    }

    function startSubtitleGeneration(language: CutCaptionLanguage | undefined) {
        if (disabled || !duration) return;
        void runTask("正在准备生成字幕…", async (signal, report) => {
            const input = latest.current;
            const { blob, durationMs: renderedDurationMs } = await (
                await import("@/lib/canvas-clip/render")
            ).renderEpisodeCut(input.cut, storageKey, input.ratio, signal, report, true, {
                includeAudioTail: true,
                transitions: input.transitions,
            });
            signal.throwIfAborted();
            const cues = await transcribeCutAudio(
                blob,
                { model: "whisper-tiny-en", language: language === "en" ? "en" : "auto" },
                signal,
                (progress) => {
                    report(progress.percent === undefined ? { kind: "indeterminate", label: progress.label } : { kind: "determinate", label: progress.label, percent: progress.percent });
                },
                renderedDurationMs,
            );
            signal.throwIfAborted();
            if (!cues.length) throw new Error("没有识别到语音内容；请确认片段中有清晰的人声");
            if (!applyCanvasCutTranscription(latest.current, input, cues)) throw new Error("时间线或字幕语言已变更，请重新生成字幕");
            mutateDocument((current) => applyCanvasCutTranscription(current, input, cues) ?? current);
            setCueTarget((target) => ({ startMs: 0, serial: target.serial + 1 }));
            void toast.success(`已生成 ${cues.length} 条字幕，可在字幕列表里继续校对`);
        });
    }

    function generateSubtitles() {
        if (disabled || !duration) return;
        const start = () => startSubtitleGeneration(cutDocument.captionLanguage);
        if (cutDocument.cut.captions?.length) {
            modal.confirm({ className: "canvas-cut-confirm", title: "重新生成字幕？", content: "生成的新字幕会替换当前字幕轨，原有字幕将被覆盖。", okText: "生成字幕", cancelText: "取消", onOk: start });
        } else {
            start();
        }
    }

    const smartActions = [
        { key: "captions", label: "生成字幕", icon: <Captions />, disabled: disabled || !duration, onClick: () => setCaptionDialogLanguage(cutDocument.captionLanguage ?? "auto") },
        { key: "split", label: "智能分割", icon: <Sparkles />, disabled: !active || disabled, title: "本地检测画面切换点并拆分当前片段", onClick: smartSplitActiveClip },
        { key: "audio", label: "声音分离", icon: <AudioLines />, disabled: !active || disabled, title: "把当前片段的声音分离为人声与伴奏", onClick: separateActiveClipAudio },
        { key: "rough", label: "智能粗剪", icon: <Scissors />, disabled: !active || disabled, title: "按原声静音段自动剪短当前片段（本地分析）", onClick: smartRoughCutActiveClip },
    ];
    return createPortal(
        <ConfigProvider
            getPopupContainer={(trigger) => deskRef.current ?? trigger ?? document.body}
            theme={{
                algorithm: antdTheme.darkAlgorithm,
                token: { colorPrimary: "#2dd4bf", colorBgElevated: "#1c1d1f", colorBgContainer: "#17181a", colorBorder: "#303134", colorText: "#f4f4f5" },
            }}
        >
            <div
                ref={deskRef}
                className="episode-cut canvas-cut-desk"
                data-canvas-cut-desk
                onDragOver={(event) => {
                    if (event.dataTransfer.types.includes("Files")) {
                        event.preventDefault();
                        event.stopPropagation();
                    }
                }}
                onDropCapture={(event) => {
                    const files = Array.from(event.dataTransfer.files);
                    if (!files.length) return;
                    const lane = (event.target as HTMLElement).closest<HTMLElement>("[data-cut-track-kind]");
                    if (!disabled && files.length === 1 && lane && cutFileDropLane(lane.className, lane.getAttribute("data-cut-track-kind"), files[0].type, duration)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (!disabled) dropMedia(files);
                }}
                onDrop={(event) => event.stopPropagation()}
                data-canvas-no-zoom
                aria-label="画布剪辑台"
                role="dialog"
                aria-modal="true"
                tabIndex={-1}
                onKeyDown={(event) => {
                    const target = event.target as HTMLElement;
                    if (disabled || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || !event.currentTarget.contains(target)) return;
                    if (target.closest("input:not([data-cut-playhead]), textarea, video, select, [role=slider]:not([data-cut-playhead]), [role=combobox], [role=radio], [contenteditable=true], .ant-modal-root")) return;
                    const key = event.key.toLowerCase();
                    if (event.metaKey || event.ctrlKey) {
                        if (key === "b" && !event.shiftKey && active) {
                            event.preventDefault();
                            const offsetMs = position - active.start;
                            if (!event.repeat && canSplitClip(active.clip, offsetMs)) change({ type: "split", id: active.clip.id, offsetMs, newId: crypto.randomUUID() });
                        } else if (key === "z" || (key === "y" && !event.shiftKey)) {
                            event.preventDefault();
                            const redo = event.shiftKey || key === "y";
                            if (redo ? history.future.length : history.past.length) historyStep(redo ? "redo" : "undo");
                        }
                        return;
                    }
                    if (key === "delete" || key === "backspace") {
                        if (!active && !selectedTimelineItem) return;
                        event.preventDefault();
                        if (event.repeat) return;
                        if (!deleteSelectedTimelineItem() && active) change({ type: "remove", id: active.clip.id });
                    } else if (event.code === "Space") {
                        event.preventDefault();
                        if (!event.repeat) togglePlayback();
                    } else if (duration && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
                        event.preventDefault();
                        stepFrame((event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 10 : 1));
                    }
                }}
            >
                <header className="canvas-cut-header">
                    <div className="canvas-cut-heading">
                        <Clapperboard className="size-4" aria-hidden />
                        <h2 title={nodeTitle || "剪辑"}>{nodeTitle || "剪辑"}</h2>
                        {leaseState.remote && (
                            <span className="canvas-cut-lease" role="status">
                                其他设备正在编辑
                            </span>
                        )}
                    </div>
                    {onAskAgent && (
                        <form
                            className="canvas-cut-ai"
                            onSubmit={(event) => {
                                event.preventDefault();
                                const text = aiPrompt.trim();
                                if (!text || disabled) return;
                                commitNow();
                                onAskAgent(
                                    `${text}\n剪辑台上下文：${JSON.stringify({ nodeId, positionMs: position, clipId: selected?.id, selection: selectedTimelineItem, overlayId: selectedTimelineItem?.kind === "overlay" ? overlays[selectedTimelineItem.index]?.id : undefined })}`,
                                );
                                setAiPrompt("");
                            }}
                        >
                            <Sparkles aria-hidden />
                            <input aria-label="告诉 AI 你想怎么剪" placeholder="告诉我你想怎么剪？" value={aiPrompt} onChange={(event) => setAiPrompt(event.target.value)} />
                            <button type="submit" aria-label="发送给 AI" disabled={disabled || !aiPrompt.trim()}>
                                <ArrowRight aria-hidden />
                            </button>
                        </form>
                    )}
                    <div className="canvas-cut-actions">
                        <Dropdown
                            trigger={["click"]}
                            disabled={disabled || !duration}
                            getPopupContainer={() => deskRef.current ?? document.body}
                            menu={{
                                items: [
                                    { key: "video", label: "导出成片 MP4", icon: <Download /> },
                                    { key: "audio", label: "仅导出音频 M4A", icon: <AudioLines /> },
                                ],
                                onClick: ({ key }) => {
                                    if (key === "video") exportCut();
                                    else if (key === "audio") exportAudio();
                                },
                            }}
                        >
                            <Button size="small" type="primary" icon={<Download />} disabled={disabled || !duration}>
                                导出成片
                                <ChevronDown className="size-3" aria-hidden />
                            </Button>
                        </Dropdown>
                        <Button size="small" type="text" icon={<X />} aria-label="关闭剪辑台" title="关闭剪辑台（Esc）" onClick={close} />
                    </div>
                </header>
                <CutTaskProgress store={progressStore} onCancel={() => pending.current?.abort()} />
                {error && (
                    <p className="cut-notice" role="alert">
                        {error}
                    </p>
                )}
                <div className="canvas-cut-body">
                    <div className="canvas-cut-workspace">
                        <nav className="canvas-cut-rail" aria-label="剪辑工具">
                            {PANELS.map((item) => {
                                const Icon = item.icon;
                                return (
                                    <button key={item.id} type="button" aria-pressed={panel === item.id} title={item.label} aria-label={item.label} onClick={() => setPanel(panel === item.id ? null : item.id)}>
                                        <Icon />
                                        <span>{item.id === "media" ? "素材" : item.id === "grade" ? "调色" : item.label}</span>
                                    </button>
                                );
                            })}
                            <span className="canvas-cut-rail-spacer" />
                            <button type="button" aria-pressed={panel === "settings"} title="剪辑设置" aria-label="剪辑设置" onClick={() => setPanel(panel === "settings" ? null : "settings")}>
                                <Settings2 />
                                <span>设置</span>
                            </button>
                        </nav>
                        <aside hidden={!panel} className="canvas-cut-panel" aria-label={`${PANELS.find((item) => item.id === panel)?.label ?? "剪辑设置"}面板`}>
                            <button type="button" className="canvas-cut-collapse" title="收起面板" aria-label="收起面板" onClick={() => setPanel(null)}>
                                <PanelLeftClose />
                            </button>
                            {panel === "media" && (
                                <div className="canvas-cut-pane">
                                    <div className="canvas-cut-media-heading">
                                        <h3>画布资源</h3>
                                        <button type="button" onClick={() => setPickerOpen(true)}>
                                            <Plus aria-hidden />
                                            资产库
                                        </button>
                                        <button type="button" aria-label="导入本机视频" onClick={() => videoInput.current?.click()}>
                                            导入视频
                                        </button>
                                    </div>
                                    <div className="canvas-cut-media-filters">
                                        <Select
                                            size="small"
                                            variant="borderless"
                                            aria-label="素材类型"
                                            value={mediaKind}
                                            options={[
                                                { value: "all", label: "全部" },
                                                { value: "video", label: "视频" },
                                                { value: "audio", label: "音频" },
                                                { value: "image", label: "图片" },
                                            ]}
                                            onChange={setMediaKind}
                                        />
                                        <label className="canvas-cut-media-search">
                                            <Search aria-hidden />
                                            <input type="search" aria-label="搜索素材" placeholder="搜索素材" value={mediaQuery} onChange={(event) => setMediaQuery(event.target.value)} />
                                        </label>
                                    </div>
                                    <div className="canvas-cut-media-grid">
                                        {standaloneSources.map((asset) => (
                                            <Fragment key={asset.id}>
                                                <div className="canvas-cut-media-card" key={asset.id}>
                                                    <div className="canvas-cut-media-thumb">
                                                        {asset.kind === "audio" ? <Music2 className="size-6" aria-hidden /> : <CanvasCutMediaThumb asset={asset} cacheKey={storageKey} />}
                                                        <span className="canvas-cut-media-badge">{formatClock(asset.durationMs)}</span>
                                                        {(asset.kind === "video" || asset.kind === "image") && (
                                                            <button type="button" className="canvas-cut-media-add" aria-label={`将 ${asset.name} 加入主轨`} title="添加到末尾" onClick={() => addSourceAsset(asset, "append")}>
                                                                <Plus />
                                                            </button>
                                                        )}
                                                        {asset.nodeId && !nodeById.has(asset.nodeId) && <span className="canvas-cut-media-missing">来源节点已删除</span>}
                                                    </div>
                                                    <span className="canvas-cut-media-name" title={asset.name}>
                                                        {asset.name}
                                                    </span>
                                                    {asset.kind === "audio" ? (
                                                        <span className="canvas-cut-media-actions">
                                                            <button type="button" onClick={() => addSourceAsset(asset, "music")}>
                                                                配乐
                                                            </button>
                                                            <button type="button" onClick={() => addSourceAsset(asset, "voice")}>
                                                                配音
                                                            </button>
                                                        </span>
                                                    ) : null}
                                                </div>

                                                {stemGroups.get(asset.id)?.length ? (
                                                    <div className="canvas-cut-stem-group">
                                                        <span className="canvas-cut-stem-heading">声音分离</span>
                                                        <div className="canvas-cut-stem-list">
                                                            {stemGroups.get(asset.id)!.map((stem) => (
                                                                <div className="canvas-cut-stem-card" key={stem.id}>
                                                                    <span title={stem.name}>{stem.stem === "vocals" ? "人声" : "伴奏"}</span>
                                                                    <div>
                                                                        <button type="button" onClick={() => addSourceAsset(stem, "voice")}>
                                                                            配音
                                                                        </button>
                                                                        <button type="button" onClick={() => addSourceAsset(stem, "music")}>
                                                                            配乐
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                ) : null}
                                            </Fragment>
                                        ))}
                                        {!visibleSources.length && <p className="canvas-cut-empty">{cutDocument.sources.length ? "没有匹配的素材。" : "还没有素材。点「资产库」添加素材，或回到画布把素材节点连到剪辑节点。"}</p>}
                                    </div>
                                </div>
                            )}
                            {panel === "captions" && (
                                <div className="canvas-cut-pane">
                                    <div className="canvas-cut-pane-tabs">
                                        <button type="button" aria-pressed={captionView === "edit"} onClick={() => setCaptionView("edit")}>
                                            字幕
                                        </button>
                                        <button type="button" aria-pressed={captionView === "style"} onClick={() => setCaptionView("style")}>
                                            样式
                                        </button>
                                    </div>
                                    {captionView === "edit" && (
                                        <div className="canvas-cut-caption-generate">
                                            <label>
                                                <span>字幕语言</span>
                                                <Select
                                                    size="small"
                                                    aria-label="字幕语言"
                                                    value={cutDocument.captionLanguage ?? "auto"}
                                                    onChange={(language: CutCaptionLanguage) => mutateDocument((current) => ({ ...current, captionLanguage: language }))}
                                                    options={CAPTION_LANGUAGE_OPTIONS}
                                                />
                                            </label>
                                            <Button size="small" type="primary" icon={<Sparkles />} disabled={disabled || !duration} onClick={generateSubtitles}>
                                                生成字幕
                                            </Button>
                                        </div>
                                    )}
                                    {captionView === "edit" && (
                                        <label className="canvas-cut-bilingual">
                                            <input type="checkbox" checked={Boolean(cutDocument.bilingualSubtitles)} onChange={(event) => mutateDocument((current) => ({ ...current, bilingualSubtitles: event.target.checked }))} />
                                            双语字幕
                                        </label>
                                    )}
                                    {captionView === "edit" ? (
                                        <CutCueTools
                                            key={`${cueTarget.serial}-${editingCue?.startMs}-${editingCue?.endMs}-${editingCue?.text ?? ""}-${editingCue?.translation ?? ""}`}
                                            cues={cues}
                                            target={cueTarget}
                                            duration={duration}
                                            position={position}
                                            disabled={disabled}
                                            filename={nodeTitle || "剪辑"}
                                            bilingual={Boolean(cutDocument.bilingualSubtitles)}
                                            onChange={(next) => change({ type: "captions", cues: next })}
                                            onSelect={openCaptions}
                                        />
                                    ) : (
                                        <>
                                            <p className="canvas-cut-pane-hint">字幕样式应用到整条字幕轨。</p>
                                            <div className="canvas-cut-chips" role="group" aria-label="字幕样式分类">
                                                {(
                                                    [
                                                        ["all", "全部"],
                                                        ["basic", "基础"],
                                                        ["film", "影视风格"],
                                                        ["life", "生活种草"],
                                                    ] as const
                                                ).map(([value, label]) => (
                                                    <button key={value} type="button" aria-pressed={captionCategory === value} onClick={() => setCaptionCategory(value)}>
                                                        {label}
                                                    </button>
                                                ))}
                                            </div>
                                            <div className="canvas-cut-preset-grid">
                                                {CUT_CAPTION_STYLES.filter((style) => captionCategory === "all" || (style.group ?? "basic") === captionCategory).map((style) => (
                                                    <button
                                                        key={style.id}
                                                        type="button"
                                                        className="canvas-cut-preset-card"
                                                        aria-pressed={cutCaptionStyleById(cutDocument.captionStyle).id === style.id}
                                                        onClick={() => {
                                                            setCaptionStylePreview(null);
                                                            mutateDocument((current) => ({ ...current, captionStyle: style.id === "default" ? undefined : style.id, captionStyleOverride: undefined }));
                                                        }}
                                                    >
                                                        <span className="canvas-cut-preset-sample" style={{ color: style.color, textShadow: `0 0 2px ${style.strokeColor}` }}>
                                                            {style.label}
                                                        </span>
                                                    </button>
                                                ))}
                                            </div>
                                            <div className="cut-fields">
                                                <div className="cut-adjust">
                                                    <span>字号</span>
                                                    <Slider
                                                        aria-label="字幕字号"
                                                        min={0.025}
                                                        max={0.1}
                                                        step={0.001}
                                                        value={captionStyle.fontSizeRatio}
                                                        onChange={(value) => setCaptionStylePreview({ ...(captionStylePreview ?? cutDocument.captionStyleOverride ?? {}), fontSizeRatio: value })}
                                                        onChangeComplete={(value) => {
                                                            mutateDocument((current) => ({ ...current, captionStyleOverride: { ...current.captionStyleOverride, fontSizeRatio: value } }));
                                                            setCaptionStylePreview(null);
                                                        }}
                                                    />
                                                    <output>{Math.round(captionStyle.fontSizeRatio * 1000)}</output>
                                                </div>
                                                <div className="cut-adjust">
                                                    <span>垂直位置</span>
                                                    <Slider
                                                        aria-label="字幕垂直位置"
                                                        min={0.3}
                                                        max={0.82}
                                                        step={0.01}
                                                        value={captionStyle.bottom}
                                                        onChange={(value) => setCaptionStylePreview({ ...(captionStylePreview ?? cutDocument.captionStyleOverride ?? {}), bottom: value })}
                                                        onChangeComplete={(value) => {
                                                            mutateDocument((current) => ({ ...current, captionStyleOverride: { ...current.captionStyleOverride, bottom: value } }));
                                                            setCaptionStylePreview(null);
                                                        }}
                                                    />
                                                    <output>{Math.round(captionStyle.bottom * 100)}%</output>
                                                </div>
                                                <Button
                                                    size="small"
                                                    disabled={!cutDocument.captionStyleOverride && !captionStylePreview}
                                                    onClick={() => {
                                                        setCaptionStylePreview(null);
                                                        mutateDocument((current) => ({ ...current, captionStyleOverride: undefined }));
                                                    }}
                                                >
                                                    重置字幕样式
                                                </Button>
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}
                            {panel === "transitions" && (
                                <div className="canvas-cut-pane">
                                    <h3>转场</h3>
                                    {boundaryOptions.length ? (
                                        <>
                                            <div className="canvas-cut-boundary-list" role="group" aria-label="选择转场切点">
                                                {boundaryOptions.map((item, i) => {
                                                    const transition = cutDocument.transitions?.find((entry) => entry.afterClipId === item.afterClipId);
                                                    return (
                                                        <button key={item.afterClipId} type="button" aria-pressed={boundaryChoice?.afterClipId === item.afterClipId} onClick={() => setBoundaryAfterId(item.afterClipId)}>
                                                            <span>
                                                                片段 {i + 1} → 片段 {i + 2}
                                                            </span>
                                                            <small>{transition ? CUT_TRANSITION_PRESETS.find((preset) => preset.kind === transition.kind)?.label : "硬切"}</small>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                            <p className="canvas-cut-pane-hint">选择切点后点转场卡片；转场会让相邻两段重叠，总时长随之缩短。</p>
                                            <div className="canvas-cut-preset-grid">
                                                <button type="button" className="canvas-cut-preset-card" aria-pressed={!boundaryTransition} onClick={() => setBoundaryTransition(null)}>
                                                    <span>无</span>
                                                    <small>硬切</small>
                                                </button>
                                                {CUT_TRANSITION_PRESETS.map((preset) => (
                                                    <button
                                                        key={preset.kind}
                                                        type="button"
                                                        className="canvas-cut-preset-card canvas-cut-transition-card"
                                                        aria-pressed={boundaryTransition?.kind === preset.kind}
                                                        onClick={() => setBoundaryTransition(preset.kind)}
                                                    >
                                                        <span
                                                            className="canvas-cut-transition-thumb"
                                                            data-kind={preset.kind}
                                                            aria-hidden
                                                            style={{ backgroundImage: `url("/cut/reference/transitions/${preset.kind}.jpg")`, backgroundSize: "cover", backgroundPosition: "center" }}
                                                        />
                                                        <span>{preset.label}</span>
                                                    </button>
                                                ))}
                                            </div>
                                            {boundaryTransition && boundaryChoice && (
                                                <div className="cut-fields">
                                                    <label>
                                                        转场时长（秒）
                                                        <InputNumber
                                                            size="small"
                                                            aria-label="转场时长"
                                                            min={MIN_CUT_MS / 1000}
                                                            max={Math.max(
                                                                MIN_CUT_MS / 1000,
                                                                Math.floor(
                                                                    Math.min(
                                                                        clipDuration(cutDocument.cut.clips[cutDocument.cut.clips.findIndex((clip) => clip.id === boundaryChoice.afterClipId) - 1]),
                                                                        clipDuration(cutDocument.cut.clips[cutDocument.cut.clips.findIndex((clip) => clip.id === boundaryChoice.afterClipId)]),
                                                                    ) / 2,
                                                                ) / 1000,
                                                            )}
                                                            step={0.1}
                                                            value={boundaryTransition.durationMs / 1000}
                                                            onChange={(value) => value !== null && setBoundaryTransition(boundaryTransition.kind, Math.round(value * 1000))}
                                                        />
                                                    </label>
                                                    <Button size="small" type="text" onClick={() => setBoundaryTransition(null)}>
                                                        移除转场
                                                    </Button>
                                                </div>
                                            )}
                                        </>
                                    ) : (
                                        <p className="canvas-cut-empty">至少需要两个主轨片段才能添加转场。</p>
                                    )}
                                </div>
                            )}
                            {panel === "grade" && (
                                <div className="canvas-cut-pane">
                                    <div className="canvas-cut-pane-tabs">
                                        <button type="button" aria-pressed={gradeView === "presets"} onClick={() => setGradeView("presets")}>
                                            预设库
                                        </button>
                                        <button type="button" aria-pressed={gradeView === "custom"} onClick={() => setGradeView("custom")}>
                                            自定义参数
                                        </button>
                                    </div>
                                    <div className="canvas-cut-chips" role="group" aria-label="调色范围">
                                        <button type="button" aria-pressed={gradeScopeActive === "all"} onClick={() => setGradeScope("all")}>
                                            全片
                                        </button>
                                        <button type="button" aria-pressed={gradeScopeActive === "clip"} disabled={!selected} onClick={() => setGradeScope("clip")}>
                                            当前片段
                                        </button>
                                    </div>
                                    {gradeScopeActive === "clip" && selected ? <p className="canvas-cut-pane-hint">当前片段「{selected.asset.name}」的调色覆盖全片调色。</p> : null}
                                    {gradeView === "presets" ? (
                                        <>
                                            <div className="canvas-cut-chips" role="group" aria-label="调色预设来源">
                                                <button type="button" aria-pressed={gradeSource === "official"} onClick={() => setGradeSource("official")}>
                                                    官方预设
                                                </button>
                                                <button type="button" aria-pressed={gradeSource === "mine"} onClick={() => setGradeSource("mine")}>
                                                    我的
                                                </button>
                                            </div>
                                            {gradeSource === "official" ? (
                                                <>
                                                    <p className="canvas-cut-pane-hint">{gradeScopeActive === "clip" ? "官方预设 · 当前片段调色。" : "官方预设 · 全片统一调色。"}</p>
                                                    <div className="canvas-cut-grade-grid">
                                                        <button type="button" className="canvas-cut-grade-card" onClick={() => gradeImageInput.current?.click()}>
                                                            <span className="canvas-cut-grade-swatch canvas-cut-grade-upload" aria-hidden>
                                                                <Plus />
                                                            </span>
                                                            <span className="canvas-cut-grade-name">上传参考图 / LUT</span>
                                                        </button>
                                                        {CUT_GRADE_PRESETS.map((preset) => (
                                                            <button
                                                                key={preset.id}
                                                                type="button"
                                                                className="canvas-cut-grade-card"
                                                                aria-pressed={isSameCutGrade(grade, preset.grade)}
                                                                onClick={() => updateGrade(preset.id === "original" ? null : preset.grade)}
                                                            >
                                                                <span
                                                                    className="canvas-cut-grade-swatch"
                                                                    style={
                                                                        preset.image
                                                                            ? { backgroundImage: `url("${preset.image}")`, backgroundSize: "cover", backgroundPosition: "center" }
                                                                            : {
                                                                                  filter: colorGradeCssFilter(preset.grade),
                                                                                  ...(gradeSampleUrl ? { backgroundImage: `url("${gradeSampleUrl}")`, backgroundSize: "cover", backgroundPosition: "center" } : {}),
                                                                              }
                                                                    }
                                                                />
                                                                <span className="canvas-cut-grade-name">{preset.label}</span>
                                                            </button>
                                                        ))}
                                                    </div>
                                                    {cutDocument.lut && (
                                                        <div className="canvas-cut-lut">
                                                            <div className="canvas-cut-lut-head">
                                                                <span>
                                                                    LUT · {cutDocument.lut.name}（{cutDocument.lut.size}³）
                                                                </span>
                                                                <Button
                                                                    size="small"
                                                                    type="text"
                                                                    onClick={() => {
                                                                        setGradeLut(null);
                                                                        setLutIntensityDraft(null);
                                                                        mutateDocument((current) => ({ ...current, lut: null }));
                                                                    }}
                                                                >
                                                                    移除
                                                                </Button>
                                                            </div>
                                                            {gradeLut ? (
                                                                <div className="cut-adjust">
                                                                    <span>强度</span>
                                                                    <Slider
                                                                        aria-label="LUT 强度"
                                                                        min={0}
                                                                        max={1}
                                                                        step={0.05}
                                                                        value={lutIntensity}
                                                                        onChange={(value) => setLutIntensityDraft(value)}
                                                                        onChangeComplete={(value) => {
                                                                            mutateDocument((current) => ({ ...current, lut: current.lut ? { ...current.lut, intensity: value } : current.lut }));
                                                                            setLutIntensityDraft(null);
                                                                        }}
                                                                    />
                                                                    <output>{Math.round(lutIntensity * 100)}%</output>
                                                                </div>
                                                            ) : (
                                                                <p className="canvas-cut-pane-hint">正在读取 LUT…</p>
                                                            )}
                                                        </div>
                                                    )}
                                                </>
                                            ) : (
                                                <>
                                                    {cutDocument.savedGrades?.length ? (
                                                        <div className="canvas-cut-grade-grid">
                                                            {cutDocument.savedGrades.map((saved) => (
                                                                <div key={saved.id} className="canvas-cut-my-grade">
                                                                    <button type="button" className="canvas-cut-grade-card" aria-pressed={isSameCutGrade(grade, saved.grade)} onClick={() => updateGrade({ ...saved.grade })}>
                                                                        <span
                                                                            className="canvas-cut-grade-swatch"
                                                                            style={{
                                                                                filter: colorGradeCssFilter(saved.grade),
                                                                                ...(gradeSampleUrl ? { backgroundImage: `url("${gradeSampleUrl}")`, backgroundSize: "cover", backgroundPosition: "center" } : {}),
                                                                            }}
                                                                        />
                                                                        <span className="canvas-cut-grade-name">{saved.name}</span>
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className="canvas-cut-my-grade-remove"
                                                                        aria-label={`删除我的预设 ${saved.name}`}
                                                                        onClick={() => mutateDocument((current) => ({ ...current, savedGrades: (current.savedGrades ?? []).filter((item) => item.id !== saved.id) }))}
                                                                    >
                                                                        ×
                                                                    </button>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    ) : (
                                                        <p className="canvas-cut-empty">还没有保存的调色预设。</p>
                                                    )}
                                                    <Button size="small" onClick={saveCurrentGrade} disabled={isNeutralCutGrade(grade)}>
                                                        保存当前调色为预设
                                                    </Button>
                                                </>
                                            )}
                                        </>
                                    ) : (
                                        <div className="cut-fields">
                                            {(
                                                [
                                                    ["brightness", "亮度", 0, 200],
                                                    ["contrast", "对比", 0, 200],
                                                    ["saturate", "饱和", 0, 200],
                                                    ["hueRotate", "色相", -180, 180],
                                                ] as const
                                            ).map(([field, label, min, max]) => (
                                                <div className="cut-adjust" key={field}>
                                                    <span>{label}</span>
                                                    <Slider
                                                        tooltip={{ open: false }}
                                                        aria-label={label}
                                                        min={min}
                                                        max={max}
                                                        value={(grade ?? NEUTRAL_CUT_GRADE)[field]}
                                                        disabled={disabled}
                                                        onChange={(value) => setGradePreview({ ...(grade ?? NEUTRAL_CUT_GRADE), [field]: value })}
                                                        onChangeComplete={(value) => {
                                                            updateGrade({ ...(grade ?? NEUTRAL_CUT_GRADE), [field]: value });
                                                            setGradePreview(null);
                                                        }}
                                                    />
                                                    <output>{(grade ?? NEUTRAL_CUT_GRADE)[field]}</output>
                                                </div>
                                            ))}
                                            <Button size="small" disabled={disabled || isNeutralCutGrade(grade)} onClick={() => updateGrade(null)}>
                                                重置调色
                                            </Button>
                                        </div>
                                    )}
                                </div>
                            )}
                            {panel === "text" && (
                                <div className="canvas-cut-pane">
                                    <h3>文本</h3>
                                    <p className="canvas-cut-pane-hint">先添加文本层，再选择文字预设。</p>
                                    <div className="canvas-cut-chips" role="group" aria-label="文字预设分类">
                                        {(
                                            [
                                                ["all", "全部"],
                                                ["basic", "基础"],
                                                ["film", "影视字卡"],
                                            ] as const
                                        ).map(([value, label]) => (
                                            <button key={value} type="button" aria-pressed={textCategory === value} onClick={() => setTextCategory(value)}>
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                    <div className="canvas-cut-preset-grid">
                                        {CUT_TEXT_PRESETS.filter((style) => textCategory === "all" || (style.group ?? "basic") === textCategory).map((style) => (
                                            <button
                                                key={style.id}
                                                type="button"
                                                className="canvas-cut-preset-card"
                                                aria-pressed={selectedText?.styleId === style.id}
                                                disabled={!selectedText}
                                                onClick={() => selectedText && updateTextLayer(selectedText.id, { styleId: style.id })}
                                            >
                                                <span className="canvas-cut-preset-sample" style={{ color: style.color, textShadow: `0 0 2px ${style.strokeColor}` }}>
                                                    {style.label}
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                    <Button size="small" className="canvas-cut-text-add" icon={<Plus />} disabled={!duration || disabled} onClick={addTextLayer}>
                                        在播放头添加文本
                                    </Button>
                                    <div className="canvas-cut-text-layers">
                                        {(cutDocument.texts ?? []).map((layer) => (
                                            <div key={layer.id} className="canvas-cut-text-layer" data-selected={selectedTextId === layer.id || undefined}>
                                                <button
                                                    type="button"
                                                    className="canvas-cut-text-select"
                                                    aria-pressed={selectedTextId === layer.id}
                                                    onClick={() => {
                                                        setSelectedTextId(layer.id);
                                                        setSelectedTimelineItem({ kind: "text", id: layer.id });
                                                    }}
                                                >
                                                    <span>{layer.text || "（空文本）"}</span>
                                                    <small>
                                                        {formatClock(layer.startMs)}–{formatClock(layer.endMs)}
                                                    </small>
                                                </button>
                                                {selectedTextId === layer.id && (
                                                    <div className="cut-fields">
                                                        <label>
                                                            文本
                                                            <Input aria-label="文本层文字" value={layer.text} onChange={(event) => updateTextLayer(layer.id, { text: event.target.value })} />
                                                        </label>
                                                        <div className="cut-trim">
                                                            <label>
                                                                开始（秒）
                                                                <InputNumber
                                                                    size="small"
                                                                    aria-label="文本开始"
                                                                    min={0}
                                                                    max={Math.max(0, layer.endMs - 1) / 1000}
                                                                    step={0.1}
                                                                    value={layer.startMs / 1000}
                                                                    onChange={(value) => value !== null && updateTextLayer(layer.id, { startMs: Math.round(value * 1000) })}
                                                                />
                                                            </label>
                                                            <label>
                                                                结束（秒）
                                                                <InputNumber
                                                                    size="small"
                                                                    aria-label="文本结束"
                                                                    min={(layer.startMs + 1) / 1000}
                                                                    max={Math.max(duration, layer.endMs) / 1000}
                                                                    step={0.1}
                                                                    value={layer.endMs / 1000}
                                                                    onChange={(value) => value !== null && updateTextLayer(layer.id, { endMs: Math.round(value * 1000) })}
                                                                />
                                                            </label>
                                                        </div>
                                                        <Button size="small" type="text" onClick={() => removeTextLayer(layer.id)}>
                                                            删除文本
                                                        </Button>
                                                    </div>
                                                )}
                                            </div>
                                        ))}
                                        {!(cutDocument.texts ?? []).length && <p className="canvas-cut-empty">还没有文本层。</p>}
                                    </div>
                                </div>
                            )}
                            {panel === "settings" && (
                                <div className="canvas-cut-pane">
                                    <h3>全局设置</h3>
                                    <div className="canvas-cut-settings-tabs" role="tablist" aria-label="剪辑设置分类">
                                        {SETTINGS_TABS.map(([value, label]) => (
                                            <button key={value} type="button" role="tab" aria-selected={settingsTab === value} aria-pressed={settingsTab === value} onClick={() => setSettingsTab(value)}>
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                    {settingsTab === "project" && (
                                        <div className="canvas-cut-global-settings">
                                            <h4>比例</h4>
                                            <div className="canvas-cut-ratio-grid">
                                                {RATIO_PRESETS.map((ratio) => (
                                                    <button
                                                        key={ratio}
                                                        type="button"
                                                        className="canvas-cut-ratio-card"
                                                        aria-pressed={cutDocument.ratio === ratio}
                                                        aria-label={`画幅 ${ratio}`}
                                                        onClick={() => mutateDocument((current) => ({ ...current, ratio }))}
                                                    >
                                                        <span className="canvas-cut-ratio-glyph" style={{ aspectRatio: ratio.replace(":", " / ") }} />
                                                        <span>{ratio}</span>
                                                    </button>
                                                ))}
                                                <button
                                                    type="button"
                                                    className="canvas-cut-ratio-card"
                                                    aria-pressed={customRatioOpen || !(RATIO_PRESETS as readonly string[]).includes(cutDocument.ratio)}
                                                    aria-label="自定义画幅"
                                                    onClick={() => {
                                                        setCustomRatioDraft(cutDocument.ratio);
                                                        setCustomRatioOpen((value) => !value);
                                                    }}
                                                >
                                                    <span className="canvas-cut-ratio-glyph" style={{ aspectRatio: "1 / 1" }} />
                                                    <span>自定义</span>
                                                </button>
                                            </div>
                                            {customRatioOpen && (
                                                <form
                                                    className="canvas-cut-custom-ratio"
                                                    onSubmit={(event) => {
                                                        event.preventDefault();
                                                        const match = /^\s*(\d+(?:\.\d+)?)\s*[:：]\s*(\d+(?:\.\d+)?)\s*$/.exec(customRatioDraft);
                                                        if (!match || !(Number(match[1]) > 0) || !(Number(match[2]) > 0)) {
                                                            void toast.warning("请输入如 5:4 的宽高比");
                                                            return;
                                                        }
                                                        const ratio = `${Number(match[1])}:${Number(match[2])}`;
                                                        mutateDocument((current) => ({ ...current, ratio }));
                                                        setCustomRatioOpen(false);
                                                    }}
                                                >
                                                    <input aria-label="自定义画幅比例" placeholder="宽:高，例如 5:4" value={customRatioDraft} onChange={(event) => setCustomRatioDraft(event.target.value)} />
                                                    <button type="submit">应用</button>
                                                </form>
                                            )}
                                            <h4>分辨率</h4>
                                            <Select
                                                size="small"
                                                aria-label="分辨率"
                                                value={cutDocument.resolution ?? "1080p"}
                                                onChange={(resolution: "1080p" | "720p") => mutateDocument((current) => ({ ...current, resolution }))}
                                                options={[
                                                    { value: "1080p", label: "1080P" },
                                                    { value: "720p", label: "720P" },
                                                ]}
                                            />
                                            <h4>帧率</h4>
                                            <Select
                                                size="small"
                                                aria-label="帧率"
                                                value={documentFps}
                                                onChange={(fps: CutFps) => mutateDocument((current) => ({ ...current, fps }))}
                                                options={CUT_FPS_OPTIONS.map((fps) => ({ value: fps, label: `${fps} fps` }))}
                                            />
                                            <p className="canvas-cut-pane-hint">
                                                时间线 {formatClock(duration)} · {cutDocument.cut.clips.length} 段
                                            </p>
                                            {cutDocument.annotations?.length ? (
                                                <div className="canvas-cut-annotations">
                                                    <h4>剪辑标注</h4>
                                                    {cutDocument.annotations.map((annotation) => (
                                                        <div key={annotation.id} className="canvas-cut-annotation-row">
                                                            <button type="button" onClick={() => seek(annotation.timeMs)}>
                                                                {formatClock(annotation.timeMs)}
                                                            </button>
                                                            <span>{annotation.text}</span>
                                                            <button type="button" aria-label={`删除标注 ${annotation.text}`} onClick={() => removeAnnotation(annotation.id)}>
                                                                ×
                                                            </button>
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : null}
                                        </div>
                                    )}
                                    {settingsTab !== "project" &&
                                        settingsTab !== "mix" &&
                                        settingsTab !== "overlay" &&
                                        (selected ? (
                                            <div className="cut-fields">
                                                <div className="cut-clip-title">
                                                    <Film />
                                                    <strong>{selected.asset.name}</strong>
                                                </div>
                                                <div className="cut-trim">
                                                    {(
                                                        [
                                                            ["inMs", "入点"],
                                                            ["outMs", "出点"],
                                                        ] as const
                                                    ).map(([field, label]) => (
                                                        <label key={field}>
                                                            {label}（秒）
                                                            <InputNumber
                                                                size="small"
                                                                aria-label={label}
                                                                min={field === "inMs" ? 0 : (selected.inMs + MIN_CUT_MS) / 1000}
                                                                max={field === "inMs" ? (selected.outMs - MIN_CUT_MS) / 1000 : selected.asset.durationMs / 1000}
                                                                step={0.1}
                                                                precision={3}
                                                                disabled={disabled}
                                                                value={selected[field] / 1000}
                                                                onChange={(value) => {
                                                                    if (value !== null) change({ type: "trim", id: selected.id, inMs: selected.inMs, outMs: selected.outMs, [field]: Math.round(value * 1000) });
                                                                }}
                                                            />
                                                        </label>
                                                    ))}
                                                </div>
                                                <CutPictureTools
                                                    clip={selected}
                                                    framing={framing}
                                                    sourceMs={sourceMs}
                                                    disabled={disabled}
                                                    onPreview={(next) => {
                                                        setPlaying(false);
                                                        setFramingPreview(next);
                                                    }}
                                                    onChange={(edit) => {
                                                        change(edit);
                                                        if (edit.type === "speed") seek(active.start);
                                                    }}
                                                />
                                                <label>
                                                    原声音量 · {Math.round(selected.volume * 100)}%
                                                    <input
                                                        type="range"
                                                        aria-label="原声音量"
                                                        min={0}
                                                        max={100}
                                                        value={Math.round(selected.volume * 100)}
                                                        disabled={disabled}
                                                        onChange={(event) => change({ type: "volume", id: selected.id, value: Number(event.target.value) / 100 })}
                                                    />
                                                </label>
                                                <div className="cut-actions">
                                                    <Button
                                                        size="small"
                                                        disabled={!index || disabled}
                                                        icon={<ArrowLeft />}
                                                        onClick={() => {
                                                            change({ type: "move", id: selected.id, to: index - 1 });
                                                            seek(layout[index - 1].start);
                                                        }}
                                                    >
                                                        前移
                                                    </Button>
                                                    <Button
                                                        size="small"
                                                        disabled={!layout[index + 1] || disabled}
                                                        icon={<ArrowRight />}
                                                        onClick={() => {
                                                            change({ type: "move", id: selected.id, to: index + 1 });
                                                            seek(active.start + layout[index + 1].end - layout[index + 1].start);
                                                        }}
                                                    >
                                                        后移
                                                    </Button>
                                                </div>
                                            </div>
                                        ) : (
                                            <p className="canvas-cut-empty">移动播放头选中时间线片段后可调整入出点、构图和速度。</p>
                                        ))}
                                    {settingsTab === "mix" && <CutAudioTools cut={cutDocument.cut} clip={selected} first={index === 0} duration={duration} disabled={disabled} rendered={!!mixUrl} onChange={change} onImport={importFile} onMix={onMix} />}
                                    {settingsTab === "overlay" && (
                                        <div className="cut-overlay-settings">
                                            {overlays.length > 0 && (
                                                <div className="cut-overlay-tabs" role="group" aria-label="画中画图层">
                                                    {overlays.map((item, overlayIndex) => (
                                                        <button
                                                            key={item.id ?? overlayIndex}
                                                            type="button"
                                                            aria-pressed={selectedOverlayIndexSafe === overlayIndex}
                                                            onClick={() => {
                                                                setSelectedOverlayIndex(overlayIndex);
                                                                seek(item.startMs);
                                                                setSelectedTimelineItem({ kind: "overlay", index: overlayIndex });
                                                            }}
                                                        >
                                                            画中画 {overlayIndex + 1} · {item.asset.name}
                                                        </button>
                                                    ))}
                                                    <Button
                                                        size="small"
                                                        type="text"
                                                        icon={<Plus />}
                                                        disabled={disabled}
                                                        onClick={() => {
                                                            overlayReplaceIndex.current = undefined;
                                                            overlayInput.current?.click();
                                                        }}
                                                    >
                                                        添加画中画
                                                    </Button>
                                                </div>
                                            )}
                                            <CutOverlayTools
                                                overlay={selectedOverlay}
                                                duration={duration}
                                                disabled={disabled}
                                                onImport={() => {
                                                    overlayReplaceIndex.current = selectedOverlayIndexSafe;
                                                    overlayInput.current?.click();
                                                }}
                                                onChange={changeSelectedOverlay}
                                            />
                                        </div>
                                    )}
                                </div>
                            )}
                        </aside>
                        <section inert={narrow && !!panel} className="cut-viewer canvas-cut-viewer" aria-label="剪辑监看">
                            <CutPreview
                                active={activeRow}
                                nextClip={previewIndex >= 0 ? layout[previewIndex + 1]?.clip : undefined}
                                framing={activeRow && activeRow !== active ? cutFramingAt(activeRow.clip, sourceAt(activeRow.clip, position - activeRow.start)) : framing}
                                caption={cueCaption}
                                storageKey={storageKey}
                                ratio={cutDocument.ratio}
                                resolution={cutDocument.resolution}
                                position={position}
                                seekSerial={seekSerial}
                                playing={playing}
                                music={cutDocument.cut.music}
                                layers={cutDocument.cut.audioLayers}
                                mixUrl={mixUrl}
                                timelineDuration={duration}
                                clips={cutDocument.cut.clips}
                                index={previewIndex}
                                overlays={overlays}
                                captionStyle={captionStyle}
                                grade={(activeRow === active || gradeScopeActive === "all" ? gradePreview : null) ?? activeRow?.clip.grade ?? cutDocument.grade ?? null}
                                gradeLut={previewGradeLut}
                                texts={activeTexts}
                                transition={transitionPreview}
                                textInteraction={{
                                    selectedId: selectedTextId,
                                    disabled,
                                    onSelect: selectTextLayer,
                                    onChange: updateTextLayer,
                                    onDelete: deleteTextLayer,
                                }}
                                captionCue={cue}
                                captionInteraction={{
                                    selectedId: selectedCaptionId ?? null,
                                    disabled,
                                    onSelect: selectCaptionLayer,
                                    onChange: updateCaptionLayer,
                                    onDelete: deleteCaptionLayer,
                                }}
                                onTime={setHead}
                                onEnd={() => {
                                    if (activeRow) {
                                        setHead(activeRow.end);
                                        if (activeRow.end >= duration) setPlaying(false);
                                    }
                                }}
                                onError={fail}
                            />
                            <div className="canvas-cut-transport">
                                <div className="canvas-cut-annotation-control">
                                    {annotationOpen && (
                                        <form
                                            className="canvas-cut-annotation-form"
                                            onSubmit={(event) => {
                                                event.preventDefault();
                                                addAnnotation();
                                            }}
                                        >
                                            <input autoFocus aria-label="剪辑标注" placeholder="在这一帧写下标注…" value={annotationDraft} onChange={(event) => setAnnotationDraft(event.target.value)} />
                                            <button type="submit" disabled={!annotationDraft.trim()}>
                                                保存
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setAnnotationOpen(false);
                                                    setAnnotationDraft("");
                                                }}
                                            >
                                                取消
                                            </button>
                                        </form>
                                    )}
                                    <button
                                        type="button"
                                        className="canvas-cut-annotation-trigger"
                                        title="标注剪辑"
                                        aria-label="标注剪辑"
                                        aria-expanded={annotationOpen}
                                        onClick={() => {
                                            setAnnotationOpen((value) => !value);
                                            setAnnotationDraft("");
                                        }}
                                    >
                                        <PencilLine aria-hidden />
                                        <span>标注剪辑{cutDocument.annotations?.length ? ` (${cutDocument.annotations.length})` : ""}</span>
                                    </button>
                                </div>
                                {duration > 0 && (
                                    <div className="canvas-cut-timeline-center">
                                        <Button size="small" type="text" aria-label="上一片段" title="上一片段" disabled={!previousRow || disabled} icon={<SkipBack />} onClick={() => previousRow && seek(previousRow.start)} />
                                        <span className="cut-time cut-timecode" title={`时：分：秒：帧，每秒 ${CUT_FPS} 帧`}>
                                            {cutTimecode(position)}
                                        </span>
                                        <Button size="small" type="text" aria-label="上一帧" title="上一帧（←）" disabled={!position || disabled} icon={<StepBack />} onClick={() => stepFrame(-1)} />
                                        <Button
                                            size="small"
                                            type="text"
                                            className="canvas-cut-play"
                                            aria-label={playing ? "暂停预览" : "播放剪辑"}
                                            title={playing ? "暂停预览" : "播放剪辑"}
                                            disabled={disabled}
                                            icon={playing ? <Pause /> : <Play />}
                                            onClick={togglePlayback}
                                        />
                                        <Button size="small" type="text" aria-label="下一帧" title="下一帧（→）" disabled={position >= duration || disabled} icon={<StepForward />} onClick={() => stepFrame(1)} />
                                        <span className="cut-time cut-timecode" title={`总时长 · ${CUT_FPS} fps`}>
                                            {cutTimecode(duration)}
                                        </span>
                                        <Button size="small" type="text" aria-label="下一片段" title="下一片段" disabled={!nextRow || disabled} icon={<SkipForward />} onClick={() => nextRow && seek(nextRow.start)} />
                                    </div>
                                )}
                                <button
                                    type="button"
                                    className="canvas-cut-annotation-trigger"
                                    aria-expanded={annotationOpen}
                                    onClick={() => {
                                        setAnnotationOpen((value) => !value);
                                        setAnnotationDraft("");
                                    }}
                                >
                                    <PencilLine aria-hidden />
                                    标注剪辑{cutDocument.annotations?.length ? ` (${cutDocument.annotations.length})` : ""}
                                </button>
                            </div>
                            <div className="canvas-cut-viewer-tools">
                                <button type="button" aria-label={previewMuted ? "取消静音预览" : "静音预览"} title={previewMuted ? "取消静音预览" : "静音预览"} onClick={() => setPreviewMuted((value) => !value)}>
                                    {previewMuted ? <VolumeX /> : <Volume2 />}
                                </button>
                                <button
                                    type="button"
                                    aria-label={isFullscreen ? "退出全屏" : "全屏"}
                                    title={isFullscreen ? "退出全屏" : "全屏"}
                                    onClick={() => {
                                        if (document.fullscreenElement) void document.exitFullscreen();
                                        else void deskRef.current?.requestFullscreen?.();
                                    }}
                                >
                                    {isFullscreen ? <Minimize2 /> : <Maximize2 />}
                                </button>
                            </div>
                        </section>
                    </div>
                    {duration > 0 && (
                        <div className="canvas-cut-timeline-shell" ref={timelineShellRef} style={timelineHeight === null ? undefined : { height: timelineHeight }}>
                            <div
                                className="canvas-cut-timeline-resizer"
                                role="separator"
                                aria-orientation="horizontal"
                                aria-label="调整时间线高度"
                                tabIndex={0}
                                title="向上拖动放大时间线（双击恢复默认）"
                                onPointerDown={beginTimelineResize}
                                onDoubleClick={() => setTimelineHeight(null)}
                                onKeyDown={(event) => {
                                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                                    event.preventDefault();
                                    const current = event.currentTarget.parentElement?.getBoundingClientRect().height ?? 200;
                                    const maxHeight = Math.max(160, (timelineShellRef.current?.parentElement?.clientHeight ?? window.innerHeight) - 160);
                                    setTimelineHeight(Math.max(160, Math.min(maxHeight, Math.round(current + (event.key === "ArrowUp" ? 24 : -24)))));
                                }}
                            />
                            <CutTimeline
                                storageKey={storageKey}
                                layout={layout}
                                active={active}
                                position={position}
                                duration={duration}
                                extraTools={
                                    <>
                                        <Dropdown
                                            trigger={["click"]}
                                            getPopupContainer={() => deskRef.current ?? document.body}
                                            menu={{
                                                items: [
                                                    { key: "keyframe", label: "在播放头添加关键帧", disabled: !selected || disabled },
                                                    { key: "overlay", label: "添加画中画" },
                                                    { key: "caption", label: "添加字幕" },
                                                    { key: "music", label: "添加配乐" },
                                                    { key: "text", label: "添加文本层", disabled: !duration || disabled },
                                                ],
                                                onClick: ({ key }) => {
                                                    if (disabled) return;
                                                    if (key === "keyframe" && selected) {
                                                        change({ type: "framingKey", id: selected.id, sourceMs, framing });
                                                        setSettingsTab("clip");
                                                        setPanel("settings");
                                                    } else if (key === "overlay") {
                                                        setSettingsTab("overlay");
                                                        setPanel("settings");
                                                        overlayReplaceIndex.current = undefined;
                                                        overlayInput.current?.click();
                                                    } else if (key === "caption") {
                                                        openCaptions(position);
                                                    } else if (key === "music") {
                                                        if (!cutDocument.cut.music) audioInput.current?.click();
                                                        else {
                                                            seek(cutDocument.cut.music.startMs);
                                                            setSettingsTab("mix");
                                                            setPanel("settings");
                                                        }
                                                    } else if (key === "text") {
                                                        addTextLayer();
                                                        setPanel("text");
                                                    }
                                                },
                                            }}
                                        >
                                            <Button size="small" type="text" icon={<Plus />} aria-label="添加关键帧、画中画、字幕等" disabled={disabled || !duration}>
                                                添加
                                            </Button>
                                        </Dropdown>
                                        {compactTools ? (
                                            <Dropdown trigger={["click"]} menu={{ items: smartActions }} disabled={disabled}>
                                                <Button size="small" type="text" icon={<Sparkles />} disabled={disabled}>
                                                    智能工具
                                                    <ChevronDown aria-hidden />
                                                </Button>
                                            </Dropdown>
                                        ) : (
                                            smartActions.map(({ key, label, ...props }) => (
                                                <Button key={key} size="small" type="text" {...props}>
                                                    {label}
                                                </Button>
                                            ))
                                        )}
                                    </>
                                }
                                annotations={cutDocument.annotations}
                                texts={cutDocument.texts}
                                onText={(id) => {
                                    const layer = cutDocument.texts?.find((item) => item.id === id);
                                    if (layer) seek(layer.startMs);
                                    setSelectedTextId(id);
                                    setPanel("text");
                                    setSelectedTimelineItem({ kind: "text", id });
                                }}
                                onMoveText={(layer, startMs, endMs, track) =>
                                    updateTextLayer(layer.id, {
                                        startMs,
                                        endMs: endMs ?? startMs + (layer.endMs - layer.startMs),
                                        ...(track === undefined ? {} : { track }),
                                    })
                                }
                                music={cutDocument.cut.music}
                                layers={cutDocument.cut.audioLayers}
                                overlays={overlays}
                                cues={cues}
                                onTitleCard={(atMs, text, durationMs) => {
                                    void runTask("正在本机制作黑底字卡…", async (signal) => {
                                        const { createCutTitleCard } = await import("@/lib/canvas-clip/render");
                                        const file = await createCutTitleCard(text, durationMs, cutDocument.ratio, signal, cutDocument.resolution ?? "1080p");
                                        signal.throwIfAborted();
                                        const durationRead = await probeMediaDurationMs(file);
                                        if (!durationRead) throw new Error("字卡时长读取失败");
                                        const resource = await uploadResourceFile(file, "video", { fileName: file.name, durationMs: durationRead, signal });
                                        const created = await insertCutAssets(
                                            [{ kind: "video", url: resourceFileUrl(resource.id), storageKey: `resource:${resource.id}`, title: `字卡 · ${text}`, durationMs: durationRead, bytes: file.size, mimeType: "video/mp4" }],
                                            nodeId,
                                        );
                                        const asset = created.map(canvasCutAssetFromNode).find(Boolean);
                                        if (!asset) throw new Error("字卡没有落到画布节点");
                                        mutateDocument((current) => {
                                            let next = upsertCanvasCutSource(current, asset);
                                            next = withInitialCanvasCutClip(next, asset);
                                            const cut = applyCutEdit(next.cut, { type: "insert", atMs, clip: wholeClip(asset, crypto.randomUUID()), rightId: crypto.randomUUID() });
                                            return cut === next.cut ? next : { ...next, cut };
                                        });
                                        seek(atMs);
                                    });
                                }}
                                onImport={(file, kind, time, track) => importFile(file, kind, time, undefined, track)}
                                onSetKey={() => {
                                    if (!selected) return;
                                    change({ type: "framingKey", id: selected.id, sourceMs, framing });
                                    setSettingsTab("clip");
                                    setPanel("settings");
                                }}
                                onSelectClip={(time, id) => {
                                    seek(time);
                                    setSelectedTimelineItem({ kind: "video", id });
                                }}
                                onSelectSound={(id) => setSelectedTimelineItem(id === undefined ? { kind: "music" } : { kind: "audio", id })}
                                selectedSourceId={selectedTimelineItem?.kind === "source" ? selectedTimelineItem.id : undefined}
                                onRemoveTrack={(name, edits) =>
                                    modal.confirm({
                                        className: "canvas-cut-confirm",
                                        title: `删除整轨 ${name}？`,
                                        content: `将从时间线移除 ${edits.length} 个片段，素材库中的文件会保留。`,
                                        okText: "删除整轨",
                                        okButtonProps: { danger: true },
                                        cancelText: "取消",
                                        onOk: () => {
                                            if (latest.current.cut !== cutDocument.cut) {
                                                message.warning("时间线已变化，请重新选择轨道");
                                                return;
                                            }
                                            seek(position);
                                            setMixPreview(null);
                                            mutateDocument((current) => edits.reduce(editCanvasCutDocument, current));
                                        },
                                    })
                                }
                                onDetach={(clip, start) => {
                                    if ((clip.speed ?? 1) !== 1 || clip.fadeInMs || clip.fadeOutMs || clip.matchLoudness || clip.softenJoin) {
                                        message.warning("请先恢复原速并关闭片段音效，再提取原声");
                                        return;
                                    }
                                    void runTask("正在读取原声…", async (signal) => {
                                        try {
                                            await cutWaveform(clip.asset, storageKey);
                                        } catch {
                                            throw new Error("无法读取视频原声，请确认视频包含可解码的音轨");
                                        }
                                        signal.throwIfAborted();
                                        if (latest.current.cut !== cutDocument.cut) throw new Error("时间线已变化，请重新提取");
                                        const id = crypto.randomUUID();
                                        const track = Math.max(0, cutDocument.cut.music?.track ?? 0, ...(cutDocument.cut.audioLayers ?? []).map(cutLayerTrack)) + 1;
                                        const layer = { id, role: "ambience" as const, track, asset: clip.asset, volume: clip.volume, startMs: start, inMs: clip.inMs, outMs: clip.outMs };
                                        const next = editCanvasCutDocument(cutDocument, { type: "audioLayer", layer });
                                        if (next === cutDocument) throw new Error("原声片段过短，无法提取");
                                        mutateDocument((current) => (current.cut === cutDocument.cut ? editCanvasCutDocument({ ...current, cut: next.cut }, { type: "volume", id: clip.id, value: 0 }) : current));
                                        seek(start);
                                        setSelectedTimelineItem({ kind: "audio", id });
                                    });
                                }}
                                onSourceAudio={(time, id) => {
                                    seek(time);
                                    setSelectedTimelineItem({ kind: "source", id });
                                    setSettingsTab("clip");
                                    setPanel("settings");
                                }}
                                onMoveCue={(item, startMs) => {
                                    try {
                                        change({ type: "captions", cues: editedCueTrack(cues, [{ ...item, startMs, endMs: startMs + item.endMs - item.startMs }], duration) });
                                    } catch (reason) {
                                        fail(reason);
                                    }
                                }}
                                onOverlay={() => {
                                    setSettingsTab("overlay");
                                    setPanel("settings");
                                    if (!overlays.length) {
                                        overlayReplaceIndex.current = undefined;
                                        overlayInput.current?.click();
                                    } else seek(overlays[0].startMs);
                                }}
                                onSelectOverlay={(overlayIndex) => {
                                    const item = overlays[overlayIndex];
                                    if (!item) return;
                                    setSelectedOverlayIndex(overlayIndex);
                                    setSettingsTab("overlay");
                                    setPanel("settings");
                                    seek(item.startMs);
                                    setSelectedTimelineItem({ kind: "overlay", index: overlayIndex });
                                }}
                                onSeek={seek}
                                onKeyframe={(time) => {
                                    seek(time);
                                    setSettingsTab("clip");
                                    setPanel("settings");
                                }}
                                onChange={change}
                                onLayer={(layer) => {
                                    seek(layer.startMs);
                                    setSettingsTab("mix");
                                    setPanel("settings");
                                    setSelectedTimelineItem({ kind: "audio", id: layer.id });
                                }}
                                onMusic={() => {
                                    if (!cutDocument.cut.music) {
                                        audioInput.current?.click();
                                        return;
                                    }
                                    seek(cutDocument.cut.music.startMs);
                                    setSettingsTab("mix");
                                    setPanel("settings");
                                    setSelectedTimelineItem({ kind: "music" });
                                }}
                                onCaption={openCaptions}
                                undo={() => historyStep("undo")}
                                redo={() => historyStep("redo")}
                                canUndo={history.past.length > 0}
                                canRedo={history.future.length > 0}
                                selectedCaptionId={selectedCaptionId}
                                selectedTextId={selectedTextTimelineId}
                                selectedOverlayIndex={selectedOverlayTimelineIndex}
                                selectedMusic={selectedMusic}
                                selectedAudioLayerId={selectedAudioLayerId}
                                deleteDisabled={!selectedTimelineItem && !active}
                                deleteLabel={selectedTimelineDeleteLabel}
                                onDelete={() => {
                                    if (!deleteSelectedTimelineItem() && active) change({ type: "remove", id: active.clip.id });
                                }}
                                disabled={disabled}
                            />
                        </div>
                    )}
                </div>
                <input
                    hidden
                    type="file"
                    ref={videoInput}
                    aria-label="本机视频文件"
                    accept="video/*"
                    onChange={(event) => {
                        importFile(event.target.files?.[0], "video");
                        event.target.value = "";
                    }}
                />
                <input
                    hidden
                    type="file"
                    ref={audioInput}
                    aria-label="本机配乐文件"
                    accept="audio/*"
                    onChange={(event) => {
                        importFile(event.target.files?.[0], "audio");
                        event.target.value = "";
                    }}
                />
                <input
                    hidden
                    type="file"
                    ref={overlayInput}
                    aria-label="本机画中画文件"
                    accept="video/*"
                    onChange={(event) => {
                        importFile(event.target.files?.[0], "overlay", undefined, overlayReplaceIndex.current);
                        overlayReplaceIndex.current = undefined;
                        event.target.value = "";
                    }}
                />
                <input
                    hidden
                    type="file"
                    ref={gradeImageInput}
                    aria-label="调色参考图"
                    accept="image/*,.cube"
                    onChange={(event) => {
                        applyGradeReference(event.target.files?.[0]);
                        event.target.value = "";
                    }}
                />
                <AssetPickerModal open={pickerOpen} multiple onInsert={handlePickerInsert} onClose={() => setPickerOpen(false)} />
                <AppModal
                    open={captionDialogLanguage !== null}
                    getContainer={() => deskRef.current ?? document.body}
                    className="canvas-cut-confirm"
                    centered
                    width={400}
                    title={cutDocument.cut.captions?.length ? "重新生成字幕" : "生成字幕"}
                    okText="生成字幕"
                    cancelText="取消"
                    okButtonProps={{ disabled: disabled || !duration }}
                    onCancel={() => setCaptionDialogLanguage(null)}
                    onOk={() => {
                        if (captionDialogLanguage === null) return;
                        startSubtitleGeneration(captionDialogLanguage);
                        setCaptionDialogLanguage(null);
                    }}
                >
                    <div className="canvas-cut-caption-generate">
                        <label>
                            <span>识别语言（可选）</span>
                            <Select aria-label="识别语言（可选）" value={captionDialogLanguage ?? "auto"} onChange={setCaptionDialogLanguage} options={CAPTION_LANGUAGE_OPTIONS} />
                        </label>
                    </div>
                    <p>浏览器内离线 Whisper Tiny 英语模型，首次使用需读取约 39 MB 模型，不提交音频到在线语音服务。</p>
                    {!!cutDocument.cut.captions?.length && <p>生成的新字幕会替换当前字幕轨。</p>}
                </AppModal>
                {request && !busy && (
                    <AppModal
                        open
                        centered
                        title="确认剪辑操作"
                        width={420}
                        getContainer={() => deskRef.current ?? document.body}
                        okText="执行"
                        cancelText="取消"
                        okButtonProps={{
                            disabled: disabled || !duration || !Object.hasOwn(requestLabels, request.operation) || (["separate", "smartSplit", "roughCut"].includes(request.operation) && (!requestedClip || requestedClip.asset.kind === "image")),
                        }}
                        onCancel={() => settleRequest(request, "cancelled")}
                        onOk={() => {
                            if (pending.current || executing.current) return;
                            executing.current = request;
                            switch (request.operation) {
                                case "exportAudio":
                                    exportAudio();
                                    break;
                                case "exportVideo":
                                    exportCut();
                                    break;
                                case "separate":
                                    separateActiveClipAudio();
                                    break;
                                case "transcribe":
                                    startSubtitleGeneration(cutDocument.captionLanguage);
                                    break;
                                case "mix":
                                    onMix();
                                    break;
                                case "roughCut":
                                    smartRoughCutActiveClip();
                                    break;
                                case "smartSplit":
                                    smartSplitActiveClip();
                                    break;
                            }
                        }}
                    >
                        {Object.hasOwn(requestLabels, request.operation) ? requestLabels[request.operation] : "不支持此操作"}
                        {request.clipId && <p>{requestedClip?.asset.name ?? "目标片段或剪辑范围已变化，请取消并重新选择"}</p>}
                    </AppModal>
                )}
            </div>
        </ConfigProvider>,
        document.body,
    );
}
