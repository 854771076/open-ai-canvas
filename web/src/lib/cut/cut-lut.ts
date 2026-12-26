export type CutLut = { size: number; values: Float32Array };

/** 解析 Adobe .cube 3D LUT；只支持 DOMAIN 0..1 与 3D LUT。 */
export function parseCutLutCube(text: string): CutLut {
    let size = 0;
    const samples: number[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.replace(/#.*$/, "").trim();
        if (!line) continue;
        const [keyword] = line.split(/\s+/);
        if (keyword === "LUT_1D_SIZE") throw new Error("暂不支持 1D LUT，请上传 .cube 3D LUT");
        if (keyword === "LUT_3D_SIZE") {
            size = Number(line.split(/\s+/)[1]);
            continue;
        }
        if (keyword === "DOMAIN_MIN" || keyword === "DOMAIN_MAX") {
            const range = line.split(/\s+/).slice(1).map(Number);
            if (range.length < 3 || range.some((value) => !Number.isFinite(value))) throw new Error("LUT 的 DOMAIN 范围无法解析");
            if (keyword === "DOMAIN_MIN" ? range.some((value) => value !== 0) : range.some((value) => value !== 1)) throw new Error("仅支持 DOMAIN 0..1 的 LUT");
            continue;
        }
        if (/^[A-Za-z_]+$/.test(keyword)) continue;
        const parts = line.split(/\s+/).map(Number);
        if (parts.some((value) => !Number.isFinite(value))) throw new Error("LUT 数据行无法解析");
        samples.push(...parts);
    }
    if (!Number.isInteger(size) || size < 2 || size > 64) throw new Error("LUT_3D_SIZE 必须在 2 到 64 之间");
    const expected = size * size * size * 3;
    if (samples.length < expected) throw new Error("LUT 数据不足，请检查 .cube 文件是否完整");
    if (samples.length > expected) throw new Error("LUT 数据行过多，请检查 .cube 格式");
    return { size, values: Float32Array.from(samples) };
}

function clamp01(value: number) {
    return Math.min(1, Math.max(0, value));
}

/** 三线性插值取 LUT 颜色（输入/输出 0..1）。 */
export function applyCutLut(lut: CutLut, red: number, green: number, blue: number): [number, number, number] {
    const { size, values } = lut;
    const x = clamp01(red) * (size - 1);
    const y = clamp01(green) * (size - 1);
    const z = clamp01(blue) * (size - 1);
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const z0 = Math.floor(z);
    const x1 = Math.min(size - 1, x0 + 1);
    const y1 = Math.min(size - 1, y0 + 1);
    const z1 = Math.min(size - 1, z0 + 1);
    const fx = x - x0;
    const fy = y - y0;
    const fz = z - z0;
    const sample = (r: number, g: number, b: number, channel: number) => values[((b * size + g) * size + r) * 3 + channel] ?? 0;
    const result: [number, number, number] = [0, 0, 0];
    for (let channel = 0; channel < 3; channel++) {
        const c00 = sample(x0, y0, z0, channel) * (1 - fx) + sample(x1, y0, z0, channel) * fx;
        const c10 = sample(x0, y1, z0, channel) * (1 - fx) + sample(x1, y1, z0, channel) * fx;
        const c01 = sample(x0, y0, z1, channel) * (1 - fx) + sample(x1, y0, z1, channel) * fx;
        const c11 = sample(x0, y1, z1, channel) * (1 - fx) + sample(x1, y1, z1, channel) * fx;
        const c0 = c00 * (1 - fy) + c10 * fy;
        const c1 = c01 * (1 - fy) + c11 * fy;
        result[channel] = clamp01(c0 * (1 - fz) + c1 * fz);
    }
    return result;
}

export function cutLutToRgba(lut: CutLut) {
    const data = new Uint8Array(lut.size * lut.size * lut.size * 4);
    for (let index = 0; index < lut.size * lut.size * lut.size; index++) {
        data[index * 4] = Math.round(clamp01(lut.values[index * 3] ?? 0) * 255);
        data[index * 4 + 1] = Math.round(clamp01(lut.values[index * 3 + 1] ?? 0) * 255);
        data[index * 4 + 2] = Math.round(clamp01(lut.values[index * 3 + 2] ?? 0) * 255);
        data[index * 4 + 3] = 255;
    }
    return data;
}

/** 写出按强度混入恒等表的 .cube，用于本机 FFmpeg lut3d 导出。 */
export function scaleCutLutCube(lut: CutLut, intensity: number): string {
    const amount = clamp01(intensity);
    const lines = ["LUT_3D_SIZE " + lut.size];
    const size = lut.size;
    for (let blue = 0; blue < size; blue++) {
        for (let green = 0; green < size; green++) {
            for (let red = 0; red < size; red++) {
                const index = ((blue * size + green) * size + red) * 3;
                const input = [red / (size - 1), green / (size - 1), blue / (size - 1)];
                const output = [0, 1, 2].map((channel) => (lut.values[index + channel] ?? 0) * amount + input[channel] * (1 - amount));
                lines.push(output.map((value) => clamp01(value).toFixed(5)).join(" "));
            }
        }
    }
    return lines.join("\n");
}
