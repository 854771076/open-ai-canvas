import type { PrevisObject } from "@/types/previs";
import { isPrevisStandardActor, resolvePrevisMannequinProfile } from "@/lib/canvas/previs/previs-mannequin-profile";
import { defaultWorldActor, type WorldActor } from "../core/world/actor-model.ts";

/** 规范骨架直接保留19个原始关节，不按V3简化关节猜映射；变换与动作另行迁移。 */
export function migratedWorldActor(object: PrevisObject): WorldActor | undefined {
    if (!isPrevisStandardActor(object)) return undefined;
    const actor = defaultWorldActor(object.archetype ?? "adult");
    actor.profile = resolvePrevisMannequinProfile(actor.archetype, object.actorProfile);
    actor.pose = object.pose ?? "stand";
    if (object.keyframes.some((key) => key.lift !== undefined)) actor.lift = { value: 0, keys: object.keyframes.map((key) => ({ id: key.id, time: key.time, value: key.lift ?? 0, easing: key.easing === "step" ? "hold" : key.easing })) };
    if (object.motions?.length) actor.motions = structuredClone(object.motions);
    if (object.travels?.length) actor.travels = structuredClone(object.travels);
    const bones = new Set(actor.skeletalAnimation.tracks.map((track) => track.id));
    for (const bone of [...Object.keys(object.boneOverrides ?? {}), ...(object.boneTracks ?? []).map((track) => track.bone)]) if (!bones.has(bone)) throw Error(`「${object.name}」的骨骼「${bone}」不属于标准规范骨架`);
    for (const track of actor.skeletalAnimation.tracks) {
        const bone = track.id as keyof NonNullable<PrevisObject["boneOverrides"]>;
        const matches = object.boneTracks?.filter((item) => item.bone === bone) ?? [];
        if (matches.length > 1) throw Error(`「${object.name}」的骨骼「${bone}」轨道重复`);
        const override = object.boneOverrides?.[bone];
        if (override) track.override = [...override];
        track.keys = (matches[0]?.keyframes ?? []).map((key) => ({ id: key.id, time: key.time, rotation: [...key.rotation], easing: key.easing === "step" ? "hold" : key.easing }));
    }
    return actor;
}
