import type { CanvasColorGrade } from "@/lib/canvas/canvas-color-grade";
import type { CutTextLayer } from "./cut-text";
import type { CutTransition } from "./cut-transition";

export type CutAsset = {
    /** 剪辑内的素材身份；画布素材保留 clip 引用，不因源节点资源变化而漂移。 */
    id: string;
    origin: "episode" | "file" | "canvas";
    name: string;
    durationMs: number;
    contentDurationMs?: number;
    segmentIndex?: number;
    posterId?: string;
    /** 画布素材：服务端资源 id。显式字段会被画布引用校验与导入导出重写识别。 */
    resourceId?: string;
    storageKey?: string;
    /** 画布素材：来源节点 id（用于定位、断链提示与同步最新版本）。 */
    nodeId?: string;
    userScope?: string;
    kind?: "video" | "audio" | "image";
    width?: number;
    height?: number;
    /** 声音分离生成的派生音频：来源素材 id 与 stem 类型（用于素材面板分组）。 */
    stemOf?: string;
    stem?: "vocals" | "instrumental";
};
export type CutFraming = { scale: number; panX: number; panY: number };
export type CutFramingKey = { sourceMs: number; framing: CutFraming };
export type CutClip = {
    id: string;
    asset: CutAsset;
    inMs: number;
    outMs: number;
    volume: number;
    caption: string;
    speed?: number;
    framing?: CutFraming;
    framingKeys?: CutFramingKey[];
    fadeInMs?: number;
    fadeOutMs?: number;
    fadeInAnchorMs?: number;
    fadeOutAnchorMs?: number;
    matchLoudness?: boolean;
    softenJoin?: boolean;
    /** 与上一片段之间留出的空白（毫秒）；主轨自由位置靠它实现。 */
    gapBeforeMs?: number;
    /** 主轨自由定位：片段在时间线上的绝对起点（毫秒）；设置后由它决定布局。 */
    startMs?: number;
    /** 主视频轨编号（0 为底层，越大越靠上）；同一轨内片段不重叠。 */
    track?: number;
    /** 片段级调色；存在时覆盖全片 grade（用于“当前片段”调色）。 */
    grade?: CanvasColorGrade | null;
};
export type CutMusic = { asset: CutAsset; startMs: number; volume: number; fadeMs?: number; duckVoice?: boolean; track?: number; inMs?: number; outMs?: number };
export type CutAudioLayer = { id: string; autoPlaced?: boolean; role: "voice" | "ambience"; asset: CutAsset; startMs: number; volume: number; track?: number; inMs?: number; outMs?: number };
export type CutCue = {
    id: string;
    startMs: number;
    endMs: number;
    text: string;
    translation?: string;
    track?: number;
    /** 字幕块中心在画面中的归一化位置（0~1）。 */
    x?: number;
    y?: number;
    /** 相对字幕样式字号的倍率。 */
    fontScale?: number;
};
export type CutOverlay = { id?: string; asset: CutAsset; startMs: number; durationMs: number; inMs?: number; corner: "tl" | "tr" | "bl" | "br"; scale: number; track?: number };
export type EpisodeCut = { clips: CutClip[]; music: CutMusic | null; audioLayers?: CutAudioLayer[]; overlay?: CutOverlay | null; overlays?: CutOverlay[]; captions?: CutCue[]; texts?: CutTextLayer[] };

/** 多视频叠层以 overlays 为准；老剪辑稿的单 overlay 继续兼容读取。 */
export function cutOverlays(cut: EpisodeCut): CutOverlay[] {
    return cut.overlays ?? (cut.overlay ? [cut.overlay] : []);
}

/** 音乐 / 配音 / 环境声在时间线上实际播放的素材区间；省略裁剪时取整段素材。 */
export function cutAudioRange(track: { asset: CutAsset; inMs?: number; outMs?: number }) {
    const limit = Math.max(0, track.asset.durationMs);
    const inMs = Math.max(0, Math.min(limit, Math.round(track.inMs ?? 0)));
    const outMs = Math.max(inMs, Math.min(limit, Math.round(track.outMs ?? limit)));
    return { inMs, outMs, durationMs: outMs - inMs };
}

