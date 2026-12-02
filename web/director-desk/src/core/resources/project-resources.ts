import type { ModelPackage } from "./model-package.ts";
import { assertResourcePackage } from "./package-validation.ts";
import type { Entity, Project, Vec3 } from "../model.ts";
import { assertRigDefinition, rigStatus, type HumanoidRig, type ModelRestPose } from "./rig-definition.ts";
import { assertModelNodeEdits, type ModelNodeEdits } from "./model-node-edits.ts";
import { assertSkeletalAnimation, type SkeletalAnimation } from "./skeletal-animation.ts";
export interface ModelResource {
    id: string;
    name: string;
    package?: ModelPackage;
    /** 宿主资源不可变；工程只保存身份，由宿主按当前账号解析文件。 */
    canvasResourceId?: string;
    copyright: string;
    license: string;
    source: string;
}
export interface ExternalModel {
    skeletalAnimation?: SkeletalAnimation;
    normalization?: "previs";
    origin?: "source";
    nodeEdits?: ModelNodeEdits;
    resourceId: string;
    appearance: "original" | "white" | "color";
    unitScale: number;
    orientation: Vec3;
    rig?: HumanoidRig;
    defaultPose?: ModelRestPose;
}
export const isExternalModel = (entity: Entity) => entity.asset === "external-model";

export async function modelResourceId(data: ModelPackage, signal?: AbortSignal): Promise<string> {
    const { modelResourceIdAsync } = await import("./model-import-worker.ts");
    return modelResourceIdAsync(data, signal);
}
export function assertResourceHeader(resource: ModelResource) {
    if (!resource || typeof resource.id !== "string" || !/^(?:model-[0-9a-f]{64}|canvas-model:[\p{L}\p{N}_:.-]{1,160})$/u.test(resource.id)) throw Error("模型资源标识无效");
    if ([resource.name, resource.copyright, resource.license, resource.source].some((value) => typeof value !== "string" || value.length > 10000)) throw Error("模型资源名称或来源信息无效");
    if (resource.canvasResourceId !== undefined) {
        if (typeof resource.canvasResourceId !== "string" || !/^[\p{L}\p{N}_:.-]{1,160}$/u.test(resource.canvasResourceId) || resource.id !== `canvas-model:${resource.canvasResourceId}` || resource.package !== undefined)
            throw Error("宿主模型资源必须使用唯一正式引用，不能同时保存临时文件包");
    } else if (!resource.package || !/^model-[0-9a-f]{64}$/.test(resource.id)) throw Error("模型资源缺少文件包或正式宿主引用");
}
export function assertModelResources(project: Project) {
    if (project.resources === undefined) return;
    if (project.version !== 2 || !Array.isArray(project.resources)) throw Error("外部模型资源需要第 2 版工程格式");
    const ids = new Set<string>();
    for (const resource of project.resources) {
        assertResourceHeader(resource);
        if (ids.has(resource.id)) throw Error("模型资源标识重复");
        if (resource.package) assertResourcePackage(resource.id, resource.package);
        ids.add(resource.id);
    }
}
export function assertExternalModel(entity: Entity, project: Project) {
    if (!isExternalModel(entity)) {
        if (entity.external !== undefined) throw Error("内置白模不能包含外部资源引用");
        return;
    }
    const data = entity.external;
    if (project.version !== 2 || !["actor", "prop"].includes(entity.kind) || !data || !project.resources?.some((r) => r.id === data.resourceId)) throw Error("外部模型资源不存在或实体类型错误");
    if (
        !["original", "white", "color"].includes(data.appearance) ||
        !Number.isFinite(data.unitScale) ||
        data.unitScale <= 0 ||
        data.unitScale > 10000 ||
        !Array.isArray(data.orientation) ||
        data.orientation.length !== 3 ||
        !data.orientation.every(Number.isFinite)
    )
        throw Error("外部模型尺寸校正或显示参数无效");
    if ((data.normalization !== undefined && data.normalization !== "previs") || (data.origin !== undefined && data.origin !== "source") || (data.origin && data.normalization)) throw Error("模型归一化与原点设置无效");
    assertRigDefinition(data.rig, data.defaultPose);
    assertModelNodeEdits(data.nodeEdits);
    assertSkeletalAnimation(data.skeletalAnimation);
    if (data.rig && entity.kind !== "actor") throw Error("人形骨骼映射需用于人物实例");
    if (entity.clips.some((c) => !["idle", "native", "retarget"].includes(c.action)) && (entity.kind !== "actor" || !rigStatus(data.rig).complete)) throw Error("基础动作预设需要完整人形骨架");
    if (Object.keys(entity.pose).length || entity.poseKeys.some((key) => Object.keys(key.pose).length) || entity.footContact || entity.assetParameters !== undefined || entity.parameters !== undefined)
        throw Error("导入模型不支持旧白模关节键或专用形状参数，请使用骨架默认姿态和动作片段");
}
