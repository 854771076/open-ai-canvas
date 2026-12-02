import type { PrevisSculptRecipe } from "@/types/previs-sculpt";
import { normalizePrevisSculptRecipe } from "@/lib/canvas/previs/previs-sculpt";
import { validatePrevisMesh, type PrevisEditableMesh } from "@/lib/canvas/previs/previs-mesh";
import { createPrevisMeshSeed, previsObjectToEditableMesh } from "@/lib/canvas/previs/previs-mesh-conversion";
import { disposePrevisObject3D } from "@/lib/canvas/previs/previs-resources";
import { clone, entity, type Entity, type Project, type Vec3 } from "../model.ts";
import { makeWorldAsset } from "./assets.ts";

export type WorldModelingRequest = { kind: "sculpt" | "mesh"; entityId?: string; copy?: boolean };
export type WorldModelingDraft = { kind: "sculpt"; recipe: PrevisSculptRecipe; name: string } | { kind: "mesh"; mesh: PrevisEditableMesh; name: string };

function target(project: Project, request: WorldModelingRequest) {
    if (!request.entityId) {
        if (request.copy) throw Error("复制网格需要指定源对象");
        return undefined;
    }
    const source = project.entities.find((item) => item.id === request.entityId);
    if (!source) throw Error("精修对象已不存在，请重新选择");
    if (source.locked) throw Error("请先解锁对象后再精修");
    if (request.copy) {
        const convertible = source.worldAsset ? source.worldAsset.type !== "layout" : source.kind === "prop" && Boolean(source.external);
        if (request.kind !== "mesh" || !convertible) throw Error("此对象不能直接复制为网格，请选择静态世界资产或导入道具");
    } else if (source.worldAsset?.type !== request.kind) throw Error("对象类型已变化，请重新打开精修");
    return source;
}

export function worldModelingDraft(project: Project, request: WorldModelingRequest, importedMesh?: (source: Entity) => PrevisEditableMesh): WorldModelingDraft {
    const source = target(project, request);
    if (request.kind === "sculpt") {
        if (source?.worldAsset?.type === "sculpt") return { kind: "sculpt", recipe: clone(source.worldAsset.recipe), name: source.name };
        return { kind: "sculpt", name: "自由造型", recipe: { version: 1, parts: [{ id: "body", shape: "box", size: [1, 1, 1], position: [0, 0.5, 0], color: "#8795a5" }] } };
    }
    if (!request.copy && source?.worldAsset?.type === "mesh") return { kind: "mesh", mesh: clone(source.worldAsset.mesh), name: source.name };
    if (source) {
        if (source.external) {
            if (!importedMesh) throw Error("模型尚未加载，请等待后重试");
            return { kind: "mesh", mesh: validatePrevisMesh(importedMesh(source)), name: `${source.name} · 网格` };
        }
        const root = makeWorldAsset(source);
        try {
            return { kind: "mesh", mesh: previsObjectToEditableMesh(root), name: `${source.name} · 网格` };
        } finally {
            disposePrevisObject3D(root);
        }
    }
    return { kind: "mesh", mesh: createPrevisMeshSeed(), name: "可编辑网格" };
}

/** 仅在外层原生事务中调用；配方或拓扑是主数据，不用 GLB 覆盖再次编辑能力。 */
export function applyWorldModeling(project: Project, request: WorldModelingRequest, draft: WorldModelingDraft, position: Vec3): string {
    const source = target(project, request);
    if (draft.kind !== request.kind) throw Error("精修结果与当前操作类型不一致");
    const name = draft.name.trim();
    if (!name || name.length > 200) throw Error("名称需为 1–200 个字符");
    let asset;
    if (draft.kind === "sculpt") {
        const normalized = normalizePrevisSculptRecipe(draft.recipe);
        if (!normalized.ok) throw Error(`${normalized.path}: ${normalized.error}`);
        asset = { type: "sculpt" as const, recipe: normalized.recipe };
    } else asset = { type: "mesh" as const, mesh: validatePrevisMesh(draft.mesh) };
    const replacing = source && !request.copy;
    const result = replacing ? source : entity("prop", `world:${draft.kind}`, name, clone(source?.position ?? position));
    result.name = name;
    result.worldAsset = clone(asset);
    if (result.previs?.type === "object") delete result.previs.extra.modelBounds;
    if (!replacing) {
        if (source) {
            result.rotation = clone(source.rotation);
            result.scale = clone(source.scale);
        }
        project.entities.push(result);
    }
    return result.id;
}
