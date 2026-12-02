import { expect, test } from "bun:test";
import { directorLibraryModel } from "../src/services/director-model-library";
import type { ModelAsset } from "../src/stores/use-asset-store";

const asset = {
    id: "asset-a",
    kind: "model",
    title: "现有楼房",
    status: "confirmed",
    data: { storageKey: "resource:model-a", url: "https://example.invalid/temporary?signature=private", bytes: 12, mimeType: "model/gltf-binary", fileName: "楼房.glb" },
} as ModelAsset;

test("素材库模型转换为文件身份，不保存素材 ID 或临时地址", () => {
    expect(directorLibraryModel(asset)).toEqual({ id: "canvas-model:model-a", canvasResourceId: "model-a", name: "现有楼房", copyright: "", source: "canvas-resource", license: "用户素材" });
});

test("归档、非模型及尚未上传素材拒绝放置", () => {
    expect(() => directorLibraryModel({ ...asset, status: "archived" })).toThrow("未归档");
    expect(() => directorLibraryModel({ ...asset, kind: "image" } as never)).toThrow("3D 模型");
    for (const storageKey of [undefined, "local:model", "https://example.invalid/model", "resource:../private"]) {
        expect(() => directorLibraryModel({ ...asset, data: { ...asset.data, storageKey } })).toThrow("正式资源");
    }
});
