import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "antd";
import type { PrevisCanvasExport, PrevisScene, PrevisSceneOutput } from "@/types/previs";
import { createDirectorSaveQueue, type DirectorSaveState } from "@/lib/canvas/previs/director-save-queue";
import { directorCaptureIdentity, prepareDirectorOutput } from "@/lib/canvas/previs/director-output";
import { directorPreviewSourceHash } from "@/lib/canvas/previs/director-preview-source";
import { isPrevisPreviewRequestForWorkbench, previsPreviewRequestKey, type PrevisPreviewRequest } from "@/lib/canvas/previs/previs-preview";
import { captureVideoPoster } from "@/lib/video-poster";
import { isPrevisDataRenderMode } from "@/lib/canvas/previs/previs-render-modes";
import { assertCurrentUserSession, captureUserSession, subscribeUserSessionInvalidation } from "@/lib/user-scope";
import type { PrevisAgentControls } from "./previs-world-toolbar";
import { getCachedResourceBlob } from "@/services/resource-blob-cache";
import { createDirectorModelImporter } from "@/services/director-model-import";
import { directorLibraryModel, directorLibraryPanorama } from "@/services/director-model-library";
import { getRemoteAsset } from "@/services/api/user-data";
import { AssetLibraryPickerModal } from "@/components/assets/asset-library-picker-modal";

type Props = {
    canvasId?: string;
    previewRequest?: PrevisPreviewRequest | null;
    onPreviewConsumed?: () => void;
    scene: PrevisScene;
    theme?: "light" | "dark";
    agent?: PrevisAgentControls;
    readScene?: () => PrevisScene | null;
    onAgentContext?: (context: { sceneId: string; shotId: string; entityId?: string }) => void;
    onChange: (scene: PrevisScene, expected?: PrevisScene) => void;
    onFlush: () => void | Promise<void>;
    onApply: (output: PrevisSceneOutput) => Promise<void>;
    onAddToCanvas: (output: PrevisCanvasExport) => Promise<void>;
    onClose: () => void;
    onOpenLegacy?: () => void;
    saveLabel?: string;
};

