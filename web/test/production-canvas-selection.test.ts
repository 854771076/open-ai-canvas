import { expect, test } from "bun:test";
import { selectedProductionText } from "../src/lib/canvas/production-selection";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";

test("自动短剧只读取选中的非空文本，不上传未选择正文或其他节点", () => {
    const nodes = [
        { id: "private", type: CanvasNodeType.Text, metadata: { content: "未选择的私有正文" } },
        { id: "a", type: CanvasNodeType.Text, metadata: { content: "  第一章  " } },
        { id: "image", type: CanvasNodeType.Image, metadata: { content: "图片地址" } },
        { id: "blank", type: CanvasNodeType.Text, metadata: { content: "  " } },
        { id: "b", type: CanvasNodeType.Text, metadata: { content: "第二章" } },
    ] as CanvasNodeData[];
    expect(selectedProductionText(nodes, new Set(["b", "image", "a", "blank"]))).toBe("第一章\n\n第二章");
    expect(selectedProductionText(nodes, new Set())).toBe("");
    expect(selectedProductionText(nodes, new Set(["image", "blank"]))).toBe("");
});
