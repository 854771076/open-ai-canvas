import { applyCutEdit, cutUsesFreePositions, wholeClip, type CutAsset, type CutClip, type CutCue, type CutEdit, type CutFps, type CutResolution, type EpisodeCut } from "@/lib/cut/cut-document";
import type { CanvasColorGrade } from "@/lib/canvas/canvas-color-grade";
import type { CutTextLayer } from "@/lib/cut/cut-text";
import type { CutCaptionStyleOverride } from "@/lib/cut/cut-caption";
import type { CutTransition } from "@/lib/cut/cut-transition";
import { cutLayoutWithTransitions, normalizeCutTransitions } from "@/lib/cut/cut-transition";
import { isResourceUrl, resourceIdFromStorageKey } from "@/services/api/resources";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeMetadata } from "@/types/canvas";

export type CanvasCutStemAsset = CutAsset & { stem: NonNullable<CutAsset["stem"]> };
export type CutCaptionLanguage = "auto" | "zh" | "en" | "ja" | "ko";

export function editCanvasCutDocument(document: CanvasCutDocument, edit: CutEdit): CanvasCutDocument {
    let source = document.cut;
    if (edit.type === "transitions") {
        const next = normalizeCutTransitions(source.clips, edit.transitions);
        return next?.length === document.transitions?.length && next?.every((transition, index) => transition === document.transitions?.[index]) ? document : { ...document, transitions: next };
    }
    if (edit.type === "position" && document.transitions?.length && !cutUsesFreePositions(source.clips)) {
        const rows = cutLayoutWithTransitions(source.clips, document.transitions);
        source = { ...source, clips: rows.map(({ clip, start }) => ({ ...clip, startMs: start, gapBeforeMs: undefined })) };
    }
    const cut = applyCutEdit(source, edit);
    if (edit.type === "fps") return [24, 30, 60].includes(edit.value) ? { ...document, fps: edit.value } : document;
    if (edit.type === "resolution") return edit.value === "1080p" || edit.value === "720p" ? { ...document, resolution: edit.value } : document;
    return cut === source ? document : { ...document, cut, transitions: normalizeCutTransitions(cut.clips, document.transitions) };
}

export function applyCanvasCutTranscription(current: CanvasCutDocument | null, input: CanvasCutDocument, captions: CutCue[]): CanvasCutDocument | null {
    if (!current || current.cut !== input.cut || current.transitions !== input.transitions || current.captionLanguage !== input.captionLanguage) return null;
    return { ...current, cut: { ...current.cut, captions } };
}

export function placeCanvasCutStems(document: CanvasCutDocument, clip: CutClip, assets: CanvasCutStemAsset[]): CanvasCutDocument {
    let next = document;
    for (const asset of assets) next = upsertCanvasCutSource(next, asset);
    const row = cutLayoutWithTransitions(next.cut.clips, next.transitions).find((item) => item.clip.id === clip.id);
    if (!row || row.clip.asset !== clip.asset || row.clip.inMs !== clip.inMs || row.clip.outMs !== clip.outMs || row.clip.speed !== clip.speed || !assets.length) return next;

    let cut = next.cut;
    for (const asset of assets) {
        const id = `${clip.id}:stem:${asset.stem}`;
        const previous = cut.audioLayers?.find((layer) => layer.id === id);
        const updated = applyCutEdit(cut, {
            type: "audioLayer",
            layer: {
                id,
                asset,
                role: asset.stem === "vocals" ? "voice" : "ambience",
                startMs: row.start,
                outMs: Math.min(asset.durationMs, row.end - row.start),
                volume: previous?.volume ?? row.clip.volume,
                track: previous?.track,
            },
        });
        if (updated === cut) return next;
        cut = updated;
    }
    return { ...next, cut: applyCutEdit(cut, { type: "volume", id: clip.id, value: 0 }) };
}

export const CANVAS_CUT_VERSION = 1 as const;
export const DEFAULT_CANVAS_CUT_RATIO = "16:9";

