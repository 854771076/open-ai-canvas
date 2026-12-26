/** 本地镜头切换检测：只保留阈值以上的差异点，再按间距挑出候选切点。 */
export function smartSplitTimes(times: number[], diffs: number[], options: { minGapMs?: number; stdFactor?: number; floor?: number; maxPoints?: number } = {}) {
    if (times.length !== diffs.length || times.length < 3) return [];
    const minGapMs = options.minGapMs ?? 600;
    const stdFactor = options.stdFactor ?? 0.5;
    const floor = options.floor ?? 0.05;
    const maxPoints = options.maxPoints ?? 8;
    const values = diffs.slice(1, -1);
    if (!values.length) return [];
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
    const threshold = Math.max(floor, mean + Math.sqrt(variance) * stdFactor);
    const candidates = times
        .slice(1, -1)
        .map((timeMs, index) => ({ timeMs, diff: diffs[index + 1] }))
        .filter((candidate) => candidate.diff >= threshold)
        .sort((left, right) => right.diff - left.diff);
    const chosen: number[] = [];
    for (const candidate of candidates) {
        if (chosen.length >= maxPoints) break;
        if (chosen.some((time) => Math.abs(time - candidate.timeMs) < minGapMs)) continue;
        chosen.push(candidate.timeMs);
    }
    return chosen.sort((left, right) => left - right);
}

/** 读取低分辨率像素签名后的相邻帧差异（0..1）。 */
export function sceneSignatureDifference(left: ArrayLike<number>, right: ArrayLike<number>) {
    const length = Math.min(left.length, right.length);
    if (!length) return 0;
    let sum = 0;
    for (let index = 0; index < length; index++) sum += Math.abs(left[index] - right[index]);
    return sum / length / 255;
}
