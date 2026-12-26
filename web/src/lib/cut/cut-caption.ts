type CutCaptionContext = Pick<CanvasRenderingContext2D, "font" | "measureText">;

function textLines(context: Pick<CanvasRenderingContext2D, "measureText">, text: string, maxWidth: number) {
    const lines: string[] = [];
    for (const paragraph of text.split("\n")) {
        let line = "";
        for (const char of paragraph) {
            if (line && context.measureText(line + char).width > maxWidth) {
                lines.push(line);
                line = "";
            }
            line += char;
        }
        lines.push(line);
    }
    return lines;
}

export function paintCutTitleCard(canvas: HTMLCanvasElement, text: string, durationMs = 0) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法绘制黑底字卡");
    const { width, height } = canvas;
    context.fillStyle = "black";
    context.fillRect(0, 0, width, height);
    const fontSize = Math.round(Math.min(width, height) / 16);
    context.font = `600 ${fontSize}px system-ui, sans-serif`;
    context.fillStyle = "white";
    context.textAlign = "center";
    context.textBaseline = "middle";
    const lines = textLines(context, text, width * 0.82);
    lines.forEach((line, index) => context.fillText(line, width / 2, height / 2 + (index - (lines.length - 1) / 2) * fontSize * 1.4));
}

export type CutCaptionPlacement = { x?: number; y?: number };

export type CutCaptionBox = {
    left: number;
    top: number;
    width: number;
    height: number;
    centerX: number;
    centerY: number;
    fontSize: number;
    lineHeight: number;
    lines: string[];
};

function clampCaptionCenter(value: number) {
    return Math.max(0, Math.min(1, value));
}

/** 计算文字块的几何尺寸；不传 placement 时沿用字幕预设的底部布局。 */
export function cutCaptionBox(context: CutCaptionContext, text: string, style: CutCaptionStyle, width: number, height: number, placement?: CutCaptionPlacement): CutCaptionBox | null {
    if (!text.trim()) return null;
    const fontSize = Math.max(1, Math.round(Math.min(width, height) * style.fontSizeRatio));
    context.font = `${style.fontWeight} ${fontSize}px system-ui, sans-serif`;
    const lines = textLines(context, text, width * 0.88);
    const lineHeight = fontSize * 1.3;
    const ascent = fontSize * 0.8;
    const descent = fontSize * 0.25;
    const stroke = Math.max(0, fontSize * style.strokeWidth);
    const textWidth = lines.reduce((widest, line) => Math.max(widest, context.measureText(line).width), 0);
    const boxWidth = textWidth + stroke;
    const boxHeight = (lines.length - 1) * lineHeight + ascent + descent + stroke;
    const centerX = width * clampCaptionCenter(placement?.x ?? 0.5);
    const centerY = placement?.y === undefined ? height * style.bottom - ((lines.length - 1) * lineHeight) / 2 - (ascent - descent) / 2 : height * clampCaptionCenter(placement.y);
    return {
        left: centerX - boxWidth / 2,
        top: centerY - boxHeight / 2,
        width: boxWidth,
        height: boxHeight,
        centerX,
        centerY,
        fontSize,
        lineHeight,
        lines,
    };
}

export function paintCutCaption(canvas: HTMLCanvasElement, text: string, style: CutCaptionStyle = DEFAULT_CUT_CAPTION_STYLE, placement?: CutCaptionPlacement) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法绘制字幕");
    const { width, height } = canvas;
    context.clearRect(0, 0, width, height);
    const box = cutCaptionBox(context, text, style, width, height, placement);
    if (!box) return;
    context.textAlign = "center";
    context.lineJoin = "round";
    const stroke = Math.max(0, box.fontSize * style.strokeWidth);
    context.lineWidth = stroke;
    context.strokeStyle = style.strokeColor;
    context.fillStyle = style.color;
    const firstBaseline = box.top + stroke / 2 + box.fontSize * 0.8;
    box.lines.forEach((line, index) => {
        const baseline = firstBaseline + index * box.lineHeight;
        if (stroke > 0) context.strokeText(line, box.centerX, baseline);
        context.fillText(line, box.centerX, baseline);
    });
}
export type CutCaptionStyle = {
    id: string;
    label: string;
    color: string;
    strokeColor: string;
    /** 描边宽度相对字号的比例。 */
    strokeWidth: number;
    /** 字号相对画面短边的比例。 */
    fontSizeRatio: number;
    fontWeight: number;
    /** 最后一行文字基线距画面顶部的比例。 */
    bottom: number;
    /** 预设分类（文字预设用）。 */
    group?: "basic" | "film" | "life";
};

