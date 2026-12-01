import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

export function selectedProductionText(nodes: CanvasNodeData[], selectedIds: ReadonlySet<string>) {
    // 生产只读取显式选择的文本，保留节点顺序，不隐式上传其他画布内容。
    return nodes
        .filter((node) => selectedIds.has(node.id) && node.type === CanvasNodeType.Text)
        .map((node) => node.metadata?.content?.trim() || "")
        .filter(Boolean)
        .join("\n\n");
}