export function cutAudioDuration(cut: EpisodeCut) {
    const tracks = [...(cut.audioLayers ?? []), ...(cut.music ? [cut.music] : [])];
    return tracks.reduce((end, track) => Math.max(end, track.startMs + cutAudioRange(track).durationMs), 0);
}

function validCutAudioTrim(track: { asset: CutAsset; inMs?: number; outMs?: number }) {
    if (track.inMs === undefined && track.outMs === undefined) return true;
    const inMs = track.inMs ?? 0;
    const outMs = track.outMs ?? track.asset.durationMs;
    return Number.isInteger(inMs) && Number.isInteger(outMs) && inMs >= 0 && outMs <= track.asset.durationMs && outMs - inMs >= MIN_CUT_MS;
}

export type CutEdit =
    | { type: "append"; clip: CutClip }
    | { type: "insert"; clip: CutClip; atMs: number; rightId: string }
    | { type: "remove"; id: string }
    | { type: "move"; id: string; to: number }
    | { type: "split"; id: string; offsetMs: number; newId: string }
    | { type: "splitEqual"; id: string; newIds: string[] }
    | { type: "trim"; id: string; inMs: number; outMs: number }
    | { type: "speed"; id: string; speed: number }
    | { type: "framing"; id: string; framing: CutFraming }
    | { type: "framingKey"; id: string; sourceMs: number; framing: CutFraming | null }
    | { type: "fade"; id: string; edge: "fadeInMs" | "fadeOutMs"; ms: number }
    | { type: "duplicate"; id: string; newId: string }
    | { type: "caption"; id: string; text: string }
    | { type: "captions"; cues: CutCue[] }
    | { type: "text"; texts: CutTextLayer[] }
    | { type: "volume"; id: string; value: number }
    | { type: "music"; music: CutMusic | null }
    | { type: "sourceAudio"; id: string; field: "matchLoudness" | "softenJoin"; enabled: boolean }
    | { type: "audioLayer"; layer: CutAudioLayer }
    | { type: "removeAudioLayer"; id: string }
    | { type: "overlay"; overlay: CutOverlay | null }
    | { type: "overlays"; overlays: CutOverlay[] }
    | { type: "gap"; id: string; gapBeforeMs: number }
    | { type: "position"; id: string; startMs: number; track?: number }
    | { type: "transitions"; transitions: CutTransition[] | undefined }
    | { type: "fps"; value: CutFps }
    | { type: "resolution"; value: CutResolution };

export const MIN_CUT_MS = 100;
export type CutFps = 24 | 30 | 60;
export const CUT_FPS_OPTIONS: CutFps[] = [24, 30, 60];
export let CUT_FPS: CutFps = 30;
export function setCutFps(fps: CutFps) {
    CUT_FPS = fps;
}
export type CutResolution = "1080p" | "720p";
export const CUT_RESOLUTION_HEIGHTS: Record<CutResolution, number> = { "1080p": 1080, "720p": 720 };
export const CUT_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
export const ORIGINAL_FRAMING: CutFraming = { scale: 1, panX: 0, panY: 0 };

export function cutTimecode(ms: number) {
    const frames = Math.round((ms * CUT_FPS) / 1000);
    const seconds = Math.floor(frames / CUT_FPS);
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60, frames % CUT_FPS].map((part) => String(part).padStart(2, "0")).join(":");
}

function validFraming({ scale, panX, panY }: CutFraming) {
    return [scale, panX, panY].every(Number.isFinite) && scale >= 1 && scale <= 2 && Math.abs(panX) <= 1 && Math.abs(panY) <= 1;
}

export function cutTransform({ scale, panX, panY }: CutFraming) {
    return { scale, x: -50 * (scale - 1) * panX, y: -50 * (scale - 1) * panY };
}

