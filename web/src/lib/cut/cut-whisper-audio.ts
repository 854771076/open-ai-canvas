/** Split at quieter points without dropping samples or changing the timeline clock. */
export function cutTranscriptionRanges(samples: Float32Array, sampleRate: number) {
    const step = Math.round(sampleRate * 0.04);
    const radius = step * 2;
    const ranges: Array<{ start: number; end: number }> = [];
    let start = 0;
    while (samples.length - start > sampleRate * 10) {
        const earliest = start + Math.round(sampleRate * 7.2);
        const latest = start + Math.round(sampleRate * 7.8);
        let end = earliest;
        let lowestEnergy = Infinity;
        for (let boundary = earliest; boundary <= latest; boundary += step) {
            let energy = 0;
            for (let index = boundary - radius; index < boundary + radius; index++) {
                energy += samples[index] ** 2;
            }
            if (energy < lowestEnergy) {
                lowestEnergy = energy;
                end = boundary;
            }
        }
        ranges.push({ start, end });
        start = end;
    }
    if (start < samples.length) ranges.push({ start, end: samples.length });
    return ranges;
}

export function encodeCutTranscriptionWav(samples: Float32Array, sampleRate: number): Blob {
    const dataSize = samples.length * 2;
    const bytes = new ArrayBuffer(44 + dataSize);
    const view = new DataView(bytes);
    const writeTag = (offset: number, tag: string) => {
        for (let index = 0; index < tag.length; index++) view.setUint8(offset + index, tag.charCodeAt(index));
    };
    writeTag(0, "RIFF");
    view.setUint32(4, 36 + dataSize, true);
    writeTag(8, "WAVE");
    writeTag(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeTag(36, "data");
    view.setUint32(40, dataSize, true);
    for (let index = 0; index < samples.length; index++) {
        const sample = Math.max(-1, Math.min(1, samples[index]));
        view.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 0x8000 : 0x7fff)), true);
    }
    return new Blob([bytes], { type: "audio/wav" });
}
