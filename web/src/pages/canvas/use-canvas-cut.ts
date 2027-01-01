import { useCallback, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import type { InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import {
    canvasCutAssetFromNode,
    emptyCanvasCutDocument,
    pruneCanvasCutDeletedSources,
    readCanvasCutDocument,
    reconcileConnectedCanvasCutSources,
    sameCanvasCutSource,
    upsertCanvasCutSource,
    withConnectedCanvasCutClip,
    type CanvasCutDocument,
} from "@/lib/canvas/canvas-cut";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type Position } from "@/types/canvas";
import { resourceFileUrl } from "@/services/api/resources";

const CUT_NODE_GAP = 96;
const CUT_STACK_GAP = 24;

type UseCanvasCutOptions = {
    nodesRef: MutableRefObject<CanvasNodeData[]>;
    connectionsRef: MutableRefObject<CanvasConnection[]>;
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    createAssetPayloadNode: (payload: InsertAssetPayload, center: Position) => Promise<CanvasNodeData>;
    updateNode: (nodeId: string, update: (node: CanvasNodeData) => CanvasNodeData) => void;
};

function isCutMediaPayload(payload: InsertAssetPayload): payload is Extract<InsertAssetPayload, { kind: "video" | "audio" | "image" }> {
    return payload.kind === "video" || payload.kind === "audio" || payload.kind === "image";
}

/**
 * 画布剪辑节点的页面级动作：素材入库（建节点 + 连线）、节点文档提交、打开/关闭剪辑台。
 * 剪辑台内部改的是工作副本；只有这里把文档写回 node.metadata.cut。
 */
export function useCanvasCut({ nodesRef, connectionsRef, setNodes, setConnections, createAssetPayloadNode, updateNode }: UseCanvasCutOptions) {
    const [cutDeskNodeId, setCutDeskNodeId] = useState<string | null>(null);
    const [cutAssetPickerNodeId, setCutAssetPickerNodeId] = useState<string | null>(null);
    const [inserting, setInserting] = useState(false);
    const insertingRef = useRef(false);

    const mergeNodesIntoCut = useCallback(
        (cutNodeId: string, created: CanvasNodeData[]) => {
            const assets = created.map(canvasCutAssetFromNode).filter((asset): asset is NonNullable<typeof asset> => Boolean(asset));
            if (!assets.length) return;
            updateNode(cutNodeId, (node) => {
                if (node.type !== CanvasNodeType.Cut) return node;
                let next = readCanvasCutDocument(node.metadata?.cut) ?? emptyCanvasCutDocument();
                let changed = false;
                for (const asset of assets) {
                    if (next.sources.some((source) => sameCanvasCutSource(source, asset))) continue;
                    next = upsertCanvasCutSource(next, asset);
                    next = withConnectedCanvasCutClip(next, asset);
                    changed = true;
                }
                if (!changed) return node;
                return { ...node, metadata: { ...node.metadata, cut: next } };
            });
        },
        [updateNode],
    );

    const insertCutAssets = useCallback(
        async (payloads: InsertAssetPayload[], cutNodeId: string): Promise<CanvasNodeData[]> => {
            if (insertingRef.current) return [];
            const cutNode = nodesRef.current.find((node) => node.id === cutNodeId && node.type === CanvasNodeType.Cut);
            const media = payloads.filter(isCutMediaPayload);
            if (!cutNode || !media.length) return [];
            insertingRef.current = true;
            setInserting(true);
            try {
                const created: CanvasNodeData[] = [];
                for (const payload of media) {
                    // 先用剪辑节点中心创建，拿到实际尺寸后再排到节点左侧。
                    created.push(await createAssetPayloadNode(payload, { x: cutNode.position.x, y: cutNode.position.y + cutNode.height / 2 }));
                }
                const totalHeight = created.reduce((sum, node) => sum + node.height, 0) + CUT_STACK_GAP * Math.max(0, created.length - 1);
                let cursor = cutNode.position.y + cutNode.height / 2 - totalHeight / 2;
                for (const node of created) {
                    node.position = {
                        x: cutNode.position.x - CUT_NODE_GAP - node.width,
                        y: cursor,
                    };
                    cursor += node.height + CUT_STACK_GAP;
                }
                setNodes((current) => [...current, ...created]);
                setConnections((current) => {
                    const connected = new Set(current.filter((connection) => connection.toNodeId === cutNodeId).map((connection) => connection.fromNodeId));
                    const additions: CanvasConnection[] = created.filter((node) => !connected.has(node.id)).map((node) => ({ id: `conn-${crypto.randomUUID()}`, fromNodeId: node.id, toNodeId: cutNodeId }));
                    return additions.length ? [...current, ...additions] : current;
                });
                return created;
            } finally {
                insertingRef.current = false;
                setInserting(false);
            }
        },
        [createAssetPayloadNode, nodesRef, setConnections, setNodes],
    );

    /** 把已有连线但还没登记进素材池的媒体节点补进剪辑稿（拖线连进来的路径）。 */
    const reconcileCutSources = useCallback(
        (cutNodeId: string, links = connectionsRef.current, droppedNodeIds?: ReadonlySet<string>) => {
            const node = nodesRef.current.find((item) => item.id === cutNodeId && item.type === CanvasNodeType.Cut);
            if (!node) return;
            const connected = links
                .filter((connection) => connection.toNodeId === cutNodeId)
                .map((connection) => {
                    const source = nodesRef.current.find((item) => item.id === connection.fromNodeId);
                    const asset = source ? canvasCutAssetFromNode(source) : null;
                    return asset ? { connectionId: connection.id, asset } : null;
                })
                .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
            updateNode(cutNodeId, (current) => {
                if (current.type !== CanvasNodeType.Cut) return current;
                const document = readCanvasCutDocument(current.metadata?.cut) ?? emptyCanvasCutDocument();
                const liveNodeIds = new Set(nodesRef.current.map((item) => item.id));
                const pruned = pruneCanvasCutDeletedSources(document, liveNodeIds);
                const next = reconcileConnectedCanvasCutSources(pruned, connected, droppedNodeIds);
                if (next === document) return current;
                return { ...current, metadata: { ...current.metadata, cut: next } };
            });
        },
        [connectionsRef, nodesRef, updateNode],
    );

    const commitCutDocument = useCallback(
        (cutNodeId: string, document: CanvasCutDocument) => {
            updateNode(cutNodeId, (node) => (node.type === CanvasNodeType.Cut ? { ...node, metadata: { ...node.metadata, cut: document } } : node));
        },
        [updateNode],
    );

    /** 导出成片后创建/更新右侧的视频节点，并连一条「剪辑 → 成片」的线。 */
    const attachCutOutput = useCallback(
        (cutNodeId: string, output: { resourceId: string; durationMs: number; width: number; height: number }): CanvasNodeData | null => {
            const cutNode = nodesRef.current.find((node) => node.id === cutNodeId && node.type === CanvasNodeType.Cut);
            if (!cutNode) return null;
            const document = readCanvasCutDocument(cutNode.metadata?.cut);
            const currentId = document?.output?.nodeId;
            const existing = currentId ? nodesRef.current.find((node) => node.id === currentId && node.type === CanvasNodeType.Video) : undefined;
            const now = new Date().toISOString();
            const title = `${cutNode.title || "剪辑"} · 成片`;
            if (existing) {
                const next: CanvasNodeData = {
                    ...existing,
                    title,
                    updatedAt: now,
                    metadata: {
                        ...existing.metadata,
                        content: resourceFileUrl(output.resourceId),
                        storageKey: `resource:${output.resourceId}`,
                        status: "success",
                        durationMs: output.durationMs,
                        naturalWidth: output.width,
                        naturalHeight: output.height,
                        mimeType: "video/mp4",
                    },
                };
                setNodes((current) => current.map((node) => (node.id === existing.id ? next : node)));
                return next;
            }
            const width = Math.min(720, Math.max(320, output.width || 720));
            const height = Math.round(width * ((output.height || 405) / (output.width || 720)));
            const node: CanvasNodeData = {
                id: `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                type: CanvasNodeType.Video,
                title,
                createdAt: now,
                updatedAt: now,
                position: {
                    x: cutNode.position.x + cutNode.width + CUT_NODE_GAP,
                    y: cutNode.position.y + cutNode.height / 2 - height / 2,
                },
                width,
                height,
                metadata: {
                    content: resourceFileUrl(output.resourceId),
                    storageKey: `resource:${output.resourceId}`,
                    status: "success",
                    durationMs: output.durationMs,
                    naturalWidth: output.width,
                    naturalHeight: output.height,
                    mimeType: "video/mp4",
                },
            };
            setNodes((current) => [...current, node]);
            setConnections((current) => (current.some((connection) => connection.fromNodeId === cutNodeId && connection.toNodeId === node.id) ? current : [...current, { id: `conn-${crypto.randomUUID()}`, fromNodeId: cutNodeId, toNodeId: node.id }]));
            return node;
        },
        [nodesRef, setConnections, setNodes],
    );

    const openCutDesk = useCallback(
        (node: CanvasNodeData) => {
            if (node.type !== CanvasNodeType.Cut) return;
            reconcileCutSources(node.id);
            setCutAssetPickerNodeId(null);
            setCutDeskNodeId(node.id);
        },
        [reconcileCutSources],
    );

    const closeCutDesk = useCallback(() => setCutDeskNodeId(null), []);

    const openCutMaterialPicker = useCallback((node: CanvasNodeData) => {
        if (node.type !== CanvasNodeType.Cut) return;
        setCutAssetPickerNodeId(node.id);
    }, []);

    const closeCutMaterialPicker = useCallback(() => setCutAssetPickerNodeId(null), []);

    const handleCutAssetInsert = useCallback(
        async (payloads: InsertAssetPayload[]) => {
            const cutNodeId = cutAssetPickerNodeId;
            if (!cutNodeId) return;
            try {
                const created = await insertCutAssets(payloads, cutNodeId);
                mergeNodesIntoCut(cutNodeId, created);
            } finally {
                setCutAssetPickerNodeId(null);
            }
        },
        [cutAssetPickerNodeId, insertCutAssets, mergeNodesIntoCut],
    );

    return {
        cutDeskNodeId,
        cutAssetPickerNodeId,
        inserting,
        openCutDesk,
        closeCutDesk,
        openCutMaterialPicker,
        closeCutMaterialPicker,
        handleCutAssetInsert,
        insertCutAssets,
        mergeNodesIntoCut,
        reconcileCutSources,
        commitCutDocument,
        attachCutOutput,
    };
}
