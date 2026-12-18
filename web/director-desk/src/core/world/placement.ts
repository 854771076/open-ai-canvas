import { resolvePrevisPlacement } from "@/lib/canvas/previs/previs-placement";
import type { PrevisObject } from "@/types/previs";
import type { Engine } from "../engine.ts";
import type { Entity, Project } from "../model.ts";

/** 大型世界模型不能直接放在观察中心，把正在拍摄的人物吞进建筑内部。 */
export function placeWorldAsset(entity: Entity, project: Project, engine: Engine) {
    const asset = entity.worldAsset;
    if (asset?.type !== "prop" || ["ground_patch", "road"].includes(asset.propId)) return;
    const existing = project.entities.flatMap((item) => {
        if (item.camera || item.light || item.asset === "ground" || (item.worldAsset?.type === "prop" && ["ground_patch", "road"].includes(item.worldAsset.propId))) return [];
        const bounds = engine.worldBounds(item.id);
        if (!bounds || bounds.isEmpty()) return [];
        return [
            {
                kind: "primitive" as const,
                primitive: "box" as const,
                transform: {
                    position: [(bounds.min.x + bounds.max.x) / 2, 0, (bounds.min.z + bounds.max.z) / 2] as [number, number, number],
                    rotation: [0, 0, 0] as [number, number, number],
                    scale: [bounds.max.x - bounds.min.x, 1, bounds.max.z - bounds.min.z] as [number, number, number],
                },
            },
        ];
    });
    const object: Pick<PrevisObject, "kind" | "propId" | "params" | "transform"> = { kind: "prop", propId: asset.propId, params: asset.params, transform: { position: entity.position, rotation: entity.rotation, scale: entity.scale } };
    entity.position = resolvePrevisPlacement({ object, existing });
}
