import { uploadMediaFile } from "@/services/file-storage";

const mediaTypes: Record<string, string> = {
    mp4: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
    mkv: "video/x-matroska",
    avi: "video/x-msvideo",
    m4v: "video/mp4",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    m4a: "audio/mp4",
    flac: "audio/flac",
    ogg: "audio/ogg",
    aac: "audio/aac",
    opus: "audio/ogg",
};

export function assetUploadKind(file: File) {
    if (/\.(glb|gltf)$/i.test(file.name)) return "model";
    const type = uploadType(file);
    if (type.startsWith("image/") && type !== "image/svg+xml") return "image";
    if (type.startsWith("video/")) return "video";
    if (type.startsWith("audio/")) return "audio";
    return "file";
}

function uploadType(file: File) {
    if (file.type && file.type !== "application/octet-stream") return file.type;
    const ext = file.name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
    return ext && Object.hasOwn(mediaTypes, ext) ? mediaTypes[ext] : file.type;
}

export async function uploadAssetMedia(file: File, onProgress?: (loaded: number, total: number) => void) {
    const kind = assetUploadKind(file);
    const type = uploadType(file);
    const input = type === file.type ? file : new File([file], file.name, { type, lastModified: file.lastModified });
    // 模型和附件共用 file 存储键，直传失败时同步服务才能识别并重传。
    const uploaded = await uploadMediaFile(input, kind === "model" ? "file" : kind, onProgress);
    const { url, storageKey, bytes, durationMs, width, height, hasAudio } = uploaded;
    const mimeType = uploaded.mimeType.split(";")[0].trim();
    const data = { url, storageKey, bytes, mimeType };
    if (kind === "video") return { kind, coverUrl: uploaded.preview?.url || "", data: { ...data, width: width ?? 0, height: height ?? 0, durationMs, hasAudio } } as const;
    if (kind === "audio") return { kind, coverUrl: "", data: { ...data, durationMs } } as const;
    return { kind: kind === "model" ? "model" : "file", coverUrl: "", data: { ...data, fileName: file.name } } as const;
}