export type CanvasCutOutput = {
    nodeId: string;
    resourceId?: string;
    storageKey?: string;
    durationMs?: number;
    exportedAt: string;
};

/** 剪辑台里按时间点留下的批注；不参与成片，只供剪辑时定位与记录。 */
export type CanvasCutAnnotation = { id: string; timeMs: number; text: string };

/** 上传的 3D LUT：数据在资源文件里，剪辑稿只记录资源引用与强度。 */
export type CanvasCutLut = { name: string; resourceId: string; size: number; intensity?: number };

export type CanvasCutSavedGrade = { id: string; name: string; grade: CanvasColorGrade };

export type CanvasCutDocument = {
    version: typeof CANVAS_CUT_VERSION;
    /** 剪辑素材池：已经通过连线或上传进入本剪辑的素材。 */
    sources: CutAsset[];
    /** 已处理“连线视频自动上轨”的连接 id，避免用户删掉片段后因连线同步被反复加回。 */
    autoClipConnectionIds?: string[];
    cut: EpisodeCut;
    ratio: string;
    /** 成片分辨率；缺省 1080p。 */
    resolution?: CutResolution;
    /** 成片帧率；缺省 30fps。切换时全局 CUT_FPS 会同步为当前剪辑稿的值。 */
    fps?: CutFps;
    output?: CanvasCutOutput | null;
    /** 全片调色参数；缺省为未调色。 */
    grade?: CanvasColorGrade | null;
    /** 字幕样式预设 id；缺省用默认字幕样式。 */
    captionStyle?: string;
    /** 字幕样式预设的专业微调（字号 / 垂直位置）。 */
    captionStyleOverride?: CutCaptionStyleOverride;
    /** 额外叠加的 3D LUT（在调色参数之后/预览叠加层使用）。 */
    lut?: CanvasCutLut | null;
    /** 用户从当前调色保存的「我的预设」。 */
    savedGrades?: CanvasCutSavedGrade[];
    /** 双语字幕开关：为 true 时字幕 cue 的 translation 会和正文一起烧录/预览。 */
    bilingualSubtitles?: boolean;
    /** 生成字幕时传给离线模型的语种；缺省自动检测。 */
    captionLanguage?: CutCaptionLanguage;
    /** 浏览器本地识别的模型 id；与系统音频模型配置无关。 */
    captionModel?: string;
    captionFontScale?: number;
    /** 独立的文本层（标题字卡等）。 */
    texts?: CutTextLayer[];
    /** 相邻主轨片段之间的转场；同时被画布引用（跨段片段不存在时自动失效）。 */
    transitions?: CutTransition[];
    annotations?: CanvasCutAnnotation[];
};

export function emptyCanvasCutDocument(ratio = DEFAULT_CANVAS_CUT_RATIO): CanvasCutDocument {
    return { version: CANVAS_CUT_VERSION, sources: [], cut: { clips: [], music: null }, ratio };
}

/** 节点 metadata 里的剪辑稿没有版本或结构损坏时按「没有剪辑稿」处理，不猜。 */
export function readCanvasCutDocument(value: unknown): CanvasCutDocument | null {
    if (!value || typeof value !== "object") return null;
    const raw = value as Partial<CanvasCutDocument>;
    if (raw.version !== CANVAS_CUT_VERSION) return null;
    if (!raw.cut || typeof raw.cut !== "object" || !Array.isArray(raw.cut.clips)) return null;
    if (!Array.isArray(raw.sources)) return null;
    // 结构完整时返回原引用：调用方（编辑、回写）用引用判断稿件是否被其他路径替换。
    if (typeof raw.ratio === "string" && raw.ratio) return raw as CanvasCutDocument;
    return {
        ...(raw as CanvasCutDocument),
        version: CANVAS_CUT_VERSION,
        sources: raw.sources,
        cut: raw.cut,
        ratio: DEFAULT_CANVAS_CUT_RATIO,
        output: raw.output ?? null,
    };
}

export function canvasCutNodeMetadata(document: CanvasCutDocument): CanvasNodeMetadata {
    return { cut: document };
}

