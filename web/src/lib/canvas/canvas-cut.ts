import {
    applyCutEdit,
    cutAudioDuration,
    cutAudioRange,
    cutOverlays,
    cutUsesFreePositions,
    MIN_CUT_MS,
    resolveFreeClips,
    wholeClip,
    type CutAsset,
    type CutClip,
    type CutCue,
    type CutEdit,
    type CutFps,
    type CutResolution,
    type EpisodeCut,
} from "@/lib/cut/cut-document";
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

export function sameCutAudioInput(current: CanvasCutDocument, input: CanvasCutDocument) {
    return current.cut === input.cut && current.transitions === input.transitions;
}

export function cutFileDropLane(className: string, kind: string | null, type: string, duration: number) {
    return className.split(/\s+/).includes("cut-aux-lane") && ((kind === "audio" && type.startsWith("audio/")) || (kind === "overlay" && type.startsWith("video/") && duration > 0));
}

export function applyCanvasCutTranscription(current: CanvasCutDocument | null, input: CanvasCutDocument, captions: CutCue[]): CanvasCutDocument | null {
    if (!current || !sameCutAudioInput(current, input) || current.captionLanguage !== input.captionLanguage) return null;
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

export type CutRequest = { id?: string; operation: "transcribe" | "separate" | "exportVideo" | "exportAudio" | "smartSplit" | "roughCut" | "mix"; clipId?: string; assetId?: string; resourceId?: string; inMs?: number; outMs?: number; speed?: number };
export function cutRequestClip(clips: CutClip[], request?: CutRequest) {
    if (!request?.clipId || !request.assetId) return undefined;
    return clips.find(
        (clip) => clip.id === request.clipId && clip.asset.id === request.assetId && (clip.asset.resourceId ?? "") === (request.resourceId ?? "") && clip.inMs === request.inMs && clip.outMs === request.outMs && (clip.speed ?? 1) === request.speed,
    );
}
export type CutResult = CutRequest & { status: "completed" | "failed" | "cancelled" };

export function finishCutRequest(doc: CanvasCutDocument, request: CutRequest, status: CutResult["status"]): CanvasCutDocument {
    if (!doc.agentRequest || doc.agentRequest.id !== request.id || doc.agentRequest.operation !== request.operation) return doc;
    const [agentRequest, ...agentQueue] = doc.agentQueue ?? [];
    return { ...doc, agentRequest, agentQueue, agentResults: [...(doc.agentResults ?? []).slice(-15), { ...request, status }] };
}

export type CanvasCutDocument = {
    agentRequest?: CutRequest;
    agentQueue?: CutRequest[];
    agentResults?: CutResult[];
    version: typeof CANVAS_CUT_VERSION;
    /** 剪辑素材池：已经通过连线或上传进入本剪辑的素材。 */
    sources: CutAsset[];
    /** 已自动上轨的连接，避免用户删掉片段后因连线同步被反复加回。 */
    autoClipConnectionIds?: string[];
    audioConnectionsSynced?: boolean;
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
    return cutLayoutWithTransitions(document.cut.clips, document.transitions).reduce((max, row) => Math.max(max, row.end), cutAudioDuration(document.cut));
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
        durationMs: kind === "image" ? 3000 : Math.max(0, Math.round(Number(node.metadata?.durationMs) || 0)),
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
    if (asset.nodeId && asset.durationMs && document.sources.some((source) => source.id === asset.id && (source.resourceId !== asset.resourceId || source.durationMs !== asset.durationMs))) {
        // 节点重新生成后沿用片段身份和编辑参数，只把越界的裁剪收回到新素材范围。
        const cut = document.cut;
        const limit = asset.durationMs;
        const replace = <T extends { asset: CutAsset; inMs?: number; outMs?: number; durationMs?: number }>(item: T): T => {
            if (item.asset.id !== asset.id) return item;
            const inMs = item.inMs ?? 0;
            return {
                ...item,
                asset,
                inMs,
                ...(item.outMs !== undefined ? { outMs: item.outMs === item.asset.durationMs ? limit : Math.min(item.outMs, limit) } : {}),
                ...(item.durationMs !== undefined ? { durationMs: Math.min(item.durationMs, limit - inMs) } : {}),
            };
        };
        // 拆分后的区间只能与新素材取交集，不能把越界片段都挪到最后 100 毫秒。
        const intersects = (item: { asset: CutAsset; inMs?: number }) => item.asset.id !== asset.id || (item.inMs ?? 0) + Math.min(MIN_CUT_MS, limit) <= limit;
        const replaced = cut.clips.filter(intersects).map(replace);
        const clips = asset.kind === "video" && cutUsesFreePositions(replaced) ? resolveFreeClips(replaced) : replaced;
        // 原本紧邻的自动配音一起移动；跨过空位时只推开发生碰撞的部分。
        let oldEnd = 0,
            newEnd = 0;
        const audioLayers = cut.audioLayers?.filter(intersects).map((layer) => {
            let next = replace(layer);
            if (layer.role !== "voice") return next;
            if (layer.autoPlaced && oldEnd !== newEnd && layer.startMs >= oldEnd) next = { ...next, startMs: layer.startMs === oldEnd ? newEnd : Math.max(layer.startMs, newEnd) };
            oldEnd = layer.startMs + cutAudioRange(layer).durationMs;
            newEnd = next.startMs + cutAudioRange(next).durationMs;
            return next;
        });
        return {
            ...document,
            sources: [...document.sources.filter((source) => source.id !== asset.id), asset],
            transitions: normalizeCutTransitions(clips, document.transitions),
            cut: { ...cut, clips, music: cut.music && intersects(cut.music) ? replace(cut.music) : null, audioLayers, overlay: cut.overlay && intersects(cut.overlay) ? replace(cut.overlay) : null, overlays: cut.overlays?.filter(intersects).map(replace) },
        };
    }
    const existing = document.sources.find((source) => sameCanvasCutSource(source, asset));
    if (existing) {
        if (existing.name === asset.name && existing.durationMs === asset.durationMs && existing.resourceId === asset.resourceId) return document;
        return { ...document, sources: document.sources.map((source) => (source === existing ? { ...existing, ...asset } : source)) };
    }
    return { ...document, sources: [...document.sources, asset] };
}

/** 第一条画面素材确定主轨画幅。 */
export function withInitialCanvasCutClip(document: CanvasCutDocument, asset: CutAsset): CanvasCutDocument {
    if ((asset.kind !== "video" && asset.kind !== "image") || !asset.durationMs || document.cut.clips.length) return document;
    const clip: CutClip = wholeClip(asset, crypto.randomUUID());
    return { ...document, ratio: canvasCutRatioFromSize(asset.width, asset.height) || document.ratio, cut: { ...document.cut, clips: [clip] } };
}

/**
 * 图片和视频顺排主轨，音频顺排配音轨；手动指定的配乐、环境声和画中画不重复上轨。
 */
export function withConnectedCanvasCutClip(document: CanvasCutDocument, asset: CutAsset, following?: ReadonlySet<string>): CanvasCutDocument {
    if (!asset.durationMs) return document;
    if (asset.kind === "audio") {
        const { music, audioLayers } = document.cut;
        if (music?.asset.id === asset.id || audioLayers?.some((layer) => layer.asset.id === asset.id)) return document;
        const before = following && audioLayers?.findIndex((layer) => layer.autoPlaced && layer.role === "voice" && following.has(layer.asset.id));
        if (audioLayers && before !== undefined && before >= 0) {
            const startMs = cutAudioDuration({ ...document.cut, music: null, audioLayers: audioLayers.slice(0, before).filter((l) => l.role === "voice") });
            let cursor = startMs + asset.durationMs;
            const layers = audioLayers.map((layer, index) => {
                if (index < before || !layer.autoPlaced || layer.role !== "voice" || layer.startMs >= cursor) return layer;
                const shifted = { ...layer, startMs: cursor };
                cursor += cutAudioRange(layer).durationMs;
                return shifted;
            });
            layers.splice(before, 0, { id: crypto.randomUUID(), asset, role: "voice", volume: 1, autoPlaced: true, startMs });
            return { ...document, cut: { ...document.cut, audioLayers: layers } };
        }
        const cut = applyCutEdit(document.cut, {
            type: "audioLayer",
            layer: { id: crypto.randomUUID(), asset, role: "voice", volume: 1, autoPlaced: true, startMs: cutAudioDuration({ ...document.cut, music: null, audioLayers: audioLayers?.filter((layer) => layer.role === "voice") }) },
        });
        return { ...document, cut };
    }
    if (asset.kind !== "video" && asset.kind !== "image") return document;
    if (cutOverlays(document.cut).some((overlay) => overlay.asset.id === asset.id)) return document;
    const initialized = withInitialCanvasCutClip(document, asset);
    if (initialized !== document) return initialized;
    if (document.cut.clips.some((clip) => clip.asset.id === asset.id)) return document;
    const before = document.cut.clips.findIndex((clip) => following?.has(clip.asset.id));
    if (before >= 0 && !cutUsesFreePositions(document.cut.clips)) {
        const clips = [...document.cut.clips];
        clips.splice(before, 0, wholeClip(asset, crypto.randomUUID()));
        return { ...document, cut: { ...document.cut, clips }, transitions: normalizeCutTransitions(clips, document.transitions) };
    }
    const cut = applyCutEdit(document.cut, { type: "append", clip: wholeClip(asset, crypto.randomUUID()) });
    return cut === document.cut ? document : { ...document, cut };
}

export type ConnectedCanvasCutSource = { connectionId: string; asset: CutAsset };

/**
 * 把连到剪辑节点的媒体来源同步进时间线：
 * - 新来源会进入素材池并自动上轨；
 * - 只有第一次见到这条连接时才自动上轨，之后用户删除片段不会被重复加回来。
 */
export function reconcileConnectedCanvasCutSources(document: CanvasCutDocument, connected: ConnectedCanvasCutSource[], droppedNodeIds?: ReadonlySet<string>): CanvasCutDocument {
    let next = document;
    const synced = new Set(document.autoClipConnectionIds ?? []);
    const nextSynced: string[] = [];
    const following = new Set(connected.map((link) => link.asset.id));
    for (const { connectionId, asset } of connected) {
        following.delete(asset.id);
        const dropped = asset.nodeId && droppedNodeIds?.has(asset.nodeId);
        const existing = next.sources.find((source) => source.id === asset.id);
        if (!existing || (asset.durationMs && (existing.durationMs !== asset.durationMs || !sameCanvasCutSource(existing, asset) || next.sources.some((source) => source.id === asset.id && source.resourceId !== asset.resourceId))))
            next = upsertCanvasCutSource(next, asset);
        // 元数据可能晚于连线到达，不能把等待时长的素材误记成已上轨。
        if (!asset.durationMs && (dropped || !synced.has(connectionId) || !existing?.durationMs)) continue;
        // 旧版只对视频上轨，却也记录了音频连线；只在首次升级时补一次。
        if (dropped || !synced.has(connectionId) || !existing?.durationMs || (asset.kind === "audio" && !document.audioConnectionsSynced)) next = withConnectedCanvasCutClip(next, asset, following);
        nextSynced.push(connectionId);
    }
    const syncedUnchanged = Array.isArray(document.autoClipConnectionIds) && document.autoClipConnectionIds.length === nextSynced.length && document.autoClipConnectionIds.every((id, index) => id === nextSynced[index]);
    if (next === document && syncedUnchanged && document.audioConnectionsSynced) return document;
    return { ...next, autoClipConnectionIds: nextSynced, audioConnectionsSynced: true };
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
