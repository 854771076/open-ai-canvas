type TokenSpec = { id: Record<string, number>; merges: Map<string, number>; bytes: Map<number, number>; decoded: Map<number, Uint8Array> };
let cached: TokenSpec | undefined;

// 英文字节编码与 GPT-2 相同，将每个 Unicode 码点映射到可逆的单字节字符。
function byteAlphabet() {
    // 与 GPT-2 一致：数组下标就是字节值，未直接出现的字节按升序从 U+0100 开始顺延编号。
    const bytes: string[] = new Array(256);
    for (let value = 33; value <= 126; value++) bytes[value] = String.fromCharCode(value);
    for (let value = 161; value <= 172; value++) bytes[value] = String.fromCharCode(value);
    for (let value = 174; value <= 255; value++) bytes[value] = String.fromCharCode(value);
    let extra = 0;
    for (let value = 0; value < 256; value++) if (!bytes[value]) bytes[value] = String.fromCharCode(256 + extra++);
    return bytes;
}

export async function readCutWhisperTokenizer(buffer: ArrayBuffer, reuse = true): Promise<TokenSpec> {
    if (cached && reuse) return cached;
    const json = JSON.parse(new TextDecoder().decode(buffer)) as { model: { vocab: Record<string, number>; merges: Array<string | [string, string]> }; added_tokens?: { id: number; content: string }[] };
    if (!json.model?.vocab || !Array.isArray(json.model.merges) || Object.keys(json.model.vocab).length < 50000) throw new Error("识别模型的词表格式不受支持");
    const bytes = new Map(byteAlphabet().map((token, index) => [token.codePointAt(0)!, index]));
    const merges = new Map(json.model.merges.map((entry, index) => [Array.isArray(entry) ? entry.join(" ") : entry, index]));
    const id: Record<string, number> = { ...json.model.vocab };
    const decoded = new Map<number, Uint8Array>();
    for (const [token, tokenId] of Object.entries(json.model.vocab)) {
        const encoded = Array.from(token, (char) => bytes.get(char.codePointAt(0)!));
        if (encoded.every((value): value is number => value !== undefined)) decoded.set(tokenId, new Uint8Array(encoded));
    }
    for (const token of json.added_tokens ?? []) id[token.content] = token.id;
    cached = { id, merges, bytes, decoded };
    return cached;
}

/** 英文 GPT-2 预分词与 BPE；只在词表内合并，不能按空格切词后直接查表。 */
export function encodeCutWhisper(text: string, tokenizer: TokenSpec): number[] {
    const output: number[] = [];
    const normalized = text
        .replace(/[\u2019\u2018]/g, "'")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
    if (!normalized) return output;
    const encoder = new TextEncoder();
    const pattern = /'(?:s|t|re|ve|m|ll|d)| ?[a-z]+| ?\d+| ?[^\x00-\x7f]|[^\s\w]+/g;
    for (const [word] of normalized.matchAll(pattern)) {
        const chars = Array.from(encoder.encode(word), (byte) => String.fromCharCode(byteAlphabet()[byte]!.codePointAt(0)!));
        while (chars.length > 1) {
            let first = Infinity;
            let at = -1;
            for (let index = 1; index < chars.length; index++) {
                const rank = tokenizer.merges.get(`${chars[index - 1]} ${chars[index]}`);
                if (rank !== undefined && rank < first) {
                    first = rank;
                    at = index;
                }
            }
            if (at < 0) break;
            chars.splice(at - 1, 2, chars[at - 1] + chars[at]);
        }
        for (const char of chars) {
            const id = tokenizer.id[char] as number | undefined;
            if (id === undefined) throw new Error(`识别模型无法编码词表中的符号：${word}`);
            output.push(id);
        }
    }
    return output;
}

/** 将原生 BPE 的字节 token 按完整 UTF-8 字符解码，不把时间戳或保留 token 混进字幕。 */
export function decodeCutWhisperTokens(tokens: number[], tokenizer: TokenSpec) {
    const bytes = new Uint8Array(tokens.flatMap((token) => Array.from(tokenizer.decoded.get(token) ?? [])));
    return new TextDecoder("utf-8").decode(bytes);
}
