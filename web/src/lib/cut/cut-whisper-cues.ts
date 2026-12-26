import type { CutCue } from "./cut-document";

export type CutTranscriptionSegment = { start?: number | null; end?: number | null; text?: string };
export type CutTranscriptionOutput = { text?: string; duration?: number; segments?: CutTranscriptionSegment[] };

export function cutCuesFromTranscription(result: CutTranscriptionOutput, durationMs?: number, offsetMs = 0): CutCue[] {
    const rawSegments = Array.isArray(result.segments) ? result.segments : [];
    const knownDuration = Number.isFinite(durationMs) && (durationMs ?? 0) > 0 ? Math.round(durationMs!) : Number.isFinite(result.duration) && (result.duration ?? 0) > 0 ? Math.round(result.duration! * 1000) : undefined;
    const cues: CutCue[] = [];
    for (let index = 0; index < rawSegments.length; index++) {
        const segment = rawSegments[index];
        const text = (segment.text ?? "").trim();
        if (!text) continue;
        const startSec = segment.start;
        const nextStart = rawSegments[index + 1]?.start;
        const endSec = segment.end ?? nextStart ?? (knownDuration === undefined ? undefined : knownDuration / 1000);
        if (typeof startSec !== "number") continue;
        if (typeof endSec !== "number" || endSec <= startSec) continue;
        const startMs = Math.max(0, Math.round(startSec * 1000));
        const endMs = Math.min(knownDuration ?? Infinity, Math.max(startMs + 100, Math.round(endSec * 1000)));
        if (endMs <= startMs) continue;
        cues.push({ id: crypto.randomUUID(), startMs: startMs + offsetMs, endMs: endMs + offsetMs, text });
    }
    if (!cues.length && result.text?.trim()) {
        const text = result.text.trim();
        if (text) cues.push({ id: crypto.randomUUID(), startMs: offsetMs, endMs: offsetMs + (knownDuration ?? 3000), text });
    }
    return cues;
}
