const omitted = new Set(["previewNodeId", "depthNodeId", "normalNodeId", "updatedAt"]);
const encoder = new TextEncoder();

/** 与 Go encoding/json 的 map 键排序、HTML 转义和负零表示一致，用于核对服务端预演来源。 */
export function directorPreviewSourceJSON(value: unknown): string {
    if (value === null) return "null";
    if (typeof value === "number") {
        if (!Number.isFinite(value)) throw Error("预演工程包含无效数字");
        return Object.is(value, -0) ? "-0" : JSON.stringify(value);
    }
    if (typeof value === "string") return JSON.stringify(value.toWellFormed()).replace(/[<>&\u2028\u2029]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
    if (typeof value === "boolean") return String(value);
    if (Array.isArray(value)) return `[${value.map((item) => directorPreviewSourceJSON(item ?? null)).join(",")}]`;
    if (!value || typeof value !== "object") throw Error("预演工程包含无效字段");
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter((key) => !omitted.has(key) && record[key] !== undefined);
    // Go 按 UTF-8 字节序排列；不能使用会把数字键重排的 JSON.stringify(object)。
    const encoded = new Map(keys.map((key) => [key, encoder.encode(key)]));
    keys.sort((a, b) => {
        const left = encoded.get(a)!,
            right = encoded.get(b)!;
        for (let i = 0; i < Math.min(left.length, right.length); i++) if (left[i] !== right[i]) return left[i] - right[i];
        return left.length - right.length;
    });
    return `{${keys
        .map((key) => {
            let field = record[key];
            // 根 previs 只保留归属；实际可见内容由戏段 state 决定，不能把宿主补齐的旧副本当作人工编辑。
            if (key === "previs" && record.format === "director-desk" && record.version === 3) field = { id: (field as { id?: unknown } | undefined)?.id };
            return `${directorPreviewSourceJSON(key)}:${directorPreviewSourceJSON(field)}`;
        })
        .join(",")}}`;
}

export async function directorPreviewSourceHash(document: unknown): Promise<string> {
    if (!globalThis.crypto?.subtle) throw Error("当前页面缺少安全摘要能力，请使用 localhost 或 HTTPS 打开导演台");
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(directorPreviewSourceJSON(document)));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
