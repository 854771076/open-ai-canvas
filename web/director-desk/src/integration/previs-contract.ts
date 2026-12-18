import type { PrevisCamera, PrevisLight, PrevisObject, PrevisScene, PrevisShot } from "@/types/previs";

/** 仅保留 V3 尚无对应字段的语义，不另存一份可编辑的旧工程。 */
export type PrevisEntitySource =
    | { type: "object"; extra: Omit<PrevisObject, "id" | "name" | "color" | "visible" | "transform" | "propId" | "variant" | "params" | "layout" | "sculpt" | "mesh" | "keyframes"> & Partial<Pick<PrevisObject, "keyframes">> }
    | { type: "camera"; importedFocal?: number; extra: Omit<PrevisCamera, "id" | "name" | "transform" | "target" | "focalLength" | "keyframes" | "motionPath"> }
    | { type: "light"; extra: Omit<PrevisLight, "id" | "name" | "transform" | "color" | "intensity"> };

export type PrevisDocumentSource = Omit<PrevisScene, "directorDocument" | "objects" | "cameras" | "lights" | "shots" | "activeShotId" | "markers" | "paths">;
export type PrevisShotSource = Omit<PrevisShot, "id" | "name" | "duration" | "fps" | "aspectRatio"> & { originalAspect?: PrevisShot["aspectRatio"]; implicitAspect?: boolean };
