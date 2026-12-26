import { useCallback, useRef, useState } from "react";
import { captureUserSession, getActiveUserScope, type UserSessionSnapshot } from "@/lib/user-scope";
import {
    canvasCutAssetFromNode,
    emptyCanvasCutDocument,
    placeCanvasCutStems,
    pruneCanvasCutDeletedSources,
    readCanvasCutDocument,
    reconcileConnectedCanvasCutSources,
    upsertCanvasCutSource,
    type CanvasCutDocument,
    type CanvasCutStemAsset,
} from "@/lib/canvas/canvas-cut";
import type { CutAsset } from "@/lib/cut/cut-document";
import { resourceFileUrl, resourceIdFromStorageKey } from "@/services/api/resources";
import { setMediaBlob, uploadMediaFile } from "@/services/file-storage";
import { canvasEditLeases } from "@/services/canvas-edit-leases";
import { probeMediaDurationMs } from "@/lib/media-metadata";
import { cutAssetBlob, importCutFile, removeCutFile } from "@/lib/canvas-clip/media";
import { CANVAS_CUT_MAX_BYTES, CANVAS_CUT_MAX_SECONDS } from "@/components/canvas/cut/cut-offline-model";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import type { InsertAssetPayload } from "@/components/canvas/asset-picker-modal";

type StateWriter<T> = (update: T | ((current: T) => T)) => void;

type Options = {
    canvasId: string;
    nodesRef: { current: CanvasNodeData[] };
    connectionsRef: { current: CanvasConnection[] };
    setNodes: StateWriter<CanvasNodeData[]>;
    setConnections: StateWriter<CanvasConnection[]>;
    editNode: (id: string, update: (node: CanvasNodeData) => CanvasNodeData) => boolean;
    insertAssets: (payloads: InsertAssetPayload[]) => Promise<CanvasNodeData[]>;
    refresh: () => Promise<void>;
    onError: (message: string) => void;
};

export type CanvasCutController = ReturnType<typeof useCanvasCut>;

/**
 * 画布剪辑节点的页面级动作：素材入库与连线、稿件提交、成片和派生音轨回写。
 * 所有写入都经过画布的编辑入口（撤销栈、独立画布记录由入口统一处理）。
 */
