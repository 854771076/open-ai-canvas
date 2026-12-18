import type { PrevisObject, PrevisHumanoidBone } from "@/types/previs";
import { previsPoseBoneDeltas } from "@/lib/canvas/previs/previs-scene";
import { assertSkeletalAnimation, type SkeletalAnimation } from "../core/resources/skeletal-animation.ts";

/** 仅迁正式文件的局部骨骼语义；标准人偶有独立规范骨架，不能猜作文件节点。 */
export function migratedSkeletalAnimation(object: PrevisObject): SkeletalAnimation | undefined {
    const rig = object.rig;
    if (object.kind !== "model" || !object.storageKey?.startsWith("resource:")) return undefined;
    const deltas = previsPoseBoneDeltas(object.pose ?? "stand");
    const used = new Set([...Object.keys(object.boneOverrides ?? {}), ...(object.boneTracks ?? []).filter((track) => track.keyframes.length).map((track) => track.bone)]);
    for (const bone of used) if (!rig?.boneMap[bone as PrevisHumanoidBone]) throw Error(`「${object.name}」的骨骼「${bone}」缺少文件绑定`);
    if (!rig || !Object.keys(rig.boneMap).length) {
        if (object.pose && !["stand", "neutral"].includes(object.pose)) throw Error(`「${object.name}」的文件姿势缺少骨骼绑定`);
        return undefined;
    }
    const tracks = Object.entries(rig.boneMap)
        .filter(([, name]) => !!name)
        .map(([bone, name]) => {
            const id = bone as PrevisHumanoidBone;
            const matches = object.boneTracks?.filter((track) => track.bone === id) ?? [];
            if (matches.length > 1) throw Error(`「${object.name}」的骨骼「${bone}」轨道重复`);
            return {
                id: bone,
                name: name!,
                ...(deltas[id] ? { delta: [...deltas[id]!] as [number, number, number, number] } : {}),
                ...(object.boneOverrides?.[id] ? { override: [...object.boneOverrides[id]!] as [number, number, number, number] } : {}),
                keys: (matches[0]?.keyframes ?? []).map((key) => ({ id: key.id, time: key.time, rotation: [...key.rotation] as [number, number, number, number], easing: key.easing === "step" ? ("hold" as const) : key.easing })),
            };
        });
    if (!tracks.length) return undefined;
    const animation = { tracks };
    assertSkeletalAnimation(animation);
    return animation;
}
