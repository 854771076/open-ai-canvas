import { parseSrt, serializeSrtEntries } from "@/lib/timeline/srt-parser";
import { CUT_FPS, type CutCue, type EpisodeCut } from "./cut-document";
import { cutLayoutWithTransitions, type CutTransition } from "./cut-transition";

export function cutCaptionTrack(cut: EpisodeCut, transitions?: CutTransition[]): CutCue[] {
    if (cut.captions) return cut.captions;
    const rows = cutLayoutWithTransitions(cut.clips, transitions);
    return rows.flatMap(({ clip, start, end }, index) => {
        if (!clip.caption.trim()) return [];
        const next = rows[index + 1];
        return [{ id: `caption-${clip.id}`, text: clip.caption, startMs: start, endMs: next?.transition ? next.start : end }];
    });
}

export function editedCueTrack(current: CutCue[], changed: CutCue[], duration: number) {
    const ids = new Set(changed.map((cue) => cue.id));
    for (const cue of changed) {
        if (!cue.text.trim()) throw new Error("请输入字幕文字");
        if (!Number.isInteger(cue.startMs) || !Number.isInteger(cue.endMs) || cue.startMs < 0 || cue.endMs <= cue.startMs || cue.endMs > duration) throw new Error(`「${cue.text.slice(0, 18)}」的起止时间须在本集范围内，结束须晚于开始`);
        if (Math.ceil((cue.startMs * CUT_FPS) / 1000) >= Math.ceil((cue.endMs * CUT_FPS) / 1000)) throw new Error("字幕时段至少需要覆盖一个工程帧");
    }
    const track = [...current.filter((cue) => !ids.has(cue.id)), ...changed].sort((left, right) => left.startMs - right.startMs);
    for (let index = 1; index < track.length; index++) {
        if (track[index].startMs < track[index - 1].endMs) throw new Error(`「${track[index - 1].text.slice(0, 12)}」与「${track[index].text.slice(0, 12)}」时间重叠，请调整起止时间`);
    }
    return track;
}

export function moveCutCue(cues: CutCue[], cue: CutCue, startMs: number, duration: number, track = cue.track) {
    return editedCueTrack(cues, [{ ...cue, startMs, endMs: startMs + cue.endMs - cue.startMs, track }], duration);
}

export function importCutSrt(source: string, current: CutCue[], duration: number) {
    const text = source.trim();
    const entries = parseSrt(text);
    if (!entries.length || entries.length !== text.split(/\r?\n\s*\r?\n/).length) throw new Error("无法读取完整 SRT，请检查序号、时间码与字幕文本");
    return editedCueTrack(
        current,
        entries.map(({ startMs, endMs, text }) => ({ id: crypto.randomUUID(), startMs, endMs, text })),
        duration,
    );
}

export function cutSrt(cues: CutCue[], duration: number) {
    return serializeSrtEntries(cues.filter((cue) => cue.startMs < duration).map((cue, index) => ({ ...cue, index: index + 1, endMs: Math.min(cue.endMs, duration) })));
}

export function cutCueCaptionText(cue: CutCue | undefined, bilingual = false) {
    if (!cue) return "";
    const translation = bilingual ? cue.translation?.trim() || "" : "";
    return translation ? `${cue.text}\n${translation}` : cue.text;
}

export type CutCaptionFrameSpan = { text: string; frames: number; cue?: CutCue };

export function cutCaptionFrameSpans(cues: CutCue[], duration: number, bilingual = false) {
    const spans: CutCaptionFrameSpan[] = [];
    const last = Math.ceil((duration * CUT_FPS) / 1000);
    let cursor = 0;
    for (const cue of cues) {
        // 已保存的重叠字幕与预览一样优先显示前一条，不能重复输出同一帧。
        const start = Math.max(cursor, Math.ceil((cue.startMs * CUT_FPS) / 1000));
        if (start >= last) break;
        const end = Math.min(last, Math.ceil((cue.endMs * CUT_FPS) / 1000));
        if (end <= start) continue;
        if (start > cursor) spans.push({ text: "", frames: start - cursor });
        spans.push({ text: cutCueCaptionText(cue, bilingual), frames: end - start, cue });
        cursor = end;
    }
    if (cursor < last) spans.push({ text: "", frames: last - cursor });
    return spans;
}

export function cutCaptionFrames(cues: CutCue[], duration: number, bilingual = false) {
    return cutCaptionFrameSpans(cues, duration, bilingual).map(({ text, frames }) => ({ text, frames }));
}
