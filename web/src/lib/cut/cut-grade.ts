import type { CanvasColorGrade } from "@/lib/canvas/canvas-color-grade";

export type CutGradePreset = { id: string; label: string; grade: CanvasColorGrade; /** 参考项目官方预设缩略图（已做色调，卡片不叠 CSS grade）。 */ image?: string };

export const NEUTRAL_CUT_GRADE: CanvasColorGrade = { brightness: 100, contrast: 100, saturate: 100, hueRotate: 0 };

export const CUT_GRADE_PRESETS: CutGradePreset[] = [
    { id: "original", label: "原片", grade: NEUTRAL_CUT_GRADE },
    { id: "style-01", label: "古希腊罗马", image: "/cut/reference/grades/style-01.webp", grade: { brightness: 100, contrast: 100, saturate: 87, hueRotate: 3 } },
    { id: "style-02", label: "韩式宫廷", image: "/cut/reference/grades/style-02.webp", grade: { brightness: 85, contrast: 101, saturate: 72, hueRotate: 3 } },
    { id: "style-03", label: "30年代好莱坞", image: "/cut/reference/grades/style-03.webp", grade: { brightness: 83, contrast: 98, saturate: 73, hueRotate: 4 } },
    { id: "style-04", label: "赫本风", image: "/cut/reference/grades/style-04.webp", grade: { brightness: 90, contrast: 106, saturate: 70, hueRotate: 1 } },
    { id: "style-05", label: "复古街头", image: "/cut/reference/grades/style-05.webp", grade: { brightness: 98, contrast: 111, saturate: 59, hueRotate: 1 } },
    { id: "style-06", label: "怀旧摩登", image: "/cut/reference/grades/style-06.webp", grade: { brightness: 90, contrast: 103, saturate: 74, hueRotate: 4 } },
    { id: "style-07", label: "Y2K千禧风", image: "/cut/reference/grades/style-07.webp", grade: { brightness: 101, contrast: 106, saturate: 77, hueRotate: 2 } },
    { id: "style-08", label: "现代极简", image: "/cut/reference/grades/style-08.webp", grade: { brightness: 110, contrast: 117, saturate: 55, hueRotate: 0 } },
    { id: "style-09", label: "近未来", image: "/cut/reference/grades/style-09.webp", grade: { brightness: 93, contrast: 105, saturate: 85, hueRotate: -5 } },
    { id: "style-10", label: "欧洲宫廷", image: "/cut/reference/grades/style-10.webp", grade: { brightness: 87, contrast: 99, saturate: 72, hueRotate: 3 } },
    { id: "color-01", label: "墨绿暗调", image: "/cut/reference/grades/color-01.webp", grade: { brightness: 84, contrast: 97, saturate: 76, hueRotate: 1 } },
    { id: "color-02", label: "深夜冷蓝", image: "/cut/reference/grades/color-02.webp", grade: { brightness: 78, contrast: 91, saturate: 65, hueRotate: -2 } },
    { id: "color-03", label: "月光蓝", image: "/cut/reference/grades/color-03.webp", grade: { brightness: 85, contrast: 97, saturate: 118, hueRotate: -11 } },
    { id: "color-04", label: "麦田金", image: "/cut/reference/grades/color-04.webp", grade: { brightness: 96, contrast: 96, saturate: 114, hueRotate: 9 } },
    { id: "color-05", label: "沙丘橙", image: "/cut/reference/grades/color-05.webp", grade: { brightness: 91, contrast: 98, saturate: 155, hueRotate: 17 } },
    { id: "color-06", label: "暗夜红", image: "/cut/reference/grades/color-06.webp", grade: { brightness: 78, contrast: 88, saturate: 77, hueRotate: 4 } },
    { id: "color-07", label: "粉紫黄昏", image: "/cut/reference/grades/color-07.webp", grade: { brightness: 89, contrast: 97, saturate: 69, hueRotate: 0 } },
    { id: "color-08", label: "复古暖棕", image: "/cut/reference/grades/color-08.webp", grade: { brightness: 103, contrast: 108, saturate: 84, hueRotate: 6 } },
    { id: "color-09", label: "经典黑白", image: "/cut/reference/grades/color-09.webp", grade: { brightness: 100, contrast: 110, saturate: 0, hueRotate: 0 } },
    { id: "color-10", label: "复古港风", image: "/cut/reference/grades/color-10.webp", grade: { brightness: 86, contrast: 100, saturate: 113, hueRotate: 10 } },
    { id: "color-11", label: "法式红绿", image: "/cut/reference/grades/color-11.webp", grade: { brightness: 82, contrast: 92, saturate: 84, hueRotate: 5 } },
    { id: "color-12", label: "王家卫色调", image: "/cut/reference/grades/color-12.webp", grade: { brightness: 84, contrast: 93, saturate: 65, hueRotate: -1 } },
    { id: "color-13", label: "韦斯安德森", image: "/cut/reference/grades/color-13.webp", grade: { brightness: 93, contrast: 94, saturate: 109, hueRotate: 8 } },
    { id: "color-14", label: "红蓝撞色", image: "/cut/reference/grades/color-14.webp", grade: { brightness: 79, contrast: 90, saturate: 92, hueRotate: 2 } },
    { id: "color-15", label: "爱乐之城", image: "/cut/reference/grades/color-15.webp", grade: { brightness: 81, contrast: 91, saturate: 107, hueRotate: -6 } },
    { id: "color-16", label: "芭比粉", image: "/cut/reference/grades/color-16.webp", grade: { brightness: 111, contrast: 98, saturate: 82, hueRotate: -1 } },
    { id: "color-17", label: "红绿撞色", image: "/cut/reference/grades/color-17.webp", grade: { brightness: 85, contrast: 96, saturate: 102, hueRotate: 8 } },
    { id: "color-18", label: "青灰冷调", image: "/cut/reference/grades/color-18.webp", grade: { brightness: 87, contrast: 101, saturate: 78, hueRotate: -5 } },
];

