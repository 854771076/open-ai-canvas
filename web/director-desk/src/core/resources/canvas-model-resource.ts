import { directorHostSession } from "../host-session.ts";
import type { ModelPackage } from "./model-package.ts";
import { packModelFilesAsync, readModelArchive } from "./model-import-worker.ts";
import { isModelArchive } from "./model-archive.ts";

export async function resolveCanvasModelPackage(resourceId: string, signal?: AbortSignal): Promise<ModelPackage> {
    signal?.throwIfAborted();
    if (window.parent === window || !directorHostSession.hostInstanceId) throw Error("此模型引用需要在所属画布中打开，请返回画布后重新载入");
    const requestId = crypto.randomUUID();
    const instanceId = directorHostSession.hostInstanceId;
    const data = await new Promise<ArrayBuffer>((resolve, reject) => {
        const clean = () => {
            clearTimeout(timer);
            window.removeEventListener("message", receive);
            signal?.removeEventListener("abort", cancel);
        };
        const cancel = () => {
            clean();
            reject(signal?.reason ?? new DOMException("模型载入已取消", "AbortError"));
        };
        const receive = (event: MessageEvent) => {
            const payload = event.data?.payload;
            if (
                event.origin !== window.location.origin ||
                event.source !== window.parent ||
                event.data?.type !== "storyai:director-desk-model-resource" ||
                payload?.instanceId !== instanceId ||
                payload.requestId !== requestId ||
                payload.resourceId !== resourceId
            )
                return;
            clean();
            if (payload.data instanceof ArrayBuffer) resolve(payload.data);
            else reject(Error(typeof payload.error === "string" ? payload.error : "模型资源不可用，请检查所属画布与素材权限"));
        };
        const timer = setTimeout(() => {
            clean();
            reject(Error("模型资源载入超时，请检查素材后重新打开导演台"));
        }, 120_000);
        window.addEventListener("message", receive);
        signal?.addEventListener("abort", cancel, { once: true });
        window.parent.postMessage({ type: "storyai:director-desk-model-resource-request", payload: { requestId, instanceId, resourceId } }, window.location.origin);
    });
    signal?.throwIfAborted();
    if (directorHostSession.hostInstanceId !== instanceId) throw Error("导演台会话已变化，已停止载入旧模型");
    if (isModelArchive(new Uint8Array(data))) return readModelArchive(new Uint8Array(data), signal);
    // 大文件的关联资源校验与编码交给现有 Worker，工程文档仍只持有正式素材身份。
    const entry = data.byteLength >= 4 && new DataView(data).getUint32(0, true) === 0x46546c67 ? "model.glb" : "model.gltf";
    return packModelFilesAsync(entry, [{ path: entry, bytes: new Uint8Array(data) }], signal);
}
