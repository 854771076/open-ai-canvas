import { directorHostSession } from "../host-session.ts";
import { assertResourceHeader, type ModelResource } from "./project-resources.ts";

export async function persistCanvasModel(resource: ModelResource, signal: AbortSignal): Promise<ModelResource> {
    signal.throwIfAborted();
    if (window.parent === window || resource.canvasResourceId) return resource;
    return requestCanvasModel("import", signal, resource);
}

export function selectCanvasModel(signal: AbortSignal): Promise<ModelResource> {
    return requestCanvasModel("select", signal);
}

async function requestCanvasModel(operation: "import" | "select", signal: AbortSignal, resource?: ModelResource): Promise<ModelResource> {
    signal.throwIfAborted();
    if (!directorHostSession.connected || !directorHostSession.hostInstanceId) throw Error("导演台宿主尚未就绪，请重新打开后导入模型");
    const instanceId = directorHostSession.hostInstanceId;
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
        const clean = () => {
            clearTimeout(timer);
            window.removeEventListener("message", receive);
            signal.removeEventListener("abort", cancel);
        };
        const cancel = () => {
            clean();
            window.parent.postMessage({ type: `storyai:director-desk-model-${operation}-cancel`, payload: { instanceId, requestId } }, window.location.origin);
            reject(signal.reason ?? new DOMException("模型导入已取消", "AbortError"));
        };
        const receive = (event: MessageEvent) => {
            const payload = event.data?.payload;
            if (
                event.origin !== window.location.origin ||
                event.source !== window.parent ||
                event.data?.type !== `storyai:director-desk-model-${operation === "import" ? "imported" : "selected"}` ||
                payload?.instanceId !== instanceId ||
                payload.requestId !== requestId
            )
                return;
            clean();
            try {
                signal.throwIfAborted();
                if (directorHostSession.hostInstanceId !== instanceId) throw Error("导演台会话已变化，请重新导入");
                if (payload.cancelled) throw new DOMException("已取消选择模型", "AbortError");
                if (payload.error) throw Error(payload.error);
                assertResourceHeader(payload.resource);
                if (!payload.resource.canvasResourceId) throw Error("宿主未返回正式模型素材");
                resolve(payload.resource);
            } catch (error) {
                reject(error);
            }
        };
        const timer = setTimeout(() => {
            clean();
            window.parent.postMessage({ type: `storyai:director-desk-model-${operation}-cancel`, payload: { instanceId, requestId } }, window.location.origin);
            reject(Error("模型素材操作超时，请重试"));
        }, 300_000);
        signal.addEventListener("abort", cancel, { once: true });
        window.addEventListener("message", receive);
        window.parent.postMessage({ type: `storyai:director-desk-model-${operation}-request`, payload: { instanceId, requestId, resource } }, window.location.origin);
    });
}