export function isSameCutGrade(left: CanvasColorGrade | null | undefined, right: CanvasColorGrade) {
    const value = left ?? NEUTRAL_CUT_GRADE;
    return value.brightness === right.brightness && value.contrast === right.contrast && value.saturate === right.saturate && value.hueRotate === right.hueRotate;
}

export function isNeutralCutGrade(grade: CanvasColorGrade | null | undefined) {
    return !grade || isSameCutGrade(grade, NEUTRAL_CUT_GRADE);
}

function clampGrade(value: number, min: number, max: number) {
    return Math.min(max, Math.max(min, Math.round(value)));
}

/** 从参考图的像素估算一组可用的全片调色参数（近似，不是逐像素 LUT 匹配）。 */
export function gradeFromImagePixels(pixels: ArrayLike<number>): CanvasColorGrade | null {
    const count = Math.floor(pixels.length / 4);
    if (!count) return null;
    let sumLuminance = 0;
    let sumLuminanceSq = 0;
    let sumSaturation = 0;
    let sumChroma = 0;
    for (let index = 0; index < count * 4; index += 4) {
        const red = pixels[index];
        const green = pixels[index + 1];
        const blue = pixels[index + 2];
        const luminance = 0.299 * red + 0.587 * green + 0.114 * blue;
        sumLuminance += luminance;
        sumLuminanceSq += luminance * luminance;
        sumSaturation += Math.max(red, green, blue) - Math.min(red, green, blue);
        sumChroma += red - blue;
    }
    const mean = sumLuminance / count;
    const variance = Math.max(0, sumLuminanceSq / count - mean * mean);
    const contrastSpread = Math.sqrt(variance);
    const averageSaturation = sumSaturation / count;
    const averageChroma = sumChroma / count;
    return {
        brightness: clampGrade(100 + (mean - 128) / 5, 70, 135),
        contrast: clampGrade(100 + (contrastSpread - 45) / 2.5, 70, 140),
        saturate: clampGrade(100 + (averageSaturation - 65) * 0.8, 40, 180),
        hueRotate: clampGrade(averageChroma / 8, -25, 25),
    };
}
