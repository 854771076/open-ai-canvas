import { getMediaBlob, uploadMediaFile } from "@/services/file-storage";
import { getResourceAccess, resourceIdFromStorageKey, resolveResourceAccessURL } from "@/services/api/resources";
import { probeMediaDurationMs } from "@/lib/media-metadata";
import { captureVideoFrames } from "@/lib/canvas/canvas-video-frame";
import { computeWaveformPeaks } from "@/lib/canvas/canvas-audio-waveform";
import { readCanvasCutBlob, removeCanvasCutBlob, writeCanvasCutBlob } from "@/lib/canvas/canvas-cut-storage";
import { captureUserSession, getActiveUserScope } from "@/lib/user-scope";
import type { CutAsset } from "@/lib/cut/cut-document";
import { cutLayoutWithTransitions } from "@/lib/cut/cut-transition";

type Locator = Pick<CutAsset, "origin" | "id" | "name" | "resourceId" | "storageKey">;
function resourceKey(asset: Locator) {
    if (asset.origin === "episode") return `resource:${asset.id}`;
    return asset.storageKey || (asset.resourceId ? `resource:${asset.resourceId}` : asset.id);
}

export async function importCutFile(file: File, key: string): Promise<CutAsset> {
    if (!file.type.startsWith("video/") && !file.type.startsWith("audio/") && !file.type.startsWith("image/")) throw new Error("请选择音视频或图片文件");
    const durationMs = file.type.startsWith("image/") ? 0 : (await probeMediaDurationMs(file)) || 0;
    if (!durationMs && !file.type.startsWith("image/")) throw new Error(`无法读取「${file.name}」的时长`);
    const session = captureUserSession();
    const kind = file.type.startsWith("video/") ? ("video" as const) : file.type.startsWith("audio/") ? ("audio" as const) : ("image" as const);
    const uploaded = await uploadMediaFile(file, kind, undefined, { expectedUserId: session.userId });
    if (uploaded.pendingRemoteUpload) await writeCanvasCutBlob(key, uploaded.storageKey, file);
    return { id: `file:${uploaded.storageKey}`, origin: "file", name: file.name, kind, durationMs, resourceId: resourceIdFromStorageKey(uploaded.storageKey), storageKey: uploaded.storageKey, userScope: session.scope };
}

export async function removeCutFile(asset: CutAsset) {
    if (asset.origin !== "file" || !asset.storageKey || asset.userScope !== getActiveUserScope()) return;
    await removeCanvasCutBlob(asset.storageKey, asset.id);
}

export async function cutAssetBlob(asset: Locator, key: string) {
    let blob: Blob | null;
    try {
        blob = await getMediaBlob(resourceKey(asset));
        if (!blob && asset.origin === "file") blob = await readCanvasCutBlob(key, resourceKey(asset));
    } catch (error) {
        throw new Error(`无法读取素材「${asset.name}」`, { cause: error });
    }
    if (!blob) throw new Error(`缺少素材「${asset.name}」，请重新添加素材`);
    return blob;
}

const thumbnailJobs = new Map<string, Promise<{ timeMs: number; blob: Blob }[]>>();
const waveformJobs = new Map<string, Promise<number[]>>();
export function cutWaveform(asset: CutAsset, key: string) {
    const cacheKey = `${key}:${resourceKey(asset)}:waveform`;
    const pending = waveformJobs.get(cacheKey);
    if (pending) return pending;
    const job = (async () => {
        const blob = await cutAssetBlob(asset, key);
        const decoder = new OfflineAudioContext(1, 1, 12000);
        const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
        return computeWaveformPeaks(audio, 256);
    })().finally(() => waveformJobs.delete(cacheKey));
    waveformJobs.set(cacheKey, job);
    return job;
}

export function cutLocalThumbnails(asset: CutAsset, key: string) {
    const cacheKey = `${key}:${resourceKey(asset)}:thumbnails`;
    const pending = thumbnailJobs.get(cacheKey);
    if (pending) return pending;
    const job = (async () => {
        const end = cutLayoutWithTransitions([{ id: "thumb", asset, inMs: 0, outMs: asset.durationMs, volume: 1, caption: "" }]).at(0)?.end || asset.durationMs;
        const source = await cutAssetBlob(asset, key);
        if (asset.kind === "image") return [{ timeMs: 0, blob: source }];
        const { frames } = await captureVideoFrames(
            source,
            [0, 0.25, 0.5, 0.75].map((part) => part * end),
            144,
        );
        return frames.map(({ timeMs, blob }) => ({ timeMs, blob }));
    })().finally(() => thumbnailJobs.delete(cacheKey));
    thumbnailJobs.set(cacheKey, job);
    return job;
}

export async function cutAssetUrl(asset: Locator, _key: string) {
    if (asset.origin === "file") {
        const blob = await cutAssetBlob(asset, _key);
        const url = URL.createObjectURL(blob);
        return { url, release: () => URL.revokeObjectURL(url) };
    }
    const access = await getResourceAccess(resourceKey(asset), "display", "original");
    return { url: resolveResourceAccessURL(access.url), release: () => {} };
}

export function downloadCutFile(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}
