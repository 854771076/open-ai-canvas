import { unpackModelFiles, type ModelPackage } from "./model-package.ts";

const HEADER = new TextEncoder().encode("PIXELSHORT_DIRECTOR_MODEL_V1\n");
export const MODEL_ARCHIVE_MAX_BYTES = 256 * 1024 * 1024;

function assertArchivePackage(resource: ModelPackage) {
    if (!resource || Object.keys(resource).some((key) => !["version", "format", "entry", "files"].includes(key)) || !Array.isArray(resource.files) || resource.files.some((file) => !file || Object.keys(file).some((key) => !["path", "data"].includes(key))))
        throw Error("模型文件包包含未知字段");
    unpackModelFiles(resource);
}

export function isModelArchive(bytes: Uint8Array): boolean {
    return bytes.length >= HEADER.length && HEADER.every((value, index) => bytes[index] === value);
}

/** 正式素材中保留原文件与关联文件，避免转换为静态 GLB 时丢失骨骼、动画或 OBJ 材质。 */
export function encodeModelArchive(resource: ModelPackage): Uint8Array {
    assertArchivePackage(resource);
    const data = new TextEncoder().encode(JSON.stringify(resource));
    if (data.length + HEADER.length > MODEL_ARCHIVE_MAX_BYTES) throw Error("模型文件包超过 256 MiB 上传上限");
    const bytes = new Uint8Array(HEADER.length + data.length);
    bytes.set(HEADER);
    bytes.set(data, HEADER.length);
    return bytes;
}

export function decodeModelArchive(bytes: Uint8Array): ModelPackage {
    if (bytes.length > MODEL_ARCHIVE_MAX_BYTES || !isModelArchive(bytes)) throw Error("导演模型文件包格式或大小无效");
    const resource = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(HEADER.length))) as ModelPackage;
    assertArchivePackage(resource);
    return resource;
}
