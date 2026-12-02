import type { PrevisRenderMode } from "@/types/previs";

export const PREVIS_RENDER_LABELS: Record<PrevisRenderMode, string> = { beauty: "成片", clay: "白模", depth: "深度", normal: "法线", pose: "姿态骨架" };
export function isPrevisDataRenderMode(mode: PrevisRenderMode): boolean {
    return mode === "depth" || mode === "normal" || mode === "pose";
}
export function readPrevisRenderMode(value: unknown): PrevisRenderMode {
    if (value === undefined) return "beauty";
    if (typeof value !== "string" || !Object.hasOwn(PREVIS_RENDER_LABELS, value)) throw Error("输出通道无效");
    return value as PrevisRenderMode;
}
