import type { PrevisCamera } from "@/types/previs";
import type { MotionPath } from "../core/model.ts";
import { migratedPositionPath } from "./previs-position-path.ts";

/** 旧路径已展开为关键帧；以实际播放数据迁移，不能按原配方再次采样而改变节奏。 */
export function migratedCameraPath(camera: PrevisCamera): MotionPath | null {
    return migratedPositionPath(camera, "机位");
}