/** 产品中的 V3 宿主：画布负责身份、保存与媒体回写，iframe 负责原生编辑交互。 */
export function CanvasDirectorWorkbench(props: Props) {
    const callbacks = useRef(props);
    callbacks.current = props;
    const frame = useRef<HTMLIFrameElement>(null);
    const [generation, setGeneration] = useState(0);
    const [ready, setReady] = useState(false);
    const [sessionEnded, setSessionEnded] = useState(false);
    const [error, setError] = useState("");
    const [previewStatus, setPreviewStatus] = useState("");
    const [previewJobId, setPreviewJobId] = useState<string | null>(null);
    const requestNativePreview = useRef<(request: PrevisPreviewRequest) => void>(() => {});
    const [closing, setClosing] = useState(false);
    const [saveState, setSaveState] = useState<DirectorSaveState>({ status: "saved", receivedRevision: -1, confirmedRevision: -1 });
    const queueRef = useRef<ReturnType<typeof createDirectorSaveQueue> | null>(null);
    const dirtyRevision = useRef(-1);
    const [modelPicker, setModelPicker] = useState<{ instanceId: string; requestId: string; kind: "model" | "panorama" } | null>(null);
    const modelPickerRef = useRef(modelPicker);
    const selectedModelResources = useRef(new Set<string>());
    const context = useMemo(() => {
        const instanceId = crypto.randomUUID();
        const userSession = captureUserSession();
        const initialScene = structuredClone(callbacks.current.scene);
        const post = (type: string, payload: Record<string, unknown> = {}, transfer: Transferable[] = []) =>
            frame.current?.contentWindow?.postMessage({ type: `storyai:director-desk-${type}`, payload: { ...payload, instanceId } }, window.location.origin, transfer);
        return { instanceId, initialScene, post, userSession };
    }, [props.scene.id, generation]);
    const initialize = () =>
        context.post("session", {
            previsScene: context.initialScene,
            theme: callbacks.current.theme ?? "light",
            locale: "zh-CN",
            preserveView: generation > 0,
            agentAvailable: Boolean(callbacks.current.agent?.onToggle),
            agentOpen: Boolean(callbacks.current.agent?.open),
            agentReason: callbacks.current.agent?.unavailableReason ?? "当前复现台未绑定真实画布 Agent",
        });

    useEffect(() => {
        // 队列属于 effect 生命周期：StrictMode 会先清理再重新安装 effect，不能复用已销毁队列。
        const queue = createDirectorSaveQueue({
            initialScene: context.initialScene,
            getScene: () => {
                assertCurrentUserSession(context.userSession);
                return callbacks.current.readScene ? callbacks.current.readScene() : callbacks.current.scene;
            },
            onChange: (scene, expected) => {
                assertCurrentUserSession(context.userSession);
                callbacks.current.onChange(scene, expected);
            },
            onFlush: async () => {
                assertCurrentUserSession(context.userSession);
                await callbacks.current.onFlush();
                assertCurrentUserSession(context.userSession);
            },
            onState: (state) => {
                setSaveState(state);
                context.post("save-status", { status: state.status, revision: state.confirmedRevision, message: state.error || callbacks.current.saveLabel || "已保存到当前画布" });
            },
        });
        queueRef.current = queue;
        dirtyRevision.current = -1;
        setReady(false);
        setSessionEnded(false);
        setError("");
        setPreviewStatus("");
        setPreviewJobId(null);
        let disposed = false;
        modelPickerRef.current = null;
        setModelPicker(null);
        selectedModelResources.current.clear();
        const abort = new AbortController();
        const modelImporter = createDirectorModelImporter(context.userSession, abort.signal);
        const receivedCaptures = new Map<string, Promise<void>>();
        const previewRequests = new Set<string>();
        const preparingPreviews = new Map<string, { resolve: (revision: number) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
        const flush = async () => {
            do {
                if (!(await queue.flush())) return false;
            } while (queue.dirty());
            return true;
        };
        const mediaBlob = async (dataUrl: unknown, kind: "image" | "video") => {
            if (typeof dataUrl !== "string" || !(kind === "image" ? /^data:image\/(png|jpeg|webp);base64,/ : /^data:video\/(mp4|webm);base64,/).test(dataUrl)) throw Error("导演台返回的媒体格式无效");
            const response = await fetch(dataUrl, { signal: abort.signal });
            if (!response.ok) throw Error("无法读取导演台生成的媒体");
            return response.blob();
        };
        const saveCaptures = async (payload: Record<string, unknown>) => {
            if (!(await flush())) throw Error("工程尚未保存，导出产物未写入画布");
            const scene = queue.draft();
            const shot = scene.shots.find((item) => item.id === payload.sceneId);
            if (!shot) throw Error("导出镜头不属于当前画布工程");
            const captures = payload.captures;
            if (!Array.isArray(captures) || !captures.length || captures.length > 32) throw Error("导出结果列表无效");
            for (const capture of captures) {
                if (disposed || abort.signal.aborted) throw new DOMException("导演台会话已结束", "AbortError");
                if (capture?.kind !== "image" && capture?.kind !== "video") throw Error("不支持的导演台媒体类型");
                const identity = directorCaptureIdentity(capture.directorContext);
                const revision = queue.snapshot().confirmedRevision;
                if (dirtyRevision.current > revision) throw Error("工程仍有未保存的编辑，请保存后重新导出");
                const prepared = prepareDirectorOutput(scene, shot.id, capture.directorContext, { instanceId: context.instanceId, revision, kind: capture.kind });
                const { renderMode } = prepared.info;
                const provenance = { directorOutput: prepared.info, expectedDirectorScene: scene };
                const blob = await mediaBlob(capture.dataUrl, capture.kind);
                assertCurrentUserSession(context.userSession);
                if (disposed || identity.revision !== queue.snapshot().confirmedRevision || dirtyRevision.current > identity.revision) throw Error("工程版本已变化，请重新导出");
                const { prompt } = prepared;
                if (capture.kind === "image") {
                    const seconds = prepared.info.range.start;
                    await callbacks.current.onAddToCanvas({ ...provenance, kind: "screenshot", sceneId: scene.id, shotId: shot.id, title: shot.name, prompt, image: blob, renderMode, timecode: `${seconds.toFixed(2)}s`, duration: shot.duration });
                } else if (isPrevisDataRenderMode(renderMode)) {
                    const start = Number(capture.directorContext?.range?.start ?? 0);
                    const end = Number(capture.directorContext?.range?.end ?? shot.duration);
                    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw Error("控制视频时间范围无效");
                    await callbacks.current.onAddToCanvas({
                        ...provenance,
                        kind: "video",
                        sceneId: scene.id,
                        shotId: shot.id,
                        title: shot.name,
                        prompt,
                        video: blob,
                        renderMode,
                        timecode: `${start.toFixed(2)}–${end.toFixed(2)}s`,
                        duration: prepared.info.duration,
                    });
                } else {
                    const url = URL.createObjectURL(blob);
                    try {
                        const poster = await captureVideoPoster(url, { signal: abort.signal });
                        if (!poster.poster) throw Error("无法读取导演台视频的实际画面，原视频仍保留在编辑器中");
                        assertCurrentUserSession(context.userSession);
                        if (disposed || abort.signal.aborted) throw new DOMException("导演台会话已结束", "AbortError");
                        await callbacks.current.onApply({ ...provenance, scene, shot: prepared.shot, prompt, beauty: poster.poster, clayVideo: blob, clayVideoMimeType: blob.type });
                    } finally {
                        URL.revokeObjectURL(url);
                    }
                }
            }
            // 媒体回写只改宿主节点，不一定产生新的导演修订；仍需等待画布真正保存再确认交付。
            assertCurrentUserSession(context.userSession);
            await callbacks.current.onFlush();
            assertCurrentUserSession(context.userSession);
            if (!(await flush())) throw Error("产物已加入画布，但工程保存尚未完成");
        };
        const onMessage = (event: MessageEvent) => {
            if (disposed) return;
            if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow || !event.data || typeof event.data.type !== "string") return;
            const { type } = event.data;
            const payload = event.data.payload as Record<string, unknown> | undefined;
            if (type === "storyai:director-desk-ready") {
                initialize();
                return;
            }
            if (!payload || payload.instanceId !== context.instanceId) return;
            if (type === "storyai:director-desk-native-preview-ready") {
                const key = typeof payload.requestId === "string" ? payload.requestId : "";
                const waiting = preparingPreviews.get(key);
                if (!waiting) return;
                clearTimeout(waiting.timer);
                preparingPreviews.delete(key);
                if (payload.success === true && Number.isSafeInteger(payload.revision)) waiting.resolve(Number(payload.revision));
                else waiting.reject(Error(typeof payload.error === "string" ? payload.error : "原生预演准备失败"));
                return;
            }
            if (type === "storyai:director-desk-native-preview-status") {
                if (typeof payload.requestId !== "string" || !previewRequests.has(payload.requestId)) return;
                if (payload.status === "completed") {
                    setPreviewStatus("Agent 原生白模预演已上传并保存到画布");
                    setPreviewJobId(null);
                } else if (payload.status === "canceled") {
                    setPreviewStatus("Agent 原生预演已取消");
                    setPreviewJobId(null);
                } else if (payload.status === "failed") {
                    setPreviewStatus("");
                    setPreviewJobId(null);
                    setError(typeof payload.error === "string" ? payload.error : "Agent 原生预演未完成，请重新请求");
                } else {
                    setPreviewStatus(payload.phase === "saving" ? "正在正式上传并保存 Agent 原生白模预演…" : "正在编码 Agent 原生白模预演…");
                    setPreviewJobId(typeof payload.jobId === "string" ? payload.jobId : null);
                }
                return;
            }
            if (type === "storyai:director-desk-model-select-request" || type === "storyai:director-desk-panorama-select-request") {
                const kind = type === "storyai:director-desk-panorama-select-request" ? "panorama" : "model";
                if (typeof payload.requestId !== "string" || !payload.requestId || payload.requestId.length > 128) return;
                if (modelPickerRef.current) {
                    context.post(`${kind}-selected`, { requestId: payload.requestId, error: "已有素材选择正在进行" });
                    return;
                }
                assertCurrentUserSession(context.userSession);
                const selection = { instanceId: context.instanceId, requestId: payload.requestId, kind } as const;
                modelPickerRef.current = selection;
                setModelPicker(selection);
            } else if (type === "storyai:director-desk-model-select-cancel" || type === "storyai:director-desk-panorama-select-cancel") {
                if (modelPickerRef.current?.requestId === payload.requestId) {
                    modelPickerRef.current = null;
                    setModelPicker(null);
                }
            } else if (type === "storyai:director-desk-model-import-request") {
                const requestId = payload.requestId;
                if (typeof requestId !== "string" || !requestId || requestId.length > 128) return;
                void Promise.resolve()
                    .then(() => modelImporter.import(requestId, payload.resource))
                    .then(
                        (resource) => {
                            if (!disposed) context.post("model-imported", { requestId, resource });
                        },
                        (error) => {
                            if (!disposed) context.post("model-imported", { requestId, error: error instanceof Error ? error.message : "模型上传失败" });
                        },
                    );
            } else if (type === "storyai:director-desk-model-import-cancel") {
                if (typeof payload.requestId === "string") modelImporter.cancel(payload.requestId);
            } else if (type === "storyai:director-desk-model-resource-request" || type === "storyai:director-desk-panorama-resource-request") {
                const panoramaRequest = type === "storyai:director-desk-panorama-resource-request";
                const requestId = payload.requestId;
                const resourceId = payload.resourceId;
                if (typeof requestId !== "string" || !requestId || requestId.length > 128 || typeof resourceId !== "string") return;
                void (async () => {
                    assertCurrentUserSession(context.userSession);
                    const scene = queue.draft();
                    const resources = (scene.directorDocument as { resources?: Array<{ canvasResourceId?: string }> } | undefined)?.resources ?? [];
                    const native = scene.directorDocument as { scenes?: Array<{ state: { lighting?: { panorama?: { canvasResourceId: string } } }; origin?: { state: { lighting?: { panorama?: { canvasResourceId: string } } } } }> } | undefined;
                    const referenced = panoramaRequest
                        ? selectedModelResources.current.has(resourceId) ||
                          scene.environment?.storageKey === `resource:${resourceId}` ||
                          native?.scenes?.some((entry) => entry.state.lighting?.panorama?.canvasResourceId === resourceId || entry.origin?.state.lighting?.panorama?.canvasResourceId === resourceId)
                        : selectedModelResources.current.has(resourceId) ||
                          modelImporter.hasResource(resourceId) ||
                          resources.some((item) => item.canvasResourceId === resourceId) ||
                          scene.objects.some((item) => item.storageKey === `resource:${resourceId}`);
                    if (!referenced) throw Error("素材资源不属于当前导演工程");
                    const blob = await getCachedResourceBlob(`resource:${resourceId}`);
                    assertCurrentUserSession(context.userSession);
                    if (!blob || disposed || abort.signal.aborted) throw Error("素材载入已取消");
                    if (panoramaRequest && (!blob.type.startsWith("image/") || blob.size > 32 * 1024 * 1024)) throw Error("全景素材必须是 32MB 以内的图片");
                    const data = await blob.arrayBuffer();
                    assertCurrentUserSession(context.userSession);
                    if (disposed || abort.signal.aborted) return;
                    context.post(panoramaRequest ? "panorama-resource" : "model-resource", { requestId, resourceId, data }, [data]);
                })().catch(() => {
                    if (!disposed) context.post(panoramaRequest ? "panorama-resource" : "model-resource", { requestId, resourceId, error: "素材不可读取，请检查素材是否存在、账号权限和网络连接" });
                });
            } else if (type === "storyai:director-desk-error") {
                setError(typeof payload.error === "string" ? payload.error : "导演台载入或保存失败");
            } else if (type === "storyai:director-desk-dirty") {
                if (Number.isSafeInteger(payload.revision)) dirtyRevision.current = Math.max(dirtyRevision.current, Number(payload.revision));
            } else if (type === "storyai:director-desk-project-changed") {
                const scene = payload.scene as PrevisScene | undefined;
                if (!scene || scene.id !== context.initialScene.id || !scene.directorDocument || !Array.isArray(scene.shots)) {
                    setError("导演台返回了不属于当前画布的工程");
                    return;
                }
                setReady(true);
                queue.enqueue(Number(payload.revision), scene);
            } else if (type === "storyai:director-desk-open-agent") {
                void (async () => {
                    if (!(await flush()) || disposed) return;
                    const current = callbacks.current;
                    if (!current.agent?.onToggle) {
                        setError(current.agent?.unavailableReason || "当前画布尚未开放 Agent");
                        return;
                    }
                    const scene = queue.draft();
                    const toggling = payload.toggle === true || !payload.entityId;
                    // 关闭面板不重填输入；对象上的助手入口可以在已打开时更新选中上下文。
                    if (!current.agent.open || !toggling) current.onAgentContext?.({ sceneId: scene.id, shotId: scene.activeShotId, ...(typeof payload.entityId === "string" && payload.entityId ? { entityId: payload.entityId } : {}) });
                    if (!current.agent.open || toggling) current.agent.onToggle();
                })().catch((error) => {
                    if (!disposed) setError(String(error));
                });
            } else if (type === "storyai:director-desk-close") {
                setClosing(true);
                void flush()
                    .then((saved) => {
                        if (saved && !disposed) callbacks.current.onClose();
                    })
                    .finally(() => {
                        if (!disposed) setClosing(false);
                    });
            } else if (type === "storyai:director-desk-captures-sent") {
                const requestId = payload.requestId;
                if (typeof requestId !== "string" || !requestId || requestId.length > 128) return;
                let task = receivedCaptures.get(requestId);
                if (!task) {
                    task = saveCaptures(payload);
                    receivedCaptures.set(requestId, task);
                    if (receivedCaptures.size > 32) receivedCaptures.delete(receivedCaptures.keys().next().value!);
                }
                void task.then(
                    () => context.post("captures-saved", { requestId, success: true }),
                    (error) => {
                        context.post("captures-saved", { requestId, success: false, error: error instanceof Error ? error.message : String(error) });
                    },
                );
            }
        };
        const beforeUnload = (event: BeforeUnloadEvent) => {
            if (queue.dirty() || dirtyRevision.current > queue.snapshot().confirmedRevision) {
                event.preventDefault();
                event.returnValue = "";
            }
        };
        const onPreviewRequested = (detail: PrevisPreviewRequest) => {
            if (!detail || detail.execution !== "browser_director_desk" || !callbacks.current.canvasId) return;
            const scene = queue.draft();
            if (detail.canvasId !== callbacks.current.canvasId || detail.sceneId !== scene.id) return;
            if (!isPrevisPreviewRequestForWorkbench({ request: detail, canvasId: callbacks.current.canvasId, sceneId: scene.id, activeShotId: scene.activeShotId })) {
                callbacks.current.onPreviewConsumed?.();
                setError("预演镜头已变化，请重新读取当前戏段后请求");
                return;
            }
            const key = previsPreviewRequestKey(detail);
            if (previewRequests.has(key)) return;
            previewRequests.add(key);
            callbacks.current.onPreviewConsumed?.();
            if (previewRequests.size > 64) previewRequests.delete(previewRequests.values().next().value!);
            void (async () => {
                // 先让 iframe 结束防抖并送出最新修订；仅 flush 宿主已有队列会漏掉尚未到达的编辑。
                const preparedRevision = await new Promise<number>((resolve, reject) => {
                    const timer = setTimeout(() => {
                        preparingPreviews.delete(key);
                        reject(Error("导演台未确认预演准备，请保持工程打开后重新请求"));
                    }, 5000);
                    preparingPreviews.set(key, { resolve, reject, timer });
                    context.post("native-preview-prepare", { requestId: key });
                });
                if (!(await flush())) throw Error("工程尚未保存，Agent 原生预演未开始");
                const confirmedScene = queue.draft();
                const revision = queue.snapshot().confirmedRevision;
                if (dirtyRevision.current > revision || revision !== preparedRevision) throw Error("仍有未保存编辑，请保存后重新请求 Agent 原生预演");
                if (confirmedScene.activeShotId !== detail.shotId || !detail.directorSourceHash || (await directorPreviewSourceHash(confirmedScene.directorDocument)) !== detail.directorSourceHash)
                    throw Error("Agent 请求的工程版本已变化，请重新读取场景后预演");
                assertCurrentUserSession(context.userSession);
                if (disposed || revision !== queue.snapshot().confirmedRevision || dirtyRevision.current > revision) throw Error("预演检查期间工程已变化，请重新请求");
                context.post("native-preview", { requestId: key, revision, sceneId: confirmedScene.activeShotId, duration: detail.duration, fps: detail.fps });
            })().catch((error) => {
                if (disposed) return;
                setPreviewStatus("");
                setError(error instanceof Error ? error.message : String(error));
            });
        };
        requestNativePreview.current = onPreviewRequested;
        window.addEventListener("message", onMessage);
        window.addEventListener("beforeunload", beforeUnload);
        const unsubscribeSession = subscribeUserSessionInvalidation(() => {
            disposed = true;
            abort.abort();
            queue.dispose();
            frame.current?.blur();
            setReady(false);
            setSessionEnded(true);
            setError("账号会话已变化，请返回画布后重新打开导演台");
        });
        initialize();
        return () => {
            disposed = true;
            for (const waiting of preparingPreviews.values()) {
                clearTimeout(waiting.timer);
                waiting.reject(Error("导演台会话已结束，原生预演未开始"));
            }
            preparingPreviews.clear();
            modelPickerRef.current = null;
            abort.abort();
            queue.dispose();
            if (queueRef.current === queue) queueRef.current = null;
            window.removeEventListener("message", onMessage);
            window.removeEventListener("beforeunload", beforeUnload);
            requestNativePreview.current = () => {};
            unsubscribeSession();
        };
    }, [context]);

    useEffect(() => {
        if (ready && props.previewRequest) requestNativePreview.current(props.previewRequest);
    }, [ready, props.previewRequest, context]);

    useEffect(() => {
        context.post("host-state", { theme: props.theme ?? "light", agentAvailable: Boolean(props.agent?.onToggle), agentOpen: Boolean(props.agent?.open), agentReason: props.agent?.unavailableReason ?? "" });
    }, [context, props.theme, props.agent?.open, props.agent?.onToggle, props.agent?.unavailableReason]);

    useEffect(() => {
        const queue = queueRef.current;
        if (!queue || queue.isOwnScene(props.scene)) return;
        if (queue.dirty() || dirtyRevision.current > queue.snapshot().confirmedRevision) {
            setError("画布已更新，本地编辑尚未确认；可下载草稿或重新载入画布版本");
            return;
        }
        setGeneration((value) => value + 1);
    }, [props.scene, context]);

    const downloadDraft = async () => {
        try {
            // 不读保存队列的旧副本：最后一笔编辑可能仍在 iframe 的防抖窗口，或因投影失败尚未送达。
            const requestId = crypto.randomUUID();
            const draftDocument = await new Promise<unknown>((resolve, reject) => {
                const finish = () => {
                    clearTimeout(timer);
                    window.removeEventListener("message", receive);
                };
                const receive = (event: MessageEvent) => {
                    const payload = event.data?.payload;
                    if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow || event.data?.type !== "storyai:director-desk-draft" || payload?.instanceId !== context.instanceId || payload.requestId !== requestId)
                        return;
                    finish();
                    resolve(payload.project);
                };
                const timer = setTimeout(() => {
                    finish();
                    reject(Error("无法读取最新工程草稿，请保持导演台打开后重试"));
                }, 5000);
                window.addEventListener("message", receive);
                context.post("draft-request", { requestId });
            });
            assertCurrentUserSession(context.userSession);
            const url = URL.createObjectURL(new Blob([JSON.stringify(draftDocument, null, 2)], { type: "application/json" }));
            const link = document.createElement("a");
            link.href = url;
            link.download = "director-draft.director.json";
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
            setError(error instanceof Error ? error.message : String(error));
        }
    };
    const failure = error || saveState.error;
    const waitingForConfirmation = !error && saveState.status === "saving";
    return (
        <div className="fixed inset-0 z-[var(--z-toast)] flex min-h-0 flex-col bg-background text-foreground" style={{ right: props.agent?.dockWidth ?? 0 }} role="region" aria-label="V3 导演台" data-canvas-no-zoom data-canvas-wheel-scroll>
            {previewStatus && (
                <div className="flex items-center gap-2 border-b border-border px-3 py-2 text-sm" role="status">
                    <span className="flex-1">{previewStatus}</span>
                    {previewJobId && (
                        <Button size="small" onClick={() => context.post("native-preview-cancel", { jobId: previewJobId })}>
                            取消预演
                        </Button>
                    )}
                </div>
            )}
            {failure && (
                <div className="flex flex-wrap items-center gap-2 border-b border-border bg-background px-3 py-2" role={waitingForConfirmation ? "status" : "alert"}>
                    <span className="min-w-0 flex-1 text-sm">{failure}</span>
                    {!waitingForConfirmation && (
                        <Button
                            size="small"
                            onClick={() => {
                                setError("");
                                void queueRef.current?.flush();
                            }}
                        >
                            重试保存
                        </Button>
                    )}
                    <Button size="small" onClick={downloadDraft}>
                        下载工程草稿
                    </Button>
                    {!waitingForConfirmation && (
                        <Button
                            size="small"
                            onClick={() => {
                                setError("");
                                setGeneration((value) => value + 1);
                            }}
                        >
                            放弃草稿并载入画布
                        </Button>
                    )}
                </div>
            )}
            {!ready && (
                <div className="absolute inset-0 z-10 grid place-content-center gap-3 bg-background px-6 text-center" role="status">
                    <span>{failure || "正在载入 V3 导演台与当前画布工程…"}</span>
                    {failure && !sessionEnded && !context.initialScene.directorDocument && dirtyRevision.current < 0 && props.onOpenLegacy && <Button onClick={props.onOpenLegacy}>使用原世界引擎继续编辑</Button>}
                    {failure && <Button onClick={props.onClose}>返回画布</Button>}
                </div>
            )}
            {!sessionEnded && <iframe ref={frame} title="V3 导演编辑器" src={`${import.meta.env.BASE_URL}director-desk.html`} className="min-h-0 w-full flex-1 border-0" onLoad={initialize} inert={closing || !ready} allow="clipboard-write" />}
            {modelPicker && !sessionEnded && (
                <AssetLibraryPickerModal
                    open
                    remoteLibrary
                    remoteKind={modelPicker.kind === "panorama" ? "image" : "model"}
                    mediaKinds={[modelPicker.kind === "panorama" ? "image" : "model"]}
                    acceptRemoteItems
                    multiple={false}
                    items={[]}
                    categoryLabels={{ all: modelPicker.kind === "panorama" ? "全部图片" : "全部模型" }}
                    title={modelPicker.kind === "panorama" ? "选择全景背景" : "选择 3D 模型"}
                    emptyTitle={modelPicker.kind === "panorama" ? "暂无可用图片" : "暂无可用模型"}
                    emptyDescription="请先将素材上传到素材库。"
                    footerNote={modelPicker.kind === "panorama" ? "建议使用 2:1 等距柱状全景图；可调整方向、曝光与环境照明。" : "选择后可调整尺寸和方向，再放入场景；保留模型原始材质与动画。"}
                    remoteItemDisabledReason={(asset) => {
                        try {
                            if (modelPicker.kind === "panorama") directorLibraryPanorama(asset);
                            else directorLibraryModel(asset);
                            return undefined;
                        } catch (error) {
                            return error instanceof Error ? error.message : "素材不可用";
                        }
                    }}
                    onClose={() => {
                        if (modelPickerRef.current !== modelPicker) return;
                        modelPickerRef.current = null;
                        setModelPicker(null);
                        context.post(`${modelPicker.kind}-selected`, { requestId: modelPicker.requestId, cancelled: true });
                    }}
                    onConfirm={async (ids) => {
                        if (ids.length !== 1 || modelPickerRef.current !== modelPicker || modelPicker.instanceId !== context.instanceId) throw Error("素材选择会话已结束");
                        assertCurrentUserSession(context.userSession);
                        // 确认时重读归属和正式引用，不能相信分页缓存或 iframe 提交的资源身份。
                        const { asset } = await getRemoteAsset(ids[0]);
                        assertCurrentUserSession(context.userSession);
                        if (modelPickerRef.current !== modelPicker) throw Error("素材选择已取消");
                        if (modelPicker.kind === "panorama") {
                            const panorama = directorLibraryPanorama(asset);
                            selectedModelResources.current.add(panorama.canvasResourceId);
                            context.post("panorama-selected", { requestId: modelPicker.requestId, panorama });
                        } else {
                            const resource = directorLibraryModel(asset);
                            selectedModelResources.current.add(resource.canvasResourceId!);
                            context.post("model-selected", { requestId: modelPicker.requestId, resource });
                        }
                        modelPickerRef.current = null;
                        setModelPicker(null);
                    }}
                />
            )}
        </div>
    );
}
