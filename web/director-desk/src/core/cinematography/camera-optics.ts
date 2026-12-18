import type { PerspectiveCamera } from "three";
import type { PrevisCamera } from "@/types/previs";

/** V3 原生镜头沿用其传感器规则；迁入镜头保留世界引擎的水平宽度与裁剪范围。 */
export function configureCamera(camera: PerspectiveCamera, focal: number, aspect: number, source?: Pick<PrevisCamera, "near" | "far">) {
    camera.aspect = aspect;
    camera.filmGauge = source && aspect < 1 ? 36 / aspect : 36;
    camera.setFocalLength(focal);
    camera.near = source?.near ?? 0.025;
    camera.far = source?.far ?? 2000;
    camera.updateProjectionMatrix();
}
