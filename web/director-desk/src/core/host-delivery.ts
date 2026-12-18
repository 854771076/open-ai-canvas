import { download } from "./storage.ts";
import { directorHostSession } from "./host-session.ts";

/** Deliver rendered media to Shotloom when embedded; standalone desk still downloads it. */
export async function deliverMedia(blob: Blob, fileName: string, kind: "image" | "video", directorContext?: unknown): Promise<void> {
    if (window.parent === window) {
        download(blob, fileName);
        return;
    }
    // 读取大视频期间可能换镜头或重建 iframe，产物始终绑定开始交付时的会话和镜头。
    const frozen = directorContext as { instanceId?: string; sceneId?: string } | undefined;
    const instanceId = frozen?.instanceId;
    const sceneId = frozen?.sceneId;
    if (!instanceId || !sceneId || directorHostSession.hostInstanceId !== instanceId) throw new Error("导出来源已失效，请重新导出");
    const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("媒体读取失败")));
        reader.onerror = () => reject(reader.error ?? new Error("媒体读取失败"));
        reader.readAsDataURL(blob);
    });
    if (directorHostSession.hostInstanceId !== instanceId) throw new Error("导演台会话已变化，请重新导出");
    await new Promise<void>((resolve, reject) => {
        const requestId = crypto.randomUUID();
        const timeout = window.setTimeout(() => {
            window.removeEventListener("message", onMessage);
            reject(new Error("画布未确认导出结果"));
        }, 120_000);
        const onMessage = (event: MessageEvent) => {
            if (event.origin !== window.location.origin || event.source !== window.parent) return;
            const message = event.data as { type?: string; payload?: { requestId?: string; success?: boolean; error?: string } };
            if (message?.type !== "storyai:director-desk-captures-saved" || message.payload?.requestId !== requestId || (message.payload as { instanceId?: string })?.instanceId !== instanceId) return;
            window.clearTimeout(timeout);
            window.removeEventListener("message", onMessage);
            if (message.payload.success) resolve();
            else reject(new Error(message.payload.error || "画布保存导出结果失败"));
        };
        window.addEventListener("message", onMessage);
        window.parent.postMessage(
            {
                type: "storyai:director-desk-captures-sent",
                payload: { requestId, instanceId, sceneId, captures: [{ dataUrl, fileName, kind, directorContext }] },
            },
            window.location.origin,
        );
    });
}
