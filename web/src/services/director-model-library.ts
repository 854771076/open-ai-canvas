import type { Asset } from "@/stores/use-asset-store";
import type { DirectorImportedModel } from "./director-model-import";
import type { PanoramaConfig } from "../../director-desk/src/core/lighting/model";

export function directorLibraryPanorama(asset: Asset): PanoramaConfig {
    if (asset.kind !== "image" || asset.status === "archived") throw Error("请选择未归档的图片素材");
    const canvasResourceId = asset.data.storageKey?.match(/^resource:([\p{L}\p{N}_:.-]{1,160})$/u)?.[1];
    if (!canvasResourceId) throw Error("请先将图片同步为正式素材");
    if (!asset.title || asset.title.length > 200) throw Error("全景图片名称无效");
    return { canvasResourceId, name: asset.title, rotationY: 0, intensity: 1, useAsLighting: false, lightingIntensity: 0.2 };
}

/** 素材身份不等于文件身份；只向导演文档传递服务端可持久化的正式文件引用。 */
export function directorLibraryModel(asset: Asset): DirectorImportedModel {
    if (asset.kind !== "model" || asset.status === "archived") throw Error("请选择未归档的 3D 模型素材");
    const resourceId = asset.data.storageKey?.match(/^resource:([\p{L}\p{N}_:.-]{1,160})$/u)?.[1];
    if (!resourceId) throw Error("此模型尚未上传为正式资源，请先在素材库完成同步");
    if (!asset.title || asset.title.length > 10000) throw Error("模型名称无效");
    return { id: `canvas-model:${resourceId}`, canvasResourceId: resourceId, name: asset.title, copyright: "", license: "用户素材", source: "canvas-resource" };
}
