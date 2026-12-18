import { describe, expect, test } from "bun:test";
import { packModelFiles } from "../director-desk/src/core/resources/model-package.ts";
import { encodeModelArchive, decodeModelArchive, isModelArchive } from "../director-desk/src/core/resources/model-archive.ts";
import { readModelArchive } from "../director-desk/src/core/resources/model-import-worker.ts";

describe("导演模型正式文件包", () => {
    const bytes = (value: string) => new TextEncoder().encode(value);
    test("OBJ 的 MTL 与贴图一起保留，重新读取不丢来源文件", async () => {
        const source = packModelFiles("model.obj", [
            { path: "model.obj", bytes: bytes("mtllib material.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl surface\nf 1 2 3\n") },
            { path: "material.mtl", bytes: bytes("newmtl surface\nKd 0.2 0.5 0.8\nmap_Kd paint.png\n") },
            { path: "paint.png", bytes: new Uint8Array([137, 80, 78, 71]) },
        ]);
        const archive = encodeModelArchive(source);
        expect(isModelArchive(archive)).toBe(true);
        expect(await readModelArchive(archive)).toEqual(source);
    });
    test("自包含 glTF 的动画与材质原始 JSON 原样保存", () => {
        const source = packModelFiles("model.gltf", [
            { path: "model.gltf", bytes: bytes(JSON.stringify({ asset: { version: "2.0" }, materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.2, 0.5, 0.8, 1] } }], animations: [{ name: "动画来源", channels: [], samplers: [] }] })) },
        ]);
        expect(decodeModelArchive(encodeModelArchive(source))).toEqual(source);
    });
    test("未知字段、损坏头部、关联文件缺失与外部地址不能存为正式文件包", () => {
        const source = packModelFiles("model.obj", [{ path: "model.obj", bytes: bytes("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n") }]);
        expect(() => encodeModelArchive({ ...source, url: "https://example.invalid/model" } as typeof source)).toThrow("未知字段");
        const archive = encodeModelArchive(source);
        archive[0] = 0;
        expect(() => decodeModelArchive(archive)).toThrow("格式");
        expect(isModelArchive(bytes('{"asset":{"version":"2.0"}}'))).toBe(false);
        expect(() => encodeModelArchive({ ...source, files: [{ path: "model.obj", data: btoa("mtllib missing.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n") }] })).toThrow();
        expect(() =>
            encodeModelArchive({ version: 1, format: "gltf", entry: "model.gltf", files: [{ path: "model.gltf", data: btoa(JSON.stringify({ asset: { version: "2.0" }, buffers: [{ byteLength: 4, uri: "https://example.invalid/buffer.bin" }] })) }] }),
        ).toThrow();
    });
});
