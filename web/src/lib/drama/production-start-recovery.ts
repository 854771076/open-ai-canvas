import type { ProductionStartReceipt } from "@/services/api/production";

function receiptKey(userId: string) {
    return `pixelshort:production-start:${encodeURIComponent(userId)}`;
}

export function readProductionStartReceipt(userId: string | undefined): ProductionStartReceipt | undefined {
    if (!userId) return;
    try {
        const value: unknown = JSON.parse(window.sessionStorage.getItem(receiptKey(userId)) || "null");
        if (!value || typeof value !== "object") return;
        const receipt = value as Partial<ProductionStartReceipt>;
        if ([receipt.previewId, receipt.digest, receipt.idempotencyKey].every((item) => typeof item === "string" && item.length > 0 && item.length <= 200)) {
            return { previewId: receipt.previewId!, digest: receipt.digest!, idempotencyKey: receipt.idempotencyKey! };
        }
    } catch {
        /* 浏览器禁用存储时仍可查看页面；开工前保存失败会阻止提交。 */
    }
}

export function saveProductionStartReceipt(userId: string, receipt: ProductionStartReceipt) {
    // 只保存核对原请求所需的三个标识，不保存正文、模型密钥或 Token。
    window.sessionStorage.setItem(receiptKey(userId), JSON.stringify({ previewId: receipt.previewId, digest: receipt.digest, idempotencyKey: receipt.idempotencyKey }));
}

export function clearProductionStartReceipt(userId: string) {
    window.sessionStorage.removeItem(receiptKey(userId));
}