export function cutFramingAt(clip: CutClip, sourceMs: number): CutFraming {
    const keys = clip.framingKeys;
    if (!keys?.length) return clip.framing ?? ORIGINAL_FRAMING;
    const next = keys.findIndex((key) => key.sourceMs >= sourceMs);
    if (next < 0) return keys[keys.length - 1].framing;
    const right = keys[next];
    if (!next || right.sourceMs === sourceMs) return right.framing;
    const left = keys[next - 1];
    const amount = (sourceMs - left.sourceMs) / (right.sourceMs - left.sourceMs);
    const lerp = (from: number, to: number) => from + (to - from) * amount;
    const from = cutTransform(left.framing);
    const to = cutTransform(right.framing);
    const scale = lerp(from.scale, to.scale);
    const pan = (start: number, end: number) => (scale === 1 ? 0 : Math.max(-1, Math.min(1, lerp(start, end) / (-50 * (scale - 1)))));
    return { scale, panX: pan(from.x, to.x), panY: pan(from.y, to.y) };
}

export function cutMotionPoints(clip: CutClip) {
    return [
        { offsetMs: 0, ...cutTransform(cutFramingAt(clip, clip.inMs)) },
        ...(clip.framingKeys ?? []).filter(({ sourceMs }) => sourceMs > clip.inMs && sourceMs < clip.outMs).map(({ sourceMs, framing }) => ({ offsetMs: (sourceMs - clip.inMs) / (clip.speed ?? 1), ...cutTransform(framing) })),
        { offsetMs: (clip.outMs - clip.inMs) / (clip.speed ?? 1), ...cutTransform(cutFramingAt(clip, clip.outMs)) },
    ];
}

export function cutFramingKeyNear(clip: CutClip, sourceMs: number) {
    const halfFrame = (500 * (clip.speed ?? 1)) / CUT_FPS;
    return clip.framingKeys?.find((key) => key.sourceMs >= clip.inMs && key.sourceMs <= clip.outMs && Math.abs(key.sourceMs - sourceMs) <= halfFrame);
}

export function clipOffsetAt(clip: CutClip, sourceMs: number) {
    const speed = clip.speed ?? 1;
    return Math.round(sourceMs / speed) - Math.round(clip.inMs / speed);
}

export function clipDuration(clip: CutClip) {
    return clipOffsetAt(clip, clip.outMs);
}

export function sourceAt(clip: CutClip, offsetMs: number) {
    if (offsetMs <= 0) return clip.inMs;
    if (offsetMs >= clipDuration(clip)) return clip.outMs;
    const speed = clip.speed ?? 1;
    const sourceMs = Math.round((Math.round(clip.inMs / speed) + offsetMs) * speed);
    return Math.max(clip.inMs, Math.min(clip.outMs, sourceMs));
}

export function canSplitClip(clip: CutClip, offsetMs: number) {
    const point = sourceAt(clip, offsetMs);
    return point - clip.inMs >= MIN_CUT_MS && clip.outMs - point >= MIN_CUT_MS;
}

export function maxEqualCutParts(clip: CutClip) {
    return Math.floor((clip.outMs - clip.inMs) / MIN_CUT_MS);
}

export function cutFadeWindow(clip: CutClip) {
    const duration = clipDuration(clip);
    const max = Math.floor(duration / 2);
    return {
        duration,
        inStart: clipOffsetAt(clip, clip.fadeInAnchorMs ?? clip.inMs),
        outEnd: clipOffsetAt(clip, clip.fadeOutAnchorMs ?? clip.outMs),
        fadeIn: clip.fadeInAnchorMs === undefined ? Math.min(clip.fadeInMs ?? 0, max) : (clip.fadeInMs ?? 0),
        fadeOut: clip.fadeOutAnchorMs === undefined ? Math.min(clip.fadeOutMs ?? 0, max) : (clip.fadeOutMs ?? 0),
    };
}

export function cutFadeGain(window: ReturnType<typeof cutFadeWindow>, offset: number) {
    const { inStart, outEnd, fadeIn, fadeOut } = window;
    const rising = fadeIn ? Math.max(0, Math.min(1, (offset - inStart) / fadeIn)) : 1;
    const falling = fadeOut ? Math.max(0, Math.min(1, (outEnd - offset) / fadeOut)) : 1;
    return rising * falling;
}

export function cutFades(clip: CutClip) {
    const { duration, inStart, outEnd, fadeIn, fadeOut } = cutFadeWindow(clip);
    return {
        fadeIn: Math.max(0, Math.min(duration, inStart + fadeIn) - Math.max(0, inStart)),
        fadeOut: Math.max(0, Math.min(duration, outEnd) - Math.max(0, outEnd - fadeOut)),
    };
}

