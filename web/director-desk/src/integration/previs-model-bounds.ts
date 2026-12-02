import type { Entity, Vec3 } from "../core/model.ts";
import type { SceneDocument } from "../core/scenes/sequence-project.ts";

/** 在交付快照中刷新可重建的几何元数据，不改变浏览器选区、播放头或撤销历史。 */
export function refreshPrevisModelBounds(document: SceneDocument, measure: (entity: Entity) => { min: Vec3; max: Vec3 } | null): void {
    for (const scene of document.scenes) {
        for (const entity of scene.state.entities) {
            if (!entity.external) continue;
            const bounds = measure(entity);
            if (bounds && [...bounds.min, ...bounds.max].some((value) => !Number.isFinite(value) || Math.abs(value) > 10000)) throw Error(`模型「${entity.name}」的静态尺寸超出画布范围，请检查单位与方向校正`);
            entity.previs ??= { type: "object", extra: { kind: "model", castShadow: true, receiveShadow: true, keyframes: [] } };
            if (entity.previs.type !== "object") throw Error(`模型「${entity.name}」的对象来源无效`);
            if (bounds) entity.previs.extra.modelBounds = bounds;
            else delete entity.previs.extra.modelBounds;
        }
    }
}
