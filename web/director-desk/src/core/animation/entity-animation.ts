import type { Entity } from "../model.ts";
import { actorSkeletalAnimation } from "../world/actor-model.ts";

/** 时间线按所有可播放通道筛选，静态姿势与灯光常量不算动画。 */
export function hasEntityAnimation(entity: Entity): boolean {
    return Boolean(
        entity.path ||
        entity.rotationAnimation ||
        entity.scaleAnimation ||
        entity.camera?.focalKeys?.length ||
        entity.camera?.worldMoves?.length ||
        (entity.light && typeof entity.light.intensity !== "number" && entity.light.intensity.keys.length) ||
        entity.light?.colorKeys?.length ||
        entity.worldActor?.lift?.keys.length ||
        entity.clips.length ||
        entity.worldActor?.motions?.length ||
        entity.worldActor?.travels?.length ||
        actorSkeletalAnimation(entity)?.tracks.some((track) => track.keys.length),
    );
}