export function overlayPosition(overlay: CutOverlay) {
    const right = overlay.corner.endsWith("r");
    const bottom = overlay.corner.startsWith("b");
    return { x: right ? 0.96 - overlay.scale : 0.04, y: bottom ? 0.96 - overlay.scale : 0.04 };
}

export function initialCutOutMs(durationMs: number, contentDurationMs = 0) {
    return contentDurationMs > 0 ? Math.min(durationMs, contentDurationMs) : durationMs;
}

export function wholeClip(asset: CutAsset, id: string): CutClip {
    if (!asset.durationMs) throw new Error("时长未知的素材不能直接加入主轨");
    return { id, asset, inMs: 0, outMs: initialCutOutMs(asset.durationMs, asset.contentDurationMs), volume: 1, caption: "" };
}

export function cutLayout(clips: CutClip[]) {
    const free = clips.some((clip) => clip.startMs !== undefined);
    let cursor = 0;
    return clips.map((clip) => {
        const start = clip.startMs !== undefined ? Math.max(0, clip.startMs) : cursor + (free ? 0 : Math.max(0, clip.gapBeforeMs ?? 0));
        cursor = start + clipDuration(clip);
        return { clip, start, end: cursor };
    });
}

export function cutUsesFreePositions(clips: CutClip[]) {
    return clips.some((clip) => clip.startMs !== undefined);
}

export function cutTrackValue(track?: number) {
    return Number.isInteger(track) ? (track as number) : 0;
}

export function cutClipTrack(clip: CutClip) {
    return cutTrackValue(clip.track);
}

export function cutLayerTrack(layer: CutAudioLayer, index: number) {
    return layer.track === undefined ? index + 1 : cutTrackValue(layer.track);
}

function materializeFreeClips(clips: CutClip[]) {
    const rows = cutLayout(clips);
    return clips.map((clip, index) => ({ ...clip, startMs: rows[index].start, gapBeforeMs: undefined }));
}

/** 按绝对起点重排，并在每条视频轨内从左到右把碰撞片段推到前一段结束处。 */
export function resolveFreeClips(clips: CutClip[]) {
    const byTrack = new Map<number, Array<{ clip: CutClip; index: number }>>();
    clips.forEach((clip, index) => {
        const track = cutClipTrack(clip);
        const group = byTrack.get(track) ?? [];
        group.push({ clip, index });
        byTrack.set(track, group);
    });
    const resolved: Array<{ clip: CutClip; index: number }> = [];
    for (const group of byTrack.values()) {
        group.sort((left, right) => (left.clip.startMs ?? 0) - (right.clip.startMs ?? 0) || left.index - right.index);
        let cursor = 0;
        for (const entry of group) {
            const requested = Math.max(0, Math.round(entry.clip.startMs ?? cursor));
            const start = Math.max(requested, cursor);
            cursor = start + clipDuration(entry.clip);
            resolved.push({ clip: start === entry.clip.startMs ? entry.clip : { ...entry.clip, startMs: start }, index: entry.index });
        }
    }
    return resolved.sort((left, right) => (left.clip.startMs ?? 0) - (right.clip.startMs ?? 0) || cutClipTrack(left.clip) - cutClipTrack(right.clip) || left.index - right.index).map(({ clip }) => clip);
}

function subtractTimeBlocks(start: number, end: number, blocks: Array<[number, number]>) {
    let parts: Array<[number, number]> = [[start, end]];
    for (const [blockStart, blockEnd] of blocks) {
        const next: Array<[number, number]> = [];
        for (const [partStart, partEnd] of parts) {
            if (blockEnd <= partStart || blockStart >= partEnd) {
                next.push([partStart, partEnd]);
                continue;
            }
            if (blockStart > partStart) next.push([partStart, blockStart]);
            if (blockEnd < partEnd) next.push([blockEnd, partEnd]);
        }
        parts = next;
    }
    return parts;
}

/**
 * 多视频轨合成时只保留每个时刻最上方能看到的片段；这里把下方片段按上方占用时间切成可见段，
 * 让现有单轨串接式导出/预览逻辑无需重写 FFmpeg overlay 链即可正确处理上层画面。
 */
