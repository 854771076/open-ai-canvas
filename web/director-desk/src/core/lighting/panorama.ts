import { EquirectangularReflectionMapping, Scene, SRGBColorSpace, Texture } from "three";
import { directorHostSession } from "../host-session.ts";
import { assertPanorama, type PanoramaConfig } from "./model.ts";

/** 图片文件仍由画布宿主鉴权，不能从工程 JSON 发起任意 URL 请求。 */
export async function requestPanorama(operation: "select" | "resource", signal: AbortSignal, resourceId?: string): Promise<PanoramaConfig | ArrayBuffer> {
    signal.throwIfAborted();
    const instanceId = directorHostSession.hostInstanceId;
    if (!instanceId || window.parent === window) throw Error("请在所属画布中选择或载入全景背景");
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
        const clean = () => {
            clearTimeout(timer);
            window.removeEventListener("message", receive);
            signal.removeEventListener("abort", cancel);
        };
        const cancel = () => {
            clean();
            window.parent.postMessage({ type: "storyai:director-desk-panorama-select-cancel", payload: { instanceId, requestId } }, location.origin);
            reject(signal.reason ?? new DOMException("已取消全景操作", "AbortError"));
        };
        const receive = (event: MessageEvent) => {
            const payload = event.data?.payload;
            if (
                event.origin !== location.origin ||
                event.source !== window.parent ||
                event.data?.type !== `storyai:director-desk-panorama-${operation === "select" ? "selected" : "resource"}` ||
                payload?.instanceId !== instanceId ||
                payload.requestId !== requestId
            )
                return;
            clean();
            try {
                signal.throwIfAborted();
                if (directorHostSession.hostInstanceId !== instanceId) throw Error("导演台会话已变化");
                if (payload.cancelled) throw new DOMException("已取消选择全景", "AbortError");
                if (payload.error) throw Error(String(payload.error));
                if (operation === "resource") {
                    if (payload.resourceId !== resourceId || !(payload.data instanceof ArrayBuffer)) throw Error("全景文件回执无效");
                    resolve(payload.data);
                } else {
                    assertPanorama(payload.panorama);
                    resolve(payload.panorama);
                }
            } catch (error) {
                reject(error);
            }
        };
        const timer = setTimeout(() => {
            clean();
            window.parent.postMessage({ type: "storyai:director-desk-panorama-select-cancel", payload: { instanceId, requestId } }, location.origin);
            reject(Error("全景素材操作超时，请重试"));
        }, 120000);
        window.addEventListener("message", receive);
        signal.addEventListener("abort", cancel, { once: true });
        window.parent.postMessage({ type: `storyai:director-desk-panorama-${operation}-request`, payload: { instanceId, requestId, resourceId } }, location.origin);
    });
}

async function loadTexture(id: string, signal: AbortSignal) {
    const data = await requestPanorama("resource", signal, id);
    if (!(data instanceof ArrayBuffer)) throw Error("全景素材内容无效");
    const bitmap = await createImageBitmap(new Blob([data]), { imageOrientation: "flipY", colorSpaceConversion: "none" });
    if (signal.aborted) {
        bitmap.close();
        signal.throwIfAborted();
    }
    if (bitmap.width < 2 || bitmap.height < 1 || bitmap.width > 16384 || bitmap.height > 8192) {
        bitmap.close();
        throw Error("全景图尺寸需在 16384×8192 以内");
    }
    const texture = new Texture(bitmap);
    texture.colorSpace = SRGBColorSpace;
    texture.mapping = EquirectangularReflectionMapping;
    texture.needsUpdate = true;
    return texture;
}

/** 文档载入和选图先异步准备，渲染循环只采样已准备纹理，不重复解码或分配。 */
export class PanoramaLibrary {
    private textures = new Map<string, Texture>();
    private disposed = false;
    constructor(private load = loadTexture) {}
    async prepare(config: PanoramaConfig | null | undefined, signal: AbortSignal) {
        if (!config) return;
        assertPanorama(config);
        signal.throwIfAborted();
        if (this.textures.has(config.canvasResourceId)) return;
        const texture = await this.load(config.canvasResourceId, signal);
        if (this.disposed || signal.aborted || this.textures.has(config.canvasResourceId)) {
            this.release(texture);
            signal.throwIfAborted();
            if (this.disposed) throw Error("导演台已关闭");
            return;
        }
        this.textures.set(config.canvasResourceId, texture);
    }
    assertReady(config: PanoramaConfig | null | undefined) {
        if (config && !this.textures.has(config.canvasResourceId)) throw Error(`全景「${config.name}」尚未载入，请重新打开所属画布或重选素材`);
    }
    sample(scene: Scene, config: PanoramaConfig | null | undefined) {
        const texture = config ? this.textures.get(config.canvasResourceId) : undefined;
        scene.backgroundRotation.set(0, config?.rotationY ?? 0, 0);
        scene.backgroundIntensity = config?.intensity ?? 1;
        scene.environmentRotation.set(0, config?.rotationY ?? 0, 0);
        scene.environmentIntensity = config?.lightingIntensity ?? 1;
        scene.environment = texture && config?.useAsLighting ? texture : null;
        if (texture) scene.background = texture;
        return Boolean(texture);
    }
    retain(ids: Set<string>) {
        for (const [id, texture] of this.textures)
            if (!ids.has(id)) {
                this.textures.delete(id);
                this.release(texture);
            }
    }
    private release(texture: Texture) {
        texture.dispose();
        const image = texture.image as { close?: () => void } | undefined;
        image?.close?.();
    }
    dispose() {
        this.disposed = true;
        this.retain(new Set());
    }
}
