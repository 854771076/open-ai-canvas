import type { CutClip } from "./cut-document";

export type SilenceRange = [number, number];

export type SilenceOptions = {
    windowMs?: number;
    threshold?: number;
    minSilenceMs?: number;
    paddingMs?: number;
};

/** 用 RMS 能量找静音区间（毫秒，相对传入 samples 的起点）。 */
export function findSilenceRanges(samples: Float32Array, sampleRate: number, options: SilenceOptions = {}): SilenceRange[] {
    const windowMs = options.windowMs ?? 40;
    const threshold = options.threshold ?? 0.02;
    const minSilenceMs = options.minSilenceMs ?? 500;
    const paddingMs = options.paddingMs ?? 50;
    if (!samples.length || !(sampleRate > 0)) return [];
    const windowSamples = Math.max(1, Math.round((sampleRate * windowMs) / 1000));
    const ranges: SilenceRange[] = [];
    let silentStart = -1;
    let index = 0;
    for (; index < samples.length; index += windowSamples) {
        const end = Math.min(samples.length, index + windowSamples);
        let sum = 0;
        for (let position = index; position < end; position++) sum += samples[position] * samples[position];
        const rms = Math.sqrt(sum / Math.max(1, end - index));
        const silent = rms < threshold;
        if (silent && silentStart < 0) silentStart = index;
        if (!silent && silentStart >= 0) {
            pushSilenceRange(ranges, silentStart, index, sampleRate, minSilenceMs, paddingMs);
            silentStart = -1;
        }
    }
    if (silentStart >= 0) pushSilenceRange(ranges, silentStart, samples.length, sampleRate, minSilenceMs, paddingMs);
    return ranges;
}

function pushSilenceRange(ranges: SilenceRange[], startSample: number, endSample: number, sampleRate: number, minSilenceMs: number, paddingMs: number) {
    const startMs = (startSample / sampleRate) * 1000;
    const endMs = (endSample / sampleRate) * 1000;
    if (endMs - startMs < minSilenceMs) return;
    const paddedStart = startMs + paddingMs;
    const paddedEnd = endMs - paddingMs;
    if (paddedEnd - paddedStart >= Math.max(100, minSilenceMs / 3)) ranges.push([Math.round(paddedStart), Math.round(paddedEnd)]);
}

/** 按静音区间把片段拆成保留区间；源时间单位是毫秒。 */
export function cutClipAroundSilences(clip: CutClip, silences: SilenceRange[], newId: () => string, minRetainedMs = 200): CutClip[] {
    const inside = silences
        .map(([start, end]) => [Math.max(clip.inMs, start), Math.min(clip.outMs, end)] as SilenceRange)
        .filter(([start, end]) => end > start)
        .sort((left, right) => left[0] - right[0]);
    const retained: SilenceRange[] = [];
    let cursor = clip.inMs;
    for (const [start, end] of inside) {
        if (start > cursor) retained.push([cursor, Math.min(start, clip.outMs)]);
        cursor = Math.max(cursor, end);
    }
    if (cursor < clip.outMs) retained.push([cursor, clip.outMs]);
    const ranges = retained.filter(([start, end]) => end - start >= Math.min(minRetainedMs, clipDurationSafe(clip)));
    if (!ranges.length) return [];
    return ranges.map(([inMs, outMs], index) => ({ ...clip, id: index === 0 ? clip.id : newId(), inMs, outMs }));
}

function clipDurationSafe(clip: CutClip) {
    return Math.max(1, clip.outMs - clip.inMs);
}
