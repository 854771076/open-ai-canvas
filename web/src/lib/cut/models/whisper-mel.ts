const SIZE = 512;
const HOP = 160;
const WINDOW = 400;
const BINS = SIZE / 2 + 1;
const FRAMES = 3000;

// 模型使用 Slaney 面积归一化；滤波器在等间隔的 FFT 频点上采样。
function buildMelFilters() {
    const toMel = (hz: number) => (hz >= 1000 ? 15 + (Math.log(hz / 1000) * 27) / Math.log(6.4) : (3 * hz) / 200);
    const toHz = (mel: number) => (mel >= 15 ? 1000 * Math.exp((Math.log(6.4) / 27) * (mel - 15)) : (200 * mel) / 3);
    const first = toMel(0),
        step = toMel(8000) / 82;
    const bands = Array.from({ length: 82 }, (_, index) => toHz(first + index * step));
    return Float32Array.from({ length: 80 * BINS }, (_, index) => {
        const band = Math.floor(index / BINS),
            bin = index % BINS;
        const hz = (bin * 8000) / 200;
        const low = bands[band]!,
            mid = bands[band + 1]!,
            high = bands[band + 2]!;
        return (Math.max(0, Math.min((hz - low) / (mid - low), (high - hz) / (high - mid))) * 2) / (high - low);
    });
}

/** 固定 16 kHz、30 秒的 Whisper 特征；静音和短片段尾部补零，尾部不足两帧时返回全零。 */
export function cutWhisperMel(pcm: Float32Array): Float32Array {
    const powers = new Float32Array(80 * FRAMES);
    const output = new Float32Array(80 * FRAMES);
    if (pcm.length < 2) return output;
    const samples = pcm.subarray(0, 480000);
    const frames = Math.min(FRAMES, Math.ceil(samples.length / HOP));
    const padding = 200,
        bytes = SIZE * 8;
    const fft = new Float64Array(bytes),
        twiddle = new Float64Array(bytes);
    const window = Float64Array.from({ length: WINDOW }, (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (WINDOW - 1)));
    const reverse = Uint16Array.from({ length: SIZE }, (_, index) => {
        let result = 0;
        for (let bit = 0; bit < 9; bit++) result |= ((index >> bit) & 1) << (8 - bit);
        return result;
    });
    for (let index = 0; index < SIZE / 2; index++) {
        const angle = (-2 * Math.PI * index) / SIZE;
        twiddle[index * 2] = Math.cos(angle);
        twiddle[index * 2 + 1] = Math.sin(angle);
    }
    const reflect = (index: number) => {
        const point = index - padding,
            period = 2 * (samples.length - 1);
        let wrapped = ((point % period) + period) % period;
        if (wrapped >= samples.length) wrapped = period - wrapped;
        return samples[wrapped]!;
    };
    const power = new Float64Array(BINS);
    for (let frame = 0; frame < frames; frame++) {
        fft.fill(0);
        const offset = frame * HOP - padding;
        // 中线居中补 200 个样本，每帧 400 个样本再零填充至 512 点。
        let mean = 0;
        for (let index = 0; index < WINDOW; index++) {
            const point = offset + index;
            const value = point >= 0 && point < samples.length ? samples[point]! : reflect(point);
            mean += value;
        }
        mean /= WINDOW;
        for (let index = 0; index < WINDOW; index++) {
            const point = offset + index;
            const value = point >= 0 && point < samples.length ? samples[point]! : reflect(point);
            fft[reverse[index]! * 2] = (value - mean) * window[index]!;
        }
        // 正变换拆成两轮基 2 蝶形，避免逐频点计算三角函数的开销。
        for (let size = 2; size <= SIZE; size *= 2) {
            const half = size / 2,
                stride = SIZE / size;
            for (let start = 0; start < SIZE; start += size) {
                for (let index = 0; index < half; index++) {
                    const a = (start + index) * 2,
                        b = (start + index + half) * 2,
                        tw = index * stride * 2;
                    const vr = fft[b]! * twiddle[tw]! - fft[b + 1]! * twiddle[tw + 1]!;
                    const vi = fft[b]! * twiddle[tw + 1]! + fft[b + 1]! * twiddle[tw]!;
                    const ar = fft[a]!,
                        ai = fft[a + 1]!;
                    fft[a] = ar + vr;
                    fft[a + 1] = ai + vi;
                    fft[b] = ar - vr;
                    fft[b + 1] = ai - vi;
                }
            }
        }
        for (let band = 0; band < BINS; band++) power[band] = fft[band * 2]! ** 2 + fft[band * 2 + 1]! ** 2;
        for (let band = 0; band < 80; band++) {
            let energy = 0;
            for (let bin = 0; bin < BINS; bin++) energy += power[bin]! * mel[band * BINS + bin]!;
            powers[band * FRAMES + frame] = energy;
        }
    }
    let peak = -Infinity;
    for (let index = 0; index < output.length; index++) {
        const log = Math.log10(Math.max(1e-10, powers[index]!));
        output[index] = log;
        peak = Math.max(peak, log);
    }
    for (let index = 0; index < output.length; index++) output[index] = (Math.max(output[index]!, peak - 8) + 4) / 4;
    return output;
}

const mel = buildMelFilters();
