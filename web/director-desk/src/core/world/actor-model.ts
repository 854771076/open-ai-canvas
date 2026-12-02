import type { PrevisActorArchetype, PrevisActorProfile, PrevisActorMotion, PrevisActorTravel, PrevisPose } from "@/types/previs";
import { PREVIS_ACTOR_ARCHETYPES } from "@/lib/canvas/previs/previs-scene";
import { PREVIS_MANNEQUIN_BONES, PREVIS_MANNEQUIN_POSES, PREVIS_MOTIONS } from "@/lib/canvas/previs/previs-motion";
import { previsMannequinExtents, resolvePrevisMannequinProfile } from "@/lib/canvas/previs/previs-mannequin-profile";
import { assertSkeletalAnimation, type SkeletalAnimation } from "../resources/skeletal-animation.ts";
import type { Entity } from "../model.ts";
import { assertActorLift, type ActorLift } from "./actor-lift.ts";
import { assertWorldActorTravels } from "./actor-travel.ts";

export interface WorldActor {
    lift?: ActorLift;
    travels?: PrevisActorTravel[];
    archetype: PrevisActorArchetype;
    profile: PrevisActorProfile;
    pose: PrevisPose;
    motions?: PrevisActorMotion[];
    skeletalAnimation: SkeletalAnimation;
}
export const actorSkeletalAnimation = (entity: Entity) => entity.external?.skeletalAnimation ?? entity.worldActor?.skeletalAnimation;
export const worldActorHeight = (actor: WorldActor) => previsMannequinExtents(actor.profile).height;
export function defaultWorldActor(archetype: PrevisActorArchetype = "adult"): WorldActor {
    return { archetype, profile: resolvePrevisMannequinProfile(archetype), pose: "stand", skeletalAnimation: { tracks: PREVIS_MANNEQUIN_BONES.map((bone) => ({ id: bone, name: bone, keys: [] })) } };
}

/** 世界人偶保留完整规范骨架；禁止把简化白模关节、文件重定向或未接线的动作写进来。 */
export function assertWorldActor(entity: Entity) {
    const actor = entity.worldActor;
    if (entity.asset !== "world:actor" && actor === undefined) return;
    if (
        !actor ||
        typeof actor !== "object" ||
        Array.isArray(actor) ||
        entity.asset !== "world:actor" ||
        entity.kind !== "actor" ||
        entity.external ||
        Object.keys(actor).some((key) => !["archetype", "profile", "pose", "motions", "skeletalAnimation", "lift", "travels"].includes(key))
    )
        throw Error("世界人偶需要独立规范骨架配置");
    if (!PREVIS_ACTOR_ARCHETYPES.some((item) => item.value === actor.archetype) || !Object.hasOwn(PREVIS_MANNEQUIN_POSES, actor.pose)) throw Error("世界人偶体型或姿势未知");
    const profile = actor.profile;
    if (
        !profile ||
        typeof profile !== "object" ||
        Array.isArray(profile) ||
        Object.keys(profile).some((key) => !["height", "headRatio", "shoulderWidth", "torsoRatio", "accessory"].includes(key)) ||
        !["none", "cane", "horns", "crown"].includes(profile.accessory)
    )
        throw Error("世界人偶体型配置无效");
    for (const [key, min, max] of [
        ["height", 0.4, 1.6],
        ["headRatio", 0.6, 1.8],
        ["shoulderWidth", 0.5, 1.8],
        ["torsoRatio", 0.6, 1.5],
    ] as const)
        if (!Number.isFinite(profile[key]) || profile[key] < min || profile[key] > max) throw Error("世界人偶体型比例超出范围");
    if (Math.abs(entity.height - worldActorHeight(actor)) > 1e-7) throw Error("世界人偶身高须与体型和配件一致");
    assertWorldActorMotions(actor.motions);
    assertActorLift(actor.lift);
    assertWorldActorTravels(actor.travels);
    assertSkeletalAnimation(actor.skeletalAnimation);
    if (
        !actor.skeletalAnimation ||
        actor.skeletalAnimation.tracks.length !== PREVIS_MANNEQUIN_BONES.length ||
        actor.skeletalAnimation.tracks.some((track) => !PREVIS_MANNEQUIN_BONES.includes(track.id as (typeof PREVIS_MANNEQUIN_BONES)[number]) || track.name !== track.id || track.delta !== undefined)
    )
        throw Error("世界人偶需要完整规范骨骼绑定，不能改写源名称");
    if (entity.clips.length || entity.initialPose || Object.keys(entity.pose).length || entity.poseKeys.length || entity.footContact) throw Error("世界人偶动作和起始姿态需按原始表演轨道适配，不能混用简化白模语义");
}

/** 原动作允许上半身与全身层叠，保持存档顺序；不能套用原生片段互斥排序。 */
export function assertWorldActorMotions(motions: unknown): asserts motions is PrevisActorMotion[] | undefined {
    if (motions === undefined) return;
    if (!Array.isArray(motions) || motions.length > 32) throw Error("世界人偶最多32个动作片段");
    const ids = new Set<string>();
    for (const item of motions) {
        if (
            !item ||
            typeof item !== "object" ||
            Array.isArray(item) ||
            Object.keys(item).some((key) => !["id", "motion", "start", "duration", "intensity"].includes(key)) ||
            typeof item.id !== "string" ||
            !item.id ||
            item.id.length > 120 ||
            ids.has(item.id) ||
            !Object.hasOwn(PREVIS_MOTIONS, item.motion) ||
            !Number.isFinite(item.start) ||
            item.start < 0 ||
            item.start > 3600 ||
            !Number.isFinite(item.duration) ||
            item.duration <= 0 ||
            item.duration > 3600 ||
            (item.intensity !== undefined && (!Number.isFinite(item.intensity) || item.intensity < 0 || item.intensity > 2))
        )
            throw Error("世界人偶动作身份、类型、时间或幅度无效");
        ids.add(item.id);
    }
}
