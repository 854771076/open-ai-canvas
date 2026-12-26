export type CutWhisperOptions = {
    vocabSize: number;
    bos: number;
    eos: number;
    noTimestamps: number;
    suppress: number[];
    beginSuppress: number[];
    timestampBegin: number;
    maxInitialTimestamp: number | null;
};

/** 固定发布模型的生成参数，以随包模型摘要对应的配置为准。 */
export function cutWhisperOptions(
    config: { vocab_size: number; decoder_start_token_id: number; eos_token_id: number },
    generation: { no_timestamps_token_id: number; suppress_tokens: number[]; begin_suppress_tokens: number[]; max_initial_timestamp_index?: number | null },
) {
    return {
        vocabSize: config.vocab_size,
        bos: config.decoder_start_token_id,
        eos: config.eos_token_id,
        noTimestamps: generation.no_timestamps_token_id,
        suppress: generation.suppress_tokens,
        beginSuppress: generation.begin_suppress_tokens,
        timestampBegin: generation.no_timestamps_token_id + 1,
        maxInitialTimestamp: generation.max_initial_timestamp_index ?? null,
    } satisfies CutWhisperOptions;
}

/** 保留双语时间区间的配对、初始上限和整体时间戳概率；单向贪心不能代替这一步。 */
export function chooseCutWhisperToken(logits: Float32Array, options: CutWhisperOptions, ids: number[], from: number) {
    const valid = (token: number) => token >= 0 && token < options.vocabSize && Number.isFinite(logits[token]);
    const seq = ids.slice(1);
    for (const token of [...options.suppress.filter((token) => token < options.timestampBegin), options.noTimestamps]) if (valid(token)) logits[token] = -Infinity;
    if (seq.length === 0 && valid(options.timestampBegin)) {
        logits.fill(-Infinity);
        logits[options.timestampBegin] = 0;
        return options.timestampBegin;
    }
    if (seq.length === 1) for (const token of options.beginSuppress) if (valid(token)) logits[token] = -Infinity;
    // 与随包模型生成配置对应的 Whisper 规则：成对时间戳，末尾可先关闭区间再结束。
    const previous = seq.at(-1);
    const before = seq.at(-2);
    const timestamp = (token: number | undefined) => token !== undefined && token >= options.timestampBegin;
    if (timestamp(previous)) {
        if (seq.length < 2 || timestamp(before)) for (let token = options.timestampBegin; token < options.vocabSize; token++) logits[token] = -Infinity;
        else for (let token = 0; token < options.eos; token++) logits[token] = -Infinity;
    }
    if (seq.length <= 1 && options.maxInitialTimestamp !== null) {
        const limit = Math.min(options.vocabSize, options.timestampBegin + options.maxInitialTimestamp + 1);
        for (let token = limit; token < options.vocabSize; token++) logits[token] = -Infinity;
    }
    // 使用 log-softmax 的时间戳概率和决定是否进入时间戳分支，不能让正文概率参与该比较。
    let peak = -Infinity;
    for (const value of logits) peak = Math.max(peak, value);
    if (Number.isFinite(peak)) {
        let sum = 0,
            timestampLogit = -Infinity,
            textLogit = -Infinity;
        for (let token = 0; token < options.vocabSize; token++) if (valid(token)) sum += Math.exp(logits[token] - peak);
        for (let token = 0; token < options.timestampBegin; token++) if (valid(token)) textLogit = Math.max(textLogit, logits[token]);
        for (let token = options.timestampBegin; token < options.vocabSize; token++) if (valid(token)) timestampLogit = Math.max(timestampLogit, logits[token]);
        const norm = Math.log(sum);
        if (timestampLogit - norm > textLogit - norm) logits.fill(-Infinity, 0, options.timestampBegin);
    }
    let best = options.eos,
        score = -Infinity;
    for (let token = 0; token < options.vocabSize; token++) {
        if (!valid(token) || (token !== options.eos && token <= from && token >= options.timestampBegin)) continue;
        if (logits[token] > score) {
            score = logits[token];
            best = token;
        }
    }
    return best;
}
