import { previsActorProfileForArchetype } from "./previs-scene";
import type { PrevisActorArchetype, PrevisActorProfile } from "@/types/previs";
export { PREVIS_MANNEQUIN_POSE_LABELS } from "./previs-scene";

export const PREVIS_MANNEQUIN_HEIGHT = 1.83;
const LEGACY_DEFAULT_ACTOR_URL = "https://cdn.jsdelivr.net/gh/mrdoob/three.js@r185/examples/models/gltf/Xbot.glb";

export function isPrevisStandardActor(object: { kind: string; primitive?: string; url?: string; assetId?: string; storageKey?: string }) {
    const actor = object.kind === "actor" || object.primitive === "character";
    if (!actor || object.assetId || object.storageKey) return false;
    return !object.url || object.url === LEGACY_DEFAULT_ACTOR_URL;
}

/** 体型计算与模型加载分离，规格校验和目录查询不触发GLTF运行时载入。 */
export function resolvePrevisMannequinProfile(archetype: PrevisActorArchetype = "adult", custom?: Partial<PrevisActorProfile>): PrevisActorProfile {
    const base = previsActorProfileForArchetype(archetype),
        merged = { ...base, ...custom };
    const clamp = (value: number, min: number, max: number, fallback: number) => (Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback);
    return {
        height: clamp(merged.height, 0.4, 1.6, base.height),
        headRatio: clamp(merged.headRatio, 0.6, 1.8, base.headRatio),
        shoulderWidth: clamp(merged.shoulderWidth, 0.5, 1.8, base.shoulderWidth),
        torsoRatio: clamp(merged.torsoRatio, 0.6, 1.5, base.torsoRatio),
        accessory: merged.accessory || "none",
    };
}
export function previsMannequinProfileKey(archetype: PrevisActorArchetype | undefined, profile: PrevisActorProfile) {
    return [archetype || "adult", profile.height, profile.headRatio, profile.shoulderWidth, profile.torsoRatio, profile.accessory].join("|");
}
export function previsMannequinExtents(profile: PrevisActorProfile) {
    return { height: PREVIS_MANNEQUIN_HEIGHT * profile.height * (profile.accessory === "horns" ? 1.06 : 1), halfWidth: 0.3 * Math.max(0.8, profile.shoulderWidth) * profile.height, halfDepth: 0.2 * profile.height };
}