export function useCanvasCut({ canvasId, nodesRef, connectionsRef, setNodes, setConnections, editNode, insertAssets, refresh, onError }: Options) {
    const [deskId, setDeskId] = useState<string | null>(null);
    const [pickerId, setPickerId] = useState<string | null>(null);
    const busy = useRef(false);
    const current = (id: string) => {
        const node = nodesRef.current.find((item) => item.id === id && item.type === CanvasNodeType.Cut);
        return node && !node.metadata?.locked ? node : undefined;
    };
    const allowed = (id: string) => Boolean(current(id) && canvasEditLeases.input(canvasId, id));
    // 真正写入前等待服务端授予的编辑权限；本地输入和正在上传的资源不冒充已取得租约。
    const grant = async (id: string, scope = getActiveUserScope(), session = canvasEditLeases.session()) => {
        if (!current(id)) throw new Error("剪辑节点已锁定或已关闭");
        let state = canvasEditLeases.state(canvasId, id);
        if (!state.typing && !state.acquiring) await canvasEditLeases.retry(canvasId, id);
        // 共享租约客户端正在申请时，等待授予或失败后再判定，避免刚 input() 就误判为没有权限。
        for (let attempt = 0; state.acquiring && attempt < 80; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (scope !== getActiveUserScope() || session !== canvasEditLeases.session()) break;
            state = canvasEditLeases.state(canvasId, id);
        }
        if (scope !== getActiveUserScope() || session !== canvasEditLeases.session()) throw new Error("账号或编辑会话已改变，未提交");
        state = canvasEditLeases.state(canvasId, id);
        if (state.error || state.acquiring || state.remote || !state.typing) throw new Error(state.error || (state.remote ? "其他人正在编辑此节点，状态稍后自动刷新" : "尚未取得编辑权限，请重试保存"));
    };
    const connect = (cutId: string, added: CanvasNodeData[]) => {
        const edges = connectionsRef.current;
        const fresh = added.filter((node) => !edges.some((edge) => edge.fromNodeId === node.id && edge.toNodeId === cutId));
        if (!fresh.length) return;
        setConnections([...edges, ...fresh.map((node) => ({ id: `cut-${cutId}-${node.id}`, fromNodeId: node.id, toNodeId: cutId }) as CanvasConnection)]);
    };
    const insertCutAssets = useCallback(
        async (payloads: InsertAssetPayload[], cutId: string): Promise<CanvasNodeData[]> => {
            if (busy.current || !allowed(cutId)) {
                if (current(cutId)) onError("剪辑节点已锁定，无法添加素材");
                return [];
            }
            const media = payloads.filter((payload): payload is Extract<InsertAssetPayload, { kind: "video" | "audio" | "image" }> => ["video", "audio", "image"].includes(payload.kind));
            if (!media.length) return [];
            const scope = getActiveUserScope(),
                session = canvasEditLeases.session();
            busy.current = true;
            try {
                await grant(cutId, scope, session);
                // 选定节点后采集权限，沿用画布现有入库流程；旧会话不接管新稿件。
                const created = await insertAssets(media);
                if (scope !== getActiveUserScope() || session !== canvasEditLeases.session()) throw new Error("账号已切换，未连接新素材");
                await grant(cutId, scope, session);
                connect(cutId, created);
                const failed = created.filter((node) => node.metadata?.fileUpload === "error");
                if (failed.length) onError(`${failed.length} 个素材未能保存，请在素材节点重试`);
                await refresh();
                return created;
            } catch (error) {
                onError(error instanceof Error ? error.message : "素材未能加入剪辑");
                return [];
            } finally {
                busy.current = false;
            }
        },
        [canvasId, connectionsRef, insertAssets, nodesRef, onError, refresh, setConnections],
    );

    /** 把已有连线但还没登记进素材池的媒体节点补进剪辑稿（拖线连进来的路径）。 */
    const reconcileCutSources = useCallback(
        (cutId: string) => {
            const cut = current(cutId);
            if (!cut || !canvasEditLeases.state(canvasId, cutId).typing) return;
            const connected = connectionsRef.current.flatMap((edge) => {
                if (edge.toNodeId !== cutId) return [];
                const source = nodesRef.current.find((node) => node.id === edge.fromNodeId);
                const asset = !source?.metadata?.fileUpload && source ? canvasCutAssetFromNode(source) : null;
                return asset ? [{ connectionId: edge.id, asset }] : [];
            });
            editNode(cutId, (node) => {
                const previous = readCanvasCutDocument(node.metadata?.cut) ?? emptyCanvasCutDocument();
                const next = reconcileConnectedCanvasCutSources(previous, connected);
                return next === previous ? node : { ...node, metadata: { ...node.metadata, cut: next } };
            });
        },
        [canvasId, connectionsRef, editNode, nodesRef],
    );

    /** 剪辑台提交整份稿件；节点里保存的必须是当前这次打开的同一份数据。 */
    const commitCutDocument = (id: string, document: CanvasCutDocument) => {
        let written = false;
        const changed = editNode(id, (node) => {
            if (node.metadata?.cut === document) return node;
            written = true;
            return { ...node, metadata: { ...node.metadata, cut: document } };
        });
        if (!written) return false;
        if (!changed) throw new Error("稿件未写入，请重试获取编辑权限");
        return true;
    };

    const update = (id: string, scope: string, session: string, mutate: (doc: CanvasCutDocument) => CanvasCutDocument) => {
        if (scope !== getActiveUserScope() || session !== canvasEditLeases.session()) throw new Error("账号或编辑会话已改变，未提交");
        let applied = false;
        const changed = editNode(id, (node) => {
            const doc = readCanvasCutDocument(node.metadata?.cut);
            if (!doc) throw new Error("请先打开剪辑台并确认编辑权限");
            const next = mutate(doc);
            applied = next !== doc;
            return applied ? { ...node, metadata: { ...node.metadata, cut: next } } : node;
        });
        if (!changed && applied) throw new Error("稿件未写入，请重试获取编辑权限");
        return applied;
    };

    const storeDerivedAudio = async (cutId: string, source: CutAsset, stem: NonNullable<CutAsset["stem"]>, blob: Blob, session: UserSessionSnapshot) => {
        if (!blob.size || blob.size > CANVAS_CUT_MAX_BYTES) throw new Error("分离音轨为空或超过 12 MiB，未保存");
        await grant(cutId, session.scope, canvasEditLeases.session());
        const file = new File([blob], `${source.name}.${stem === "vocals" ? "人声" : "伴奏"}.wav`, { type: "audio/wav" });
        const durationMs = await probeMediaDurationMs(file);
        if (!durationMs || durationMs > CANVAS_CUT_MAX_SECONDS * 1000) throw new Error("分离音轨时长不可用，未保存");
        const uploaded = await uploadMediaFile(file, "audio", undefined, { expectedUserId: session.userId });
        const storageKey = uploaded.storageKey;
        if (!storageKey) throw new Error("分离音轨上传未返回存储标识，未保存");
        if (session.version !== captureUserSession().version) throw new Error("账号已切换，分离音轨未保存");
        const resourceId = resourceIdFromStorageKey(storageKey);
        if (!resourceId) await setMediaBlob(storageKey, file);
        return {
            id: `stem-${stem}-${crypto.randomUUID()}`,
            origin: resourceId ? ("canvas" as const) : ("file" as const),
            name: file.name,
            durationMs,
            kind: "audio" as const,
            ...(resourceId ? { resourceId } : {}),
            storageKey,
            stemOf: source.id,
            stem,
            userScope: session.scope,
        } satisfies CanvasCutStemAsset;
    };

    const placeCutStems = (cutId: string, previous: CanvasCutDocument, clipId: string, assets: CanvasCutStemAsset[]) =>
        update(cutId, getActiveUserScope(), canvasEditLeases.session(), (latest) => {
            if (!assets.length || latest !== previous) throw new Error("稿件已改变或缺少分离音轨，未回写");
            const clip = latest.cut.clips.find((item) => item.id === clipId);
            if (!clip) throw new Error("所选片段已被移除，未回写音轨");
            return placeCanvasCutStems(latest, clip, assets);
        });

    /** 导出成片后创建/更新右侧的视频节点，并连一条「剪辑 → 成片」的线。 */
    const attachCutOutput = async (cutId: string, output: { blob: Blob; durationMs: number; width: number; height: number }, session: UserSessionSnapshot) => {
        if (!output.blob.size || !Number.isFinite(output.durationMs) || output.durationMs <= 0 || !Number.isFinite(output.width) || !Number.isFinite(output.height) || !(output.width > 0) || !(output.height > 0))
            throw new Error("导出成片数据无效，未回写画布");
        await grant(cutId, session.scope, canvasEditLeases.session());
        const cut = current(cutId)!;
        const doc = readCanvasCutDocument(cut.metadata?.cut);
        if (!doc) throw new Error("剪辑稿不存在，未回写成片");
        const file = new File([output.blob], `${cut.title || "剪辑"}-成片.mp4`, { type: "video/mp4" });
        const uploaded = await uploadMediaFile(file, "video", undefined, { expectedUserId: session.userId });
        const storageKey = uploaded.storageKey;
        if (!storageKey) throw new Error("成片上传未返回存储标识，未回写画布");
        const resourceId = resourceIdFromStorageKey(storageKey);
        if (!resourceId) await setMediaBlob(storageKey, file);
        if (session.version !== captureUserSession().version) throw new Error("账号已切换，成片未回写画布");
        const latest = current(cutId);
        if (!latest || latest.metadata?.cut !== doc) throw new Error("成片已生成，但稿件已变化；未更新旧输出");
        await grant(cutId, session.scope, canvasEditLeases.session());
        const now = new Date().toISOString();
        const old = doc.output?.nodeId ? nodesRef.current.find((node) => node.id === doc.output?.nodeId && node.metadata?.generatedByCutNodeId === cutId) : undefined;
        const id = old?.id ?? `cut-output-${crypto.randomUUID()}`;
        const video: CanvasNodeData = {
            id,
            type: CanvasNodeType.Video,
            title: `${cut.title || "剪辑"} · 成片`,
            createdAt: old?.createdAt ?? now,
            updatedAt: now,
            position: old?.position ?? { x: cut.position.x + cut.width + 96, y: cut.position.y + cut.height / 2 - 180 },
            width: old?.width ?? 720,
            height: old?.height ?? Math.round((720 * output.height) / output.width),
            metadata: {
                ...old?.metadata,
                ...(resourceId ? { content: resourceFileUrl(resourceId) } : {}),
                storageKey,
                status: "success",
                durationMs: output.durationMs,
                naturalWidth: output.width,
                naturalHeight: output.height,
                mimeType: "video/mp4",
                generatedByCutNodeId: cutId,
            },
        };
        // 先准备输出节点，权限失效时仍保留可再次附着的成片；不把上传冒充已导出。
        update(cutId, session.scope, canvasEditLeases.session(), (stored) =>
            stored === doc
                ? { ...stored, output: { nodeId: id, resourceId: resourceId || `local:${storageKey}`, durationMs: output.durationMs, exportedAt: now } }
                : (() => {
                      throw new Error("稿件已变化，成片未关联");
                  })(),
        );
        if (old) setNodes((nodes) => nodes.map((node) => (node.id === id ? video : node)));
        else {
            setNodes((nodes) => [...nodes, video]);
            setConnections((edges) => (edges.some((edge) => edge.fromNodeId === cutId && edge.toNodeId === id) ? edges : [...edges, { id: `cut-output-${id}`, fromNodeId: cutId, toNodeId: id }]));
        }
        await refresh();
        return video;
    };

    const importSources = async (id: string, files: File[]) => {
        if (busy.current) throw new Error("已有素材正在保存，请等待或取消");
        if (!files.length) return;
        const session = captureUserSession();
        if (files.length !== 1 && files.some((file) => file.type.startsWith("audio/"))) throw new Error("一次仅可添加一个音频文件");
        if (files.some((file) => file.type.startsWith("audio/") && file.size > CANVAS_CUT_MAX_BYTES)) throw new Error("音频文件不能超过 12 MiB");
        if (files.some((file) => !file.type.startsWith("video/") && !file.type.startsWith("audio/") && !file.type.startsWith("image/"))) throw new Error("仅可添加视频、音频或图片素材");
        busy.current = true;
        const added: CutAsset[] = [];
        try {
            await grant(id, session.scope, canvasEditLeases.session());
            for (const file of files) {
                const asset = await importCutFile(file, canvasId);
                if (session.version !== captureUserSession().version) throw new Error("账号已切换，未导入文件");
                if (added.some((other) => other.id === asset.id)) {
                    await removeCutFile(asset);
                    continue;
                }
                added.push(asset);
            }
            if (!added.length) return;
            update(id, session.scope, canvasEditLeases.session(), (doc) => {
                let next = doc;
                for (const asset of added) next = upsertCanvasCutSource(next, asset);
                return next;
            });
            await refresh();
        } catch (error) {
            for (const asset of added) await removeCutFile(asset).catch(() => undefined);
            throw error;
        } finally {
            busy.current = false;
        }
    };

    const removeSource = async (id: string, asset: CutAsset) => {
        if (busy.current) throw new Error("已有素材正在保存");
        const session = captureUserSession();
        busy.current = true;
        try {
            await grant(id, session.scope, canvasEditLeases.session());
            update(id, session.scope, canvasEditLeases.session(), (latest) => {
                if (!latest.sources.some((item) => item.id === asset.id)) return latest;
                const remaining = latest.sources.filter((item) => item.id !== asset.id);
                return pruneCanvasCutDeletedSources(latest, new Set(remaining.map((item) => item.nodeId).filter((nodeId): nodeId is string => Boolean(nodeId))));
            });
            await refresh();
            if (asset.origin === "file") await removeCutFile(asset);
        } finally {
            busy.current = false;
        }
    };

    const openCutDesk = async (node: CanvasNodeData) => {
        const id = node.id;
        if (!current(id) || busy.current) return;
        const session = canvasEditLeases.session();
        canvasEditLeases.input(canvasId, id);
        try {
            await grant(id, getActiveUserScope(), session);
            if (session !== canvasEditLeases.session() || !current(id)) return;
            // 首次打开时把空稿写入节点，之后再打开都从节点里的同一份稿件继续。
            editNode(id, (item) => (readCanvasCutDocument(item.metadata?.cut) ? item : { ...item, metadata: { ...item.metadata, cut: emptyCanvasCutDocument() } }));
            setPickerId(null);
            setDeskId(id);
            reconcileCutSources(id);
        } catch (error) {
            onError(error instanceof Error ? error.message : "无法打开剪辑台");
        }
    };

    const closeCutDesk = async () => {
        await refresh();
    };

    return {
        deskId,
        setDeskId,
        pickerId,
        setPickerId,
        openCutDesk,
        closeCutDesk,
        openCutMaterialPicker: (node: CanvasNodeData) => {
            if (node.type === CanvasNodeType.Cut && allowed(node.id)) setPickerId(node.id);
            else onError("剪辑节点已锁定，无法添加素材");
        },
        closeCutMaterialPicker: () => setPickerId(null),
        handleCutAssetInsert: async (payloads: InsertAssetPayload[]) => {
            const id = pickerId;
            setPickerId(null);
            if (id) await insertCutAssets(payloads, id);
        },
        insertCutAssets,
        reconcileCutSources,
        commitCutDocument,
        attachCutOutput,
        storeDerivedAudio,
        placeCutStems,
        importSources,
        removeSource,
        refresh,
        grant,
    };
}
