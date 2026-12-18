import type { PrevisLayout, PrevisMeshData, PrevisPrimitiveKind, PrevisPropParams, PrevisWorld } from "@/types/previs";
import type { PrevisSculptRecipe } from "@/types/previs-sculpt";
import { PREVIS_GROUND_OPTIONS, PREVIS_WEATHER_OPTIONS } from "@/lib/canvas/previs/previs-world";
import { PREVIS_PROP_CATALOG, resolvePrevisCatalogProp, resolvePrevisLayoutTemplate } from "@/lib/canvas/previs/previs-prop-catalog";
import type { AssetDefinition } from "../assets/catalog/types.ts";
import type { Entity } from "../model.ts";
import { normalizePrevisSculptRecipe } from "@/lib/canvas/previs/previs-sculpt";
import { validatePrevisMesh } from "@/lib/canvas/previs/previs-mesh";

/** 世界资产只保存可编辑配方，位置、颜色、路径等继续由 V3 实体统一管理。 */
export type WorldAsset =
    | { type: "primitive"; primitive: Exclude<PrevisPrimitiveKind, "character"> }
    | { type: "prop"; propId: string; variant: number; params: PrevisPropParams }
    | { type: "layout"; layout: PrevisLayout }
    | { type: "sculpt"; recipe: PrevisSculptRecipe }
    | { type: "mesh"; mesh: PrevisMeshData };

const category = {
    building: "建筑",
    ancient: "古风建筑",
    modern: "现代建筑",
    plant: "花木",
    base: "组件",
    nature: "自然",
    street: "街道设施",
    vehicle: "交通工具",
    furniture: "家具",
    shape: "基础形状",
    hand_prop: "生活道具",
    architecture: "建筑构件",
    circulation: "楼梯与通道",
    industrial: "工业施工",
    themed: "古装舞台",
};

export const WORLD_ASSETS: AssetDefinition[] = [
    { id: "world:primitive", name: "基础几何", kind: "prop", group: "组件", icon: "◇", libraryHidden: true, defaults: { worldAsset: { type: "primitive", primitive: "box" } } },
    ...PREVIS_PROP_CATALOG.map((prop): AssetDefinition => ({
        id: `world:${prop.id}`,
        name: prop.name,
        kind: "prop",
        group: category[prop.category],
        icon: prop.category === "plant" ? "♧" : "▥",
        family: "world-engine",
        // 已迁入 V3 的 Shotloom 资产继续可读取，默认资产库展示 V3 的正式条目。
        libraryHidden: prop.id.startsWith("shotloom-"),
        defaults: { worldAsset: { type: "prop", propId: prop.id, variant: 0, params: Object.fromEntries((prop.params ?? []).map((param) => [param.key, param.default])) } },
    })),
    { id: "world:layout", name: "程序化布景", kind: "prop", group: "布景", icon: "▥", libraryHidden: true, defaults: { worldAsset: { type: "layout", layout: { template: "ancient_street", size: 200, seed: 1, density: 0.5, crowd: true } } } },
    { id: "world:sculpt", name: "自由造型", kind: "prop", group: "造型", icon: "◇", libraryHidden: true, defaults: { worldAsset: { type: "sculpt", recipe: { version: 1, parts: [{ id: "body", shape: "box", size: [1, 1, 1] }] } } } },
    {
        id: "world:mesh",
        name: "可编辑网格",
        kind: "prop",
        group: "造型",
        icon: "◇",
        libraryHidden: true,
        defaults: {
            worldAsset: {
                type: "mesh",
                mesh: {
                    version: 1,
                    vertices: [
                        [0, 0, 0],
                        [1, 0, 0],
                        [0, 1, 0],
                    ],
                    triangles: [[0, 1, 2]],
                    colors: ["#b4b8bf"],
                },
            },
        },
    },
];

export function assertWorld(world: PrevisWorld | undefined) {
    if (world === undefined) return;
    if (
        !world ||
        !Number.isFinite(world.timeOfDay) ||
        world.timeOfDay < 0 ||
        world.timeOfDay > 24 ||
        !PREVIS_WEATHER_OPTIONS.some((item) => item.value === world.weather) ||
        !PREVIS_GROUND_OPTIONS.some((item) => item.value === world.ground) ||
        ![1000, 2000, 4000].includes(world.groundSize) ||
        typeof world.horizon !== "boolean"
    )
        throw Error("世界环境参数无效");
}

export function assertWorldAsset(entity: Entity) {
    const asset = entity.worldAsset;
    if (!asset) {
        if (entity.asset.startsWith("world:") && entity.asset !== "world:actor") throw Error("世界资产缺少可编辑配方");
        return;
    }
    if (entity.kind !== "prop") throw Error("世界造型必须是道具实体");
    if (asset.type === "primitive") {
        if (entity.asset !== "world:primitive" || !["box", "sphere", "cylinder", "plane"].includes(asset.primitive)) throw Error("基础几何类型无效");
    } else if (asset.type === "prop") {
        const prop = resolvePrevisCatalogProp(asset.propId);
        if (!prop || entity.asset !== `world:${prop.id}`) throw Error(`模型「${entity.name}」的目录标识无效：${asset.propId}`);
        if (!Number.isInteger(asset.variant) || asset.variant < 0 || asset.variant > 100000) throw Error(`模型「${entity.name}」的变体无效：${asset.variant}`);
        if (!asset.params || typeof asset.params !== "object" || Array.isArray(asset.params)) throw Error(`模型「${entity.name}」的参数配方必须是对象`);
        for (const [key, value] of Object.entries(asset.params)) {
            const parameter = prop.params?.find((param) => param.key === key);
            if (!parameter || (parameter.type === "number" ? typeof value !== "number" || !Number.isFinite(value) || value < parameter.min || value > parameter.max : !parameter.options.some((option) => option.value === value)))
                throw Error(`模型参数无效：${key}`);
        }
    } else if (asset.type === "layout") {
        const layout = asset.layout;
        const template = layout && resolvePrevisLayoutTemplate(layout.template);
        if (
            entity.asset !== "world:layout" ||
            !template ||
            !Number.isInteger(layout.seed) ||
            layout.seed < 0 ||
            layout.seed > 2147483647 ||
            !Number.isFinite(layout.size) ||
            layout.size < template.minSize ||
            layout.size > template.maxSize ||
            !Number.isFinite(layout.density) ||
            layout.density < 0.2 ||
            layout.density > 1 ||
            typeof layout.crowd !== "boolean" ||
            (layout.removed !== undefined && (!Array.isArray(layout.removed) || layout.removed.some((index) => !Number.isInteger(index) || index < 0 || index >= 6000)))
        )
            throw Error("程序化布景参数无效");
    } else if (asset.type === "sculpt") {
        const result = normalizePrevisSculptRecipe(asset.recipe);
        if (entity.asset !== "world:sculpt" || !result.ok) throw Error("自由造型配方无效");
    } else if (asset.type === "mesh") {
        if (entity.asset !== "world:mesh") throw Error("网格资产类型无效");
        validatePrevisMesh(asset.mesh);
    } else throw Error("未知世界资产类型");
}