export function cutFlattenVideoTracks(clips: CutClip[]) {
    if (new Set(clips.map((clip) => cutClipTrack(clip))).size <= 1) return clips;
    const rows = cutLayout(clips);
    const result: CutClip[] = [];
    for (const row of rows) {
        const track = cutClipTrack(row.clip);
        const blocks = rows
            .filter((other) => cutClipTrack(other.clip) > track)
            .map((other): [number, number] => [other.start, other.end])
            .sort((left, right) => left[0] - right[0]);
        const visible = subtractTimeBlocks(row.start, row.end, blocks);
        const speed = row.clip.speed ?? 1;
        visible.forEach(([start, end], index) => {
            const first = index === 0;
            const last = index === visible.length - 1;
            const inMs = Math.max(row.clip.inMs, Math.min(row.clip.outMs, Math.round(row.clip.inMs + (start - row.start) * speed)));
            const outMs = Math.max(inMs, Math.min(row.clip.outMs, Math.round(row.clip.inMs + (end - row.start) * speed)));
            if (outMs - inMs < 1) return;
            result.push({
                ...row.clip,
                id: `${row.clip.id}·visible${index}`,
                inMs,
                outMs,
                startMs: start,
                fadeInMs: first ? row.clip.fadeInMs : 0,
                fadeOutMs: last ? row.clip.fadeOutMs : 0,
                fadeInAnchorMs: undefined,
                fadeOutAnchorMs: undefined,
                softenJoin: first && row.clip.softenJoin,
            });
        });
    }
    return result.sort((left, right) => (left.startMs ?? 0) - (right.startMs ?? 0) || cutClipTrack(left) - cutClipTrack(right));
}

export function cutInsertionTime(row: ReturnType<typeof cutLayout>[number], position: number) {
    const offset = position - row.start;
    if (canSplitClip(row.clip, offset)) return row.start + clipOffsetAt(row.clip, sourceAt(row.clip, offset));
    return position - row.start < row.end - position ? row.start : row.end;
}

function insertCutClip(project: EpisodeCut, edit: Extract<CutEdit, { type: "insert" }>): EpisodeCut {
    const { clip, atMs, rightId } = edit;
    const duration = clipDuration(clip);
    const layout = cutLayout(project.clips);
    const free = cutUsesFreePositions(project.clips);
    if (!Number.isSafeInteger(atMs) || atMs < 0 || atMs > (layout.at(-1)?.end ?? 0) || duration <= 0) return project;
    let clips = project.clips;
    let inserted = clip;
    let index = layout.findIndex(({ end }) => end > atMs);
    if (index === -1) index = clips.length;
    const row = layout[index];
    if (row && atMs > row.start) {
        const divided = applyCutEdit(project, { type: "split", id: row.clip.id, offsetMs: atMs - row.start, newId: rightId });
        if (divided === project) return project;
        clips = divided.clips;
        index++;
    } else if (row && !free) {
        const previousEnd = layout[index - 1]?.end ?? 0;
        inserted = { ...clip, gapBeforeMs: Math.max(0, atMs - previousEnd) || undefined };
        const rightGap = Math.max(0, row.start - (atMs + duration));
        clips = clips.map((item) => (item.id === row.clip.id ? { ...item, gapBeforeMs: rightGap || undefined } : item));
    }
    if (free) {
        inserted = { ...clip, startMs: atMs, gapBeforeMs: undefined };
        clips = clips.map((item, clipIndex) => (clipIndex >= index ? { ...item, startMs: (item.startMs ?? atMs) + duration } : item));
    }
    const shiftStart = <T extends { startMs: number }>(item: T): T => (item.startMs < atMs ? item : { ...item, startMs: item.startMs + duration });
    const captions = project.captions?.flatMap((cue) => {
        if (cue.endMs <= atMs) return [cue];
        if (cue.startMs >= atMs) return [{ ...cue, startMs: cue.startMs + duration, endMs: cue.endMs + duration }];
        return [
            { ...cue, endMs: atMs },
            { ...cue, id: `${cue.id}-${clip.id}`, startMs: atMs + duration, endMs: cue.endMs + duration },
        ].filter(({ startMs, endMs }) => Math.ceil((startMs * CUT_FPS) / 1000) < Math.ceil((endMs * CUT_FPS) / 1000));
    });
    return {
        ...project,
        clips: [...clips.slice(0, index), inserted, ...clips.slice(index)],
        captions,
        music: project.music && shiftStart(project.music),
        audioLayers: project.audioLayers?.map(shiftStart),
        overlay: project.overlay && shiftStart(project.overlay),
        overlays: project.overlays?.map(shiftStart),
    };
}

