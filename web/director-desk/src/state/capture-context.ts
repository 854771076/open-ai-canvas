import { directorContext } from "@director/core/director-context.ts";
import { directorHostSession } from "@director/core/host-session.ts";
import type { Project } from "@director/core/model.ts";
import type { OutputPassOptions } from "@director/core/exporting/render-pass.ts";
import { useEditorStore } from "./editor-store.ts";

/** 在捕捉开始时冻结宿主身份与修订；交付阶段不能用新会话给旧画面重新贴标签。 */
export function captureContext(project: Project, start: number, end: number, cameraId: string, options: OutputPassOptions & { width: number; height: number; fps?: number; view?: "camera" | "director"; capture?: "render" | "viewport" }) {
    return { ...directorContext(project, start, end, cameraId), ...options, fps: options.fps ?? project.fps, sceneId: directorHostSession.captureSceneId, instanceId: directorHostSession.hostInstanceId, revision: useEditorStore.getState().revision };
}
