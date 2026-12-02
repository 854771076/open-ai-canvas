import type { PerspectiveCamera } from "three";
import type { Entity } from "../model.ts";
/** Preserve the captured ending optics when a camera is frozen into a free camera. */
export function freezeEndingCamera(entity: Entity, camera: PerspectiveCamera) {
    const c = entity.camera!;
    c.focal = camera.getFocalLength();
    delete c.focalKeys;
    // 冻结的是含运镜的最终画面，保留叠加段会在已冻结的位置与焦距上再次运动。
    delete c.worldMoves;
    delete c.upRotation;
    if (c.mode === "free") {
        c.aim = "manual";
        c.targetPath = null;
    }
}
