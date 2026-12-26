import { clipDuration, cutLayout, MIN_CUT_MS, type CutClip } from "./cut-document";

export type CutTransitionKind = "dissolve" | "fadeblack" | "fadewhite" | "push" | "wipeleft" | "wiperight";

export type CutTransition = {
    beforeClipId: string;
    afterClipId: string;
    kind: CutTransitionKind;
    durationMs: number;
};

export const CUT_TRANSITION_PRESETS: ReadonlyArray<{ kind: CutTransitionKind; label: string }> = [
    { kind: "dissolve", label: "叠化" },
    { kind: "fadeblack", label: "闪黑" },
    { kind: "fadewhite", label: "闪白" },
    { kind: "push", label: "推近" },
    { kind: "wipeleft", label: "向左擦除" },
    { kind: "wiperight", label: "向右擦除" },
];

/** FFmpeg xfade 的转场名。预览与导出共用这一张表。 */
export const CUT_TRANSITION_FFMPEG: Record<CutTransitionKind, string> = {
    dissolve: "fade",
    fadeblack: "fadeblack",
    fadewhite: "fadewhite",
    push: "slideleft",
    wipeleft: "wipeleft",
    wiperight: "wiperight",
};

export type CutTransitionLayoutRow = {
    clip: CutClip;
    start: number;
    end: number;
    /** 进入本片段时的转场（来自上一片段的交界）。 */
    transition?: CutTransition;
};

export function cutTransitionLabel(kind: CutTransitionKind | undefined) {
    return CUT_TRANSITION_PRESETS.find((preset) => preset.kind === kind)?.label ?? "无";
}

/** 片段改动后，只保留仍相邻、仍有效且时长不超过两段一半的转场。 */
export function normalizeCutTransitions(clips: CutClip[], transitions: CutTransition[] | undefined): CutTransition[] | undefined {
    if (!transitions?.length) return transitions;
    if (clips.some((clip) => clip.startMs !== undefined || (clip.track ?? 0) !== 0)) return undefined;
    const layout = cutLayout(clips);
    if (layout.some((row, index) => index > 0 && (row.start <= layout[index - 1].start || row.start < layout[index - 1].end))) return undefined;
    const normalized: CutTransition[] = [];
    for (const transition of transitions) {
        const index = clips.findIndex((clip) => clip.id === transition.afterClipId);
        const before = clips[index - 1];
        const after = clips[index];
        if (index <= 0 || !before || !after || before.id !== transition.beforeClipId) continue;
        if ((after.gapBeforeMs ?? 0) > 0) continue;
        if (!CUT_TRANSITION_PRESETS.some((preset) => preset.kind === transition.kind)) continue;
        const durationMs = Math.min(transition.durationMs, Math.floor(clipDuration(before) / 2), Math.floor(clipDuration(after) / 2));
        if (!Number.isFinite(durationMs) || durationMs < MIN_CUT_MS) continue;
        normalized.push({ ...transition, durationMs });
    }
    return normalized.length ? normalized : undefined;
}

/**
 * 带转场的布局：转场用相邻片段重叠来表现，总时长 = 片段时长之和 − 转场时长之和。
 * 下一片段的 start 提前，字幕/配乐等绝对时间由调用方随转场增删一起平移。
 */
export function cutLayoutWithTransitions(clips: CutClip[], transitions?: CutTransition[]): CutTransitionLayoutRow[] {
    if (clips.some((clip) => clip.startMs !== undefined)) return cutLayout(clips).map((row) => ({ ...row, transition: undefined }));
    let cursor = 0;
    return clips.map((clip, index) => {
        const before = index > 0 ? clips[index - 1] : undefined;
        const wanted = transitions?.find((transition) => transition.afterClipId === clip.id && transition.beforeClipId === before?.id);
        const gapBeforeMs = Math.max(0, clip.gapBeforeMs ?? 0);
        const durationMs = wanted && before && !gapBeforeMs ? Math.min(wanted.durationMs, Math.floor(clipDuration(before) / 2), Math.floor(clipDuration(clip) / 2)) : 0;
        const transition = wanted && durationMs >= MIN_CUT_MS ? { ...wanted, durationMs } : undefined;
        const start = Math.max(0, cursor + gapBeforeMs - (transition?.durationMs ?? 0));
        const end = start + clipDuration(clip);
        cursor = end;
        return { clip, start, end, transition };
    });
}