export function canvasCutDuration(document: CanvasCutDocument) {
    return cutLayoutWithTransitions(document.cut.clips, document.transitions).reduce((max, row) => Math.max(max, row.end), 0);
}

export function canvasCutRatioFromSize(width?: number, height?: number) {
    if (!width || !height || width <= 0 || height <= 0) return null;
    const round = (value: number) => Math.max(1, Math.round(value));
    let wide = round(width);
    let tall = round(height);
    let left = wide;
    let right = tall;
    while (right) [left, right] = [right, left % right];
    const divisor = Math.max(1, left);
    const ratioWide = round(width / divisor);
    const ratioTall = round(height / divisor);
    if (ratioWide > 100 || ratioTall > 100) return null;
    return `${ratioWide}:${ratioTall}`;
}

function contentResourceId(content?: string) {
    if (!content || !isResourceUrl(content)) return "";
    const match = content.split(/[?#]/, 1)[0]?.match(/\/resources\/([^/]+)\/file$/);
    return match ? decodeURIComponent(match[1]) : "";
}

export function canvasCutMediaKind(node: CanvasNodeData): CutAsset["kind"] | null {
    if (node.type === CanvasNodeType.Video) return "video";
    if (node.type === CanvasNodeType.Audio) return "audio";
    if (node.type === CanvasNodeType.Image) return "image";
    return null;
}

/**
 * 把画布媒体节点变成剪辑可用的素材快照。资源身份以显式 resourceId 存下，
 * 画布保存时的引用校验和导入导出重写都靠这个字段。
 */
export function canvasCutAssetFromNode(node: CanvasNodeData): CutAsset | null {
    const kind = canvasCutMediaKind(node);
    if (!kind) return null;
    if (node.metadata?.generatedByCutNodeId) return null;
    if (!node.metadata?.storageKey && !node.metadata?.content) return null;
    const resourceId = resourceIdFromStorageKey(node.metadata?.storageKey) || contentResourceId(node.metadata?.content);
    if (!resourceId) return null;
    const width = node.metadata?.naturalWidth;
    const height = node.metadata?.naturalHeight;
    return {
        id: `canvas:${node.id}`,
        origin: "canvas",
        name: node.title || "未命名素材",
        durationMs: Math.max(0, Math.round(Number(node.metadata?.durationMs) || 0)),
        kind,
        resourceId,
        storageKey: node.metadata?.storageKey || `resource:${resourceId}`,
        nodeId: node.id,
        ...(width && height ? { width, height } : {}),
    };
}

export function sameCanvasCutSource(left: CutAsset, right: CutAsset) {
    return left.nodeId === right.nodeId && left.resourceId === right.resourceId;
}

/** 把素材放进素材池；同一个节点 + 同一资源只保留一条。 */
export function upsertCanvasCutSource(document: CanvasCutDocument, asset: CutAsset): CanvasCutDocument {
    const existing = document.sources.find((source) => sameCanvasCutSource(source, asset));
    if (existing) {
        if (existing.name === asset.name && existing.durationMs === asset.durationMs && existing.resourceId === asset.resourceId) return document;
        return { ...document, sources: document.sources.map((source) => (source === existing ? { ...existing, ...asset } : source)) };
    }
    return { ...document, sources: [...document.sources, asset] };
}

/** 时间线为空时把第一条视频整段放入主轨，对应参考图「选了素材就出现画面」。 */
export function withInitialCanvasCutClip(document: CanvasCutDocument, asset: CutAsset): CanvasCutDocument {
    if (asset.kind !== "video" || !asset.durationMs || document.cut.clips.length) return document;
    const clip: CutClip = wholeClip(asset, crypto.randomUUID());
    return { ...document, ratio: canvasCutRatioFromSize(asset.width, asset.height) || document.ratio, cut: { ...document.cut, clips: [clip] } };
}

/**
 * 新连接/新选择的视频自动进时间线：第一条沿用初始规则（同时确定画幅），
 * 后续视频追加到当前末尾，保证连接多个视频时每个都能看到并参与剪辑。
 */
export function withConnectedCanvasCutClip(document: CanvasCutDocument, asset: CutAsset): CanvasCutDocument {
    if (asset.kind !== "video" || !asset.durationMs) return document;
    const initialized = withInitialCanvasCutClip(document, asset);
    if (initialized !== document) return initialized;
    if (document.cut.clips.some((clip) => clip.asset.id === asset.id)) return document;
    const cut = applyCutEdit(document.cut, { type: "append", clip: wholeClip(asset, crypto.randomUUID()) });
    return cut === document.cut ? document : { ...document, cut };
}

export type ConnectedCanvasCutSource = { connectionId: string; asset: CutAsset };

/**
 * 把连到剪辑节点的视频来源同步进时间线：
 * - 新来源会进入素材池并自动上轨；
 * - 只有第一次见到这条连接时才自动上轨，之后用户删除片段不会被重复加回来。
 */
export function reconcileConnectedCanvasCutSources(document: CanvasCutDocument, connected: ConnectedCanvasCutSource[]): CanvasCutDocument {
    let next = document;
    let changed = false;
    const synced = new Set(document.autoClipConnectionIds ?? []);
    for (const { connectionId, asset } of connected) {
        if (!next.sources.some((source) => sameCanvasCutSource(source, asset))) {
            next = upsertCanvasCutSource(next, asset);
            changed = true;
        }
        if (synced.has(connectionId)) continue;
        const withClip = withConnectedCanvasCutClip(next, asset);
        if (withClip !== next) {
            next = withClip;
            changed = true;
        }
        synced.add(connectionId);
    }
    const nextSynced = connected.map((item) => item.connectionId);
    const syncedUnchanged = Array.isArray(document.autoClipConnectionIds) && document.autoClipConnectionIds.length === nextSynced.length && document.autoClipConnectionIds.every((id, index) => id === nextSynced[index]);
    if (!changed && syncedUnchanged) return document;
    return { ...next, autoClipConnectionIds: nextSynced };
}

/** 来源节点被删除后，同步清掉素材池和所有引用它的剪辑内容（片段/配乐/音轨/画中画）。 */
export function pruneCanvasCutDeletedSources(document: CanvasCutDocument, liveNodeIds: ReadonlySet<string>): CanvasCutDocument {
    const missing = (asset: CutAsset | null | undefined) => Boolean(asset?.nodeId && !liveNodeIds.has(asset.nodeId));
    const sources = document.sources.filter((source) => !missing(source));
    const clips = document.cut.clips.filter((clip) => !missing(clip.asset));
    const audioLayers = document.cut.audioLayers?.filter((layer) => !missing(layer.asset));
    const music = document.cut.music && missing(document.cut.music.asset) ? null : document.cut.music;
    const overlay = document.cut.overlay && missing(document.cut.overlay.asset) ? null : document.cut.overlay;
    const overlays = document.cut.overlays?.filter((item) => !missing(item.asset));
    const changed =
        sources.length !== document.sources.length ||
        clips.length !== document.cut.clips.length ||
        (audioLayers?.length ?? 0) !== (document.cut.audioLayers?.length ?? 0) ||
        music !== document.cut.music ||
        overlay !== document.cut.overlay ||
        (overlays?.length ?? 0) !== (document.cut.overlays?.length ?? 0);
    if (!changed) return document;
    return {
        ...document,
        sources,
        transitions: normalizeCutTransitions(clips, document.transitions),
        cut: {
            ...document.cut,
            clips,
            music,
            ...(document.cut.audioLayers !== undefined ? { audioLayers } : {}),
            ...(document.cut.overlay !== undefined ? { overlay } : {}),
            ...(document.cut.overlays !== undefined ? { overlays } : {}),
        },
    };
}

export function canvasCutSourceNodeIds(document: CanvasCutDocument) {
    return new Set(document.sources.map((source) => source.nodeId).filter((id): id is string => Boolean(id)));
}
