import { expect, test } from "bun:test";
import { BufferAttribute } from "three";
import { generatePrevisLayout } from "../src/lib/canvas/previs/previs-layout.ts";
import { buildPrevisLayoutMeshes } from "../src/lib/canvas/previs/previs-layout-geometry.ts";
import { buildPrevisPropParts } from "../src/lib/canvas/previs/previs-prop-geometry.ts";
import { PREVIS_LAYOUT_TEMPLATES } from "../src/lib/canvas/previs/previs-prop-catalog.ts";

test("布景通过精确索引复用顶点，保留七套模板全部属性、三角形和实例身份", () => {
    let reused = 0;
    for (const template of PREVIS_LAYOUT_TEMPLATES) {
        const plan = generatePrevisLayout({ template: template.id, seed: 1, size: 160, density: 0.5, crowd: true });
        const records = buildPrevisLayoutMeshes(plan, new Set());
        const nextPart = new Map<string, number>();
        try {
            for (const { mesh, indices } of records) {
                if (!indices) continue;
                const instance = plan.instances[indices[0]];
                const key = `${instance.propId}:${instance.variant}`;
                const part = nextPart.get(key) ?? 0;
                nextPart.set(key, part + 1);
                const source = buildPrevisPropParts(instance.propId, instance.variant)[part].geometry;
                expect(mesh.count).toBe(indices.length);
                expect(Object.keys(mesh.geometry.attributes)).toEqual(Object.keys(source.attributes));
                for (const name of Object.keys(source.attributes)) {
                    const original = source.attributes[name] as BufferAttribute;
                    const actual = mesh.geometry.attributes[name] as BufferAttribute;
                    expect(Buffer.from(actual.array.buffer, actual.array.byteOffset, actual.array.byteLength).equals(Buffer.from(original.array.buffer, original.array.byteOffset, original.array.byteLength))).toBe(true);
                }
                const index = mesh.geometry.index;
                if (!index || source.index) continue;
                expect(index.count).toBe(source.attributes.position.count);
                const attributes = Object.values(mesh.geometry.attributes) as BufferAttribute[];
                const bits = attributes.map((attribute) => new Uint32Array(attribute.array.buffer, attribute.array.byteOffset, attribute.array.length));
                let identical = true;
                for (let vertex = 0; vertex < index.count; vertex++) {
                    const canonical = index.getX(vertex);
                    for (let channel = 0; channel < attributes.length; channel++)
                        for (let component = 0; component < attributes[channel].itemSize; component++) identical &&= bits[channel][canonical * attributes[channel].itemSize + component] === bits[channel][vertex * attributes[channel].itemSize + component];
                }
                expect(identical).toBe(true);
                reused += index.count - new Set(index.array).size;
            }
        } finally {
            for (const { mesh } of records) {
                mesh.geometry.dispose();
                for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
            }
        }
    }
    expect(reused).toBeGreaterThan(10000);
});