export const DEFAULT_CUT_CAPTION_STYLE: CutCaptionStyle = {
    id: "default",
    label: "默认样式",
    color: "#ffffff",
    strokeColor: "#161616",
    strokeWidth: 1 / 9,
    fontSizeRatio: 1 / 24,
    fontWeight: 600,
    bottom: 0.89,
};

export const CUT_CAPTION_FONT_SCALE_MIN = 0.25;
export const CUT_CAPTION_FONT_SCALE_MAX = 4;

export function cutCaptionFontScale(fontScale?: number) {
    return Math.max(CUT_CAPTION_FONT_SCALE_MIN, Math.min(CUT_CAPTION_FONT_SCALE_MAX, fontScale ?? 1));
}

export function cutCaptionStyleWithScale(style: CutCaptionStyle | undefined, fontScale?: number) {
    const base = style ?? DEFAULT_CUT_CAPTION_STYLE;
    const scale = cutCaptionFontScale(fontScale);
    return scale === 1 ? base : { ...base, fontSizeRatio: base.fontSizeRatio * scale };
}

export const CUT_CAPTION_STYLES: CutCaptionStyle[] = [
    { ...DEFAULT_CUT_CAPTION_STYLE, group: "basic" },
    { ...DEFAULT_CUT_CAPTION_STYLE, id: "highlight", label: "重点高亮", color: "#ffd54a", group: "basic" },
    { ...DEFAULT_CUT_CAPTION_STYLE, id: "ecommerce", label: "电商广告", color: "#ffffff", strokeColor: "#b91c1c", strokeWidth: 1 / 6, fontWeight: 700, group: "life" },
    { ...DEFAULT_CUT_CAPTION_STYLE, id: "seeding", label: "好物种草", color: "#111111", strokeColor: "#ffffff", strokeWidth: 1 / 5, fontWeight: 700, group: "life" },
    { ...DEFAULT_CUT_CAPTION_STYLE, id: "movie", label: "大师电影", color: "#f5f1e8", strokeColor: "#0b0b0b", fontSizeRatio: 1 / 26, fontWeight: 500, group: "film" },
    { ...DEFAULT_CUT_CAPTION_STYLE, id: "title", label: "电影片名", color: "#f8e7b0", strokeColor: "#1c1305", strokeWidth: 1 / 5, fontSizeRatio: 1 / 18, fontWeight: 700, group: "film" },
    { ...DEFAULT_CUT_CAPTION_STYLE, id: "ancient", label: "古风片名", color: "#efe4c8", strokeColor: "#2a1c0d", strokeWidth: 1 / 5, fontSizeRatio: 1 / 17, fontWeight: 500, group: "film" },
    { ...DEFAULT_CUT_CAPTION_STYLE, id: "chapter", label: "章节字卡", color: "#ffffff", strokeColor: "#3f3f46", fontSizeRatio: 1 / 15, fontWeight: 700, group: "film" },
    { ...DEFAULT_CUT_CAPTION_STYLE, id: "timeplace", label: "时间地点", color: "#e2e8f0", strokeColor: "#0f172a", fontSizeRatio: 1 / 21, fontWeight: 500, group: "film" },
    { ...DEFAULT_CUT_CAPTION_STYLE, id: "handwriting", label: "手写批注", color: "#fff7d6", strokeColor: "#5b3a00", fontSizeRatio: 1 / 19, fontWeight: 500, group: "film" },
];

export function cutCaptionStyleById(id?: string) {
    return CUT_CAPTION_STYLES.find((style) => style.id === id) ?? DEFAULT_CUT_CAPTION_STYLE;
}

export type CutCaptionStyleOverride = Partial<Pick<CutCaptionStyle, "fontSizeRatio" | "bottom">>;

export function cutCaptionStyleWithOverride(id?: string, override?: CutCaptionStyleOverride | null): CutCaptionStyle {
    return override ? { ...cutCaptionStyleById(id), ...override } : cutCaptionStyleById(id);
}

export function cutCaptionStyleForCanvas(id?: string, fontScale?: number, override?: CutCaptionStyleOverride | null): CutCaptionStyle {
    return cutCaptionStyleWithScale(cutCaptionStyleWithOverride(id, override), fontScale);
}
