import type { PrevisScene } from "@/types/previs";
import { CanvasSyncPendingError } from "../sync-recovery";

/** 服务端 JSON 对象键顺序可能变化；比较内容而非序列化时的插入顺序。 */
export function directorSceneSignature(value: PrevisScene): string {
    // 产物关联由画布负责；上传回执和保存时间不应让正在编辑的原生文档产生伪冲突。
    const ownedByCanvas = new Set(["previewNodeId", "depthNodeId", "normalNodeId", "updatedAt"]);
    return JSON.stringify(value, (key, item) => (ownedByCanvas.has(key) ? undefined : item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item));
}

export type DirectorSaveState = { status: "saved" | "saving" | "error"; confirmedRevision: number; receivedRevision: number; error?: string };

/** 编辑器修订号只在当前 iframe 内有效；宿主保存串行化，并在落库前核对画布当前内容。 */
export function createDirectorSaveQueue(options: {
    initialScene: PrevisScene;
    getScene: () => PrevisScene | null;
    onChange: (scene: PrevisScene, expected: PrevisScene) => void;
    onFlush: () => void | Promise<void>;
    onState?: (state: DirectorSaveState) => void;
}) {
    let appliedScene = structuredClone(options.initialScene);
    let pending: { revision: number; scene: PrevisScene } | null = null;
    let active: Promise<boolean> | null = null;
    let disposed = false;
    let state: DirectorSaveState = { status: "saved", confirmedRevision: -1, receivedRevision: -1 };
    const publish = (patch: Partial<DirectorSaveState>) => {
        state = { ...state, ...patch };
        if (!disposed) options.onState?.({ ...state });
    };
    const flush = (): Promise<boolean> => {
        if (disposed) return Promise.resolve(false);
        if (active) return active;
        let succeeded = false;
        active = (async () => {
            while (pending && !disposed) {
                const job = pending;
                pending = null;
                publish({ status: "saving", error: undefined });
                try {
                    const current = options.getScene();
                    if (!current || current.id !== appliedScene.id || (directorSceneSignature(current) !== directorSceneSignature(appliedScene) && directorSceneSignature(current) !== directorSceneSignature(job.scene)))
                        throw Error("画布场景已被其他操作修改，本地草稿已保留；请重新载入画布版本后再编辑");
                    options.onChange(structuredClone(job.scene), structuredClone(appliedScene));
                    appliedScene = structuredClone(job.scene);
                    while (!disposed) {
                        try {
                            await options.onFlush();
                            break;
                        } catch (error) {
                            if (!(error instanceof CanvasSyncPendingError) || !error.completion) throw error;
                            publish({ status: "saving", error: error.message });
                            // 只等原事务，不重放onChange；完成后仍需重新走完整云端确认流程。
                            await error.completion;
                        }
                    }
                    if (disposed) return false;
                    const after = options.getScene();
                    if (!after || after.id !== appliedScene.id || directorSceneSignature(after) !== directorSceneSignature(appliedScene)) throw Error("等待保存期间画布场景已被其他操作修改，本地草稿已保留；请重新载入画布版本后再编辑");
                    publish({ confirmedRevision: job.revision, status: pending ? "saving" : "saved", error: undefined });
                } catch (error) {
                    pending ??= job;
                    publish({ status: "error", error: error instanceof Error ? error.message : String(error) });
                    return false;
                }
            }
            succeeded = !disposed;
            return succeeded;
        })().finally(() => {
            active = null;
            // 最后一次 await 返回与 finally 之间到达的编辑也必须保存；失败时等待显式重试。
            if (succeeded && pending && !disposed) void flush();
        });
        return active;
    };
    return {
        enqueue(revision: number, scene: PrevisScene) {
            if (disposed || !Number.isSafeInteger(revision) || revision < 0 || revision <= state.receivedRevision) return;
            if (scene.id !== options.initialScene.id) throw Error("编辑器返回了其他场景的数据");
            pending = { revision, scene: structuredClone(scene) };
            publish({ receivedRevision: revision });
            if (state.status !== "error") void flush();
        },
        flush,
        snapshot: () => ({ ...state }),
        isOwnScene: (scene: PrevisScene) => directorSceneSignature(scene) === directorSceneSignature(appliedScene),
        dirty: () => state.receivedRevision > state.confirmedRevision || state.status === "error",
        draft: () => structuredClone(pending?.scene ?? appliedScene),
        dispose() {
            disposed = true;
            pending = null;
        },
    };
}
