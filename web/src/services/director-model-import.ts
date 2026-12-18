import { assertCurrentUserSession, type UserSessionSnapshot } from "@/lib/user-scope";
import { uploadResourceFile } from "@/services/api/resources";

export type DirectorImportedModel = { id: string; canvasResourceId?: string; name: string; copyright: string; license: string; source: string; package?: unknown };
type Archive = { id: string; bytes: Uint8Array<ArrayBuffer> };

function assertSource(value: unknown): asserts value is DirectorImportedModel {
    const source = value as DirectorImportedModel;
    if (
        !source ||
        typeof source.id !== "string" ||
        !/^model-[a-f0-9]{64}$/.test(source.id) ||
        [source.name, source.copyright, source.license, source.source].some((item) => typeof item !== "string" || item.length > 10000) ||
        !source.package ||
        source.canvasResourceId
    )
        throw Error("请选择有效的本地模型文件包");
}

// 宿主只依赖消息合同；几何与关联文件校验在导演台的独立 Worker 中执行，不把整个编辑器引入主应用。
function archiveModel(source: unknown, signal: AbortSignal): Promise<Archive> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL("../../director-desk/src/core/resources/model-import.worker.ts", import.meta.url), { type: "module" });
        const clean = () => {
            worker.terminate();
            signal.removeEventListener("abort", cancel);
        };
        const cancel = () => {
            clean();
            reject(signal.reason ?? new DOMException("模型导入已取消", "AbortError"));
        };
        signal.addEventListener("abort", cancel, { once: true });
        worker.onmessage = ({ data }) => {
            clean();
            if (data.error) reject(Error(data.error));
            else if (typeof data.result?.id === "string" && data.result?.bytes instanceof Uint8Array) resolve(data.result);
            else reject(Error("模型校验回执无效"));
        };
        worker.onerror = (event) => {
            event.preventDefault();
            clean();
            reject(Error(event.message || "模型文件校验失败"));
        };
        worker.onmessageerror = () => {
            clean();
            reject(Error("模型校验回执不可读取"));
        };
        try {
            worker.postMessage({ operation: "archive", resource: source });
        } catch (error) {
            clean();
            reject(error);
        }
    });
}

/** 宿主拥有素材上传权限；取消、账号切换与重试都不得降级成仅保存在 iframe 的文件包。 */
export function createDirectorModelImporter(session: UserSessionSnapshot, signal: AbortSignal, dependencies = { archive: archiveModel, upload: uploadResourceFile }) {
    const introduced = new Set<string>();
    const requests = new Map<string, { sourceId: string; controller: AbortController; task: Promise<DirectorImportedModel>; done: boolean }>();
    return {
        hasResource: (id: string) => introduced.has(id),
        cancel: (id: string) => requests.get(id)?.controller.abort(),
        import(requestId: string, value: unknown): Promise<DirectorImportedModel> {
            assertCurrentUserSession(session);
            signal.throwIfAborted();
            assertSource(value);
            const source = value;
            const old = requests.get(requestId);
            if (old) return old.sourceId === source.id ? old.task : Promise.reject(Error("模型上传请求标识已被其他文件使用"));
            if ([...requests.values()].filter((item) => !item.done).length >= 2) return Promise.reject(Error("已有模型正在上传，请稍后重试"));
            const controller = new AbortController();
            const abort = () => controller.abort();
            signal.addEventListener("abort", abort, { once: true });
            const record = { sourceId: source.id, controller, task: Promise.resolve(source), done: false };
            record.task = (async () => {
                const archive = await dependencies.archive(source.package, controller.signal);
                if (archive.id !== source.id) throw Error("模型文件包内容与标识不匹配，请重新读取文件");
                assertCurrentUserSession(session);
                controller.signal.throwIfAborted();
                const uploaded = await dependencies.upload(new Blob([archive.bytes], { type: "application/octet-stream" }), "file", {
                    fileName: `${source.name.replace(/[^\p{L}\p{N}_.-]/gu, "_").slice(0, 100) || "model"}.director-model`,
                    idempotencyKey: `director-model:${archive.id}`,
                    expectedUserId: session.userId,
                    signal: controller.signal,
                });
                assertCurrentUserSession(session);
                controller.signal.throwIfAborted();
                if (!uploaded.id || uploaded.status !== "ready") throw Error("模型尚未成功保存为正式素材");
                if (!/^[\p{L}\p{N}_:.-]{1,160}$/u.test(uploaded.id)) throw Error("正式模型素材标识无效");
                const result: DirectorImportedModel = { id: `canvas-model:${uploaded.id}`, canvasResourceId: uploaded.id, name: source.name, copyright: source.copyright, source: source.source, license: source.license };
                introduced.add(uploaded.id);
                return result;
            })().finally(() => {
                record.done = true;
                signal.removeEventListener("abort", abort);
                if (requests.size > 32)
                    for (const [key, item] of requests)
                        if (item.done && key !== requestId) {
                            requests.delete(key);
                            if (requests.size <= 32) break;
                        }
            });
            requests.set(requestId, record);
            return record.task;
        },
    };
}
