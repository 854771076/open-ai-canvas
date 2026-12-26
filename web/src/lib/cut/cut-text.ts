import { cutCaptionFontScale, cutCaptionStyleWithScale, CUT_CAPTION_FONT_SCALE_MAX, CUT_CAPTION_FONT_SCALE_MIN, DEFAULT_CUT_CAPTION_STYLE, type CutCaptionStyle } from "./cut-caption";

export type CutTextLayer = {
    id: string;
    text: string;
    startMs: number;
    endMs: number;
    styleId: string;
    track?: number;
    /** 文字块中心在画面中的归一化位置（0~1）。 */
    x?: number;
    y?: number;
    /** 相对预设字号的倍率。 */
    fontScale?: number;
};

export const CUT_TEXT_FONT_SCALE_MIN = CUT_CAPTION_FONT_SCALE_MIN;
export const CUT_TEXT_FONT_SCALE_MAX = CUT_CAPTION_FONT_SCALE_MAX;

export const DEFAULT_CUT_TEXT_STYLE: CutCaptionStyle = {
    ...DEFAULT_CUT_CAPTION_STYLE,
    id: "text-default",
    label: "默认样式",
    fontSizeRatio: 1 / 13,
    bottom: 0.55,
    group: "basic",
};

export const CUT_TEXT_PRESETS: CutCaptionStyle[] = [
    DEFAULT_CUT_TEXT_STYLE,
    { ...DEFAULT_CUT_TEXT_STYLE, id: "text-highlight", label: "重点高亮", color: "#c7f464", group: "basic" },
    { ...DEFAULT_CUT_TEXT_STYLE, id: "text-product", label: "产品标语", color: "#111111", strokeColor: "#ffffff", strokeWidth: 1 / 5, fontWeight: 700, group: "basic" },
    { ...DEFAULT_CUT_TEXT_STYLE, id: "text-movie", label: "电影片名", color: "#f7edcf", strokeColor: "#1c1305", strokeWidth: 1 / 4, fontSizeRatio: 1 / 10, fontWeight: 700, bottom: 0.46, group: "film" },
    { ...DEFAULT_CUT_TEXT_STYLE, id: "text-ancient", label: "古风片名", color: "#efe4c8", strokeColor: "#2a1c0d", strokeWidth: 1 / 5, fontSizeRatio: 1 / 11, fontWeight: 500, bottom: 0.42, group: "film" },
    { ...DEFAULT_CUT_TEXT_STYLE, id: "text-chapter", label: "章节字卡", color: "#ffffff", strokeColor: "#3f3f46", fontSizeRatio: 1 / 12, fontWeight: 700, bottom: 0.48, group: "film" },
    { ...DEFAULT_CUT_TEXT_STYLE, id: "text-timeplace", label: "时间地点", color: "#e2e8f0", strokeColor: "#0f172a", fontSizeRatio: 1 / 16, fontWeight: 500, bottom: 0.6, group: "film" },
    { ...DEFAULT_CUT_TEXT_STYLE, id: "text-handwriting", label: "手写批注", color: "#fff7d6", strokeColor: "#5b3a00", fontSizeRatio: 1 / 14, fontWeight: 500, bottom: 0.5, group: "film" },
];

export function cutTextStyleById(id?: string) {
    return CUT_TEXT_PRESETS.find((style) => style.id === id) ?? DEFAULT_CUT_TEXT_STYLE;
}

export function cutTextFontScale(fontScale?: number) {
    return cutCaptionFontScale(fontScale);
}

export function cutTextLayerStyle(layer: Pick<CutTextLayer, "styleId" | "fontScale">) {
    const style = cutTextStyleById(layer.styleId);
    return cutCaptionStyleWithScale(style, layer.fontScale);
}

export function activeCutTexts(texts: CutTextLayer[] | undefined, position: number) {
    return (texts ?? []).filter((layer) => layer.text.trim() && layer.startMs <= position && position < layer.endMs);
}