export function applyCutEdit(project: EpisodeCut, edit: CutEdit): EpisodeCut {
    if (edit.type === "insert") return insertCutClip(project, edit);
    if (edit.type === "captions") return { ...project, captions: edit.cues };
    if (edit.type === "text") return { ...project, texts: edit.texts };
    if (edit.type === "transitions") return { ...project };
    if (edit.type === "fps" || edit.type === "resolution") return { ...project };
    if (edit.type === "music") {
        if (edit.music && !validCutAudioTrim(edit.music)) return project;
        return { ...project, music: edit.music, audioLayers: edit.music ? project.audioLayers?.filter((layer) => !layer.autoPlaced || layer.asset.id !== edit.music?.asset.id) : project.audioLayers };
    }
    if (edit.type === "audioLayer") {
        const layer = edit.layer;
        if (!Number.isSafeInteger(layer.startMs) || layer.startMs < 0 || !Number.isFinite(layer.volume) || layer.volume < 0 || layer.volume > 1 || !validCutAudioTrim(layer)) return project;
        const layers = project.audioLayers ?? [];
        const previous = layers.find((item) => item.id === layer.id);
        const moved = previous?.autoPlaced && (previous.startMs !== layer.startMs || previous.track !== layer.track);
        const updated = moved ? { ...layer, autoPlaced: false } : layer;
        return { ...project, audioLayers: previous ? layers.map((item) => (item.id === layer.id ? updated : item)) : [...layers.filter((item) => !item.autoPlaced || item.asset.id !== layer.asset.id), layer] };
    }
    if (edit.type === "removeAudioLayer") {
        // 删除前固定隐式轨号，避免剩余片段因数组下标变化而并入手动指定的轨道。
        return { ...project, audioLayers: project.audioLayers?.flatMap((layer, index) => (layer.id === edit.id ? [] : [{ ...layer, track: cutLayerTrack(layer, index) }])) };
    }
    if (edit.type === "overlay") {
        const overlay = edit.overlay;
        if (
            overlay &&
            (!Number.isFinite(overlay.startMs) ||
                overlay.startMs < 0 ||
                !Number.isFinite(overlay.durationMs) ||
                overlay.durationMs <= 0 ||
                !Number.isFinite(overlay.inMs ?? 0) ||
                (overlay.inMs ?? 0) < 0 ||
                (overlay.inMs ?? 0) + overlay.durationMs > overlay.asset.durationMs ||
                ![0.25, 0.35, 0.5].includes(overlay.scale))
        )
            return project;
        return { ...project, overlay };
    }
    if (edit.type === "overlays") {
        const overlays = edit.overlays;
        if (
            !overlays.every(
                (overlay) =>
                    Number.isFinite(overlay.startMs) &&
                    overlay.startMs >= 0 &&
                    Number.isFinite(overlay.durationMs) &&
                    overlay.durationMs > 0 &&
                    Number.isFinite(overlay.inMs ?? 0) &&
                    (overlay.inMs ?? 0) >= 0 &&
                    (overlay.inMs ?? 0) + overlay.durationMs <= overlay.asset.durationMs &&
                    [0.25, 0.35, 0.5].includes(overlay.scale),
            )
        )
            return project;
        return { ...project, overlays, overlay: null };
    }
    if (edit.type === "append") {
        if (!cutUsesFreePositions(project.clips)) return { ...project, clips: [...project.clips, edit.clip] };
        const end = cutLayout(project.clips).reduce((max, row) => Math.max(max, row.end), 0);
        return { ...project, clips: [...project.clips, { ...edit.clip, gapBeforeMs: undefined, startMs: end }] };
    }
    const clips = [...project.clips];
    const index = clips.findIndex((item) => item.id === edit.id);
    if (index < 0) return project;
    const clip = clips[index];
    switch (edit.type) {
        case "remove":
            clips.splice(index, 1);
            break;
        case "move":
            if (edit.to < 0 || edit.to >= clips.length || edit.to === index) return project;
            if (cutUsesFreePositions(clips)) {
                const anchor = clips[edit.to].startMs ?? 0;
                clips.splice(index, 1);
                clips.splice(edit.to, 0, clip);
                const movedIndex = clips.indexOf(clip);
                clips[movedIndex] = { ...clip, startMs: anchor, gapBeforeMs: undefined };
                return { ...project, clips: resolveFreeClips(clips) };
            }
            clips.splice(index, 1);
            clips.splice(edit.to, 0, clip);
            break;
        case "split":
        case "splitEqual": {
            const newIds = edit.type === "split" ? [edit.newId] : edit.newIds;
            const count = newIds.length + 1;
            if (count < 2 || count > maxEqualCutParts(clip) || (edit.type === "split" && !canSplitClip(clip, edit.offsetMs))) return project;
            const ids = new Set([...clips.map((item) => item.id), ...newIds]);
            if (ids.size !== clips.length + newIds.length || newIds.includes("")) return project;
            const points = edit.type === "split" ? [sourceAt(clip, edit.offsetMs)] : newIds.map((_, part) => clip.inMs + Math.round(((part + 1) * (clip.outMs - clip.inMs)) / count));
            const edges = [clip.inMs, ...points, clip.outMs];
            const { inStart, outEnd, fadeIn, fadeOut } = cutFadeWindow(clip);
            const parts = [clip.id, ...newIds].map((id, part) => {
                const inMs = edges[part];
                const outMs = edges[part + 1];
                const keepIn = fadeIn > 0 && clipOffsetAt(clip, inMs) < inStart + fadeIn;
                const keepOut = fadeOut > 0 && clipOffsetAt(clip, outMs) > outEnd - fadeOut;
                return {
                    ...clip,
                    id,
                    inMs,
                    outMs,
                    gapBeforeMs: part === 0 ? clip.gapBeforeMs : undefined,
                    softenJoin: part === 0 && clip.softenJoin,
                    fadeInMs: keepIn ? fadeIn : 0,
                    fadeInAnchorMs: keepIn ? (clip.fadeInAnchorMs ?? clip.inMs) : undefined,
                    fadeOutMs: keepOut ? fadeOut : 0,
                    fadeOutAnchorMs: keepOut ? (clip.fadeOutAnchorMs ?? clip.outMs) : undefined,
                };
            });
            if (cutUsesFreePositions(clips)) {
                let cursor = Math.max(0, clip.startMs ?? 0);
                const positioned = parts.map((part) => {
                    const startMs = cursor;
                    cursor += clipDuration(part);
                    return { ...part, startMs, gapBeforeMs: undefined };
                });
                return { ...project, clips: resolveFreeClips([...clips.slice(0, index), ...positioned, ...clips.slice(index + 1)]) };
            }
            return { ...project, clips: [...clips.slice(0, index), ...parts, ...clips.slice(index + 1)] };
        }
        case "speed":
            if (!CUT_SPEEDS.includes(edit.speed) || (clip.speed ?? 1) === edit.speed) return project;
            clips[index] = { ...clip, speed: edit.speed };
            break;
        case "sourceAudio":
            clips[index] = { ...clip, [edit.field]: edit.enabled };
            break;
        case "framing": {
            if (!validFraming(edit.framing)) return project;
            clips[index] = { ...clip, framing: edit.framing };
            break;
        }
        case "framingKey": {
            if (!Number.isInteger(edit.sourceMs) || edit.sourceMs < clip.inMs || edit.sourceMs > clip.outMs || (edit.framing && !validFraming(edit.framing))) return project;
            const match = cutFramingKeyNear(clip, edit.sourceMs);
            if (!edit.framing && !match) return project;
            const keys = (clip.framingKeys ?? []).filter((key) => key !== match);
            if (edit.framing) {
                keys.push({ sourceMs: match?.sourceMs ?? edit.sourceMs, framing: edit.framing });
                keys.sort((left, right) => left.sourceMs - right.sourceMs);
            }
            clips[index] = { ...clip, framingKeys: keys, framing: keys.length ? clip.framing : match?.framing };
            break;
        }
        case "duplicate":
            if (cutUsesFreePositions(clips)) {
                const copy = { ...clip, id: edit.newId, gapBeforeMs: undefined, startMs: Math.max(0, clip.startMs ?? 0) + clipDuration(clip) };
                return { ...project, clips: resolveFreeClips([...clips.slice(0, index + 1), copy, ...clips.slice(index + 1)]) };
            }
            clips.splice(index + 1, 0, { ...clip, id: edit.newId, gapBeforeMs: undefined });
            break;
        case "fade": {
            const entering = edit.edge === "fadeInMs";
            const existing = cutFades(clip);
            if (!Number.isFinite(edit.ms) || edit.ms < 0 || edit.ms > Math.max(clipDuration(clip) / 2, entering ? existing.fadeIn : existing.fadeOut)) return project;
            clips[index] = { ...clip, [edit.edge]: edit.ms, [entering ? "fadeInAnchorMs" : "fadeOutAnchorMs"]: edit.ms > clipDuration(clip) / 2 ? (entering ? clip.inMs : clip.outMs) : undefined };
            break;
        }
        case "trim":
            if (!Number.isFinite(edit.inMs) || !Number.isFinite(edit.outMs) || edit.inMs < 0 || edit.outMs > clip.asset.durationMs || edit.outMs - edit.inMs < MIN_CUT_MS || (edit.inMs === clip.inMs && edit.outMs === clip.outMs)) return project;
            clips[index] = { ...clip, inMs: edit.inMs, outMs: edit.outMs };
            break;
        case "volume":
            if (!Number.isFinite(edit.value) || edit.value < 0 || edit.value > 1 || edit.value === clip.volume) return project;
            clips[index] = { ...clip, volume: edit.value };
            break;
        case "caption":
            if (edit.text === clip.caption) return project;
            clips[index] = { ...clip, caption: edit.text };
            break;
        case "gap":
            if (!Number.isFinite(edit.gapBeforeMs) || edit.gapBeforeMs < 0) return project;
            if ((clip.gapBeforeMs ?? 0) === edit.gapBeforeMs) return project;
            clips[index] = { ...clip, gapBeforeMs: edit.gapBeforeMs || undefined };
            break;
        case "position": {
            if (!Number.isFinite(edit.startMs) || edit.startMs < 0) return project;
            const startMs = Math.round(edit.startMs);
            if (edit.track !== undefined && !Number.isInteger(edit.track)) return project;
            const track = edit.track === undefined ? cutClipTrack(clip) : edit.track;
            const trackField = track === 0 ? undefined : track;
            if (!cutUsesFreePositions(clips)) {
                if (cutLayout(clips)[index].start === startMs && cutClipTrack(clip) === track) return project;
                const positioned = materializeFreeClips(clips);
                positioned[index] = { ...positioned[index], startMs, gapBeforeMs: undefined, track: trackField };
                return { ...project, clips: resolveFreeClips(positioned) };
            }
            if (clip.startMs === startMs && cutClipTrack(clip) === track) return project;
            clips[index] = { ...clip, startMs, gapBeforeMs: undefined, track: trackField };
            return { ...project, clips: resolveFreeClips(clips) };
        }
    }
    if (cutUsesFreePositions(clips)) return { ...project, clips: resolveFreeClips(clips) };
    return { ...project, clips };
}

export function cutFrameSize(ratio: string, resolution: CutResolution = "1080p") {
    const [wide, tall] = ratio.split(":").map(Number);
    if (!(wide > 0 && tall > 0)) throw new Error("无法识别本集画幅");
    const baseWidth = 2 * Math.round((540 * wide) / Math.min(wide, tall));
    const baseHeight = 2 * Math.round((540 * tall) / Math.min(wide, tall));
    const height = CUT_RESOLUTION_HEIGHTS[resolution] ?? 1080;
    if (height === baseHeight) return { width: baseWidth, height: baseHeight };
    return { width: 2 * Math.max(2, Math.round((baseWidth * height) / baseHeight / 2)), height };
}
