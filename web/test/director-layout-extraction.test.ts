import { expect, test } from "bun:test";
import { Euler, Matrix4, Quaternion, Vector3, InstancedMesh, Mesh } from "three";
import { entity } from "../director-desk/src/core/model.ts";
import { extractedLayoutProp } from "../director-desk/src/core/world/layout-extraction.ts";
import { makeWorldAsset } from "../director-desk/src/core/world/assets.ts";
import { disposeTree } from "../director-desk/src/core/assets/dispose.ts";
import { generatePrevisLayout } from "../src/lib/canvas/previs/previs-layout.ts";

const layout = () => {
    const source = entity("prop", "world:layout", "森林");
    source.worldAsset = { type: "layout", layout: { template: "forest", size: 100, seed: 1, density: 0.5, crowd: false } };
    return source;
};

test("拆出配方保留实际实例的完整世界矩阵、变体、颜色与投影设置，不修改源布景", () => {
    const source = layout();
    source.previs = { type: "object", extra: { kind: "layout", castShadow: false, receiveShadow: true } };
    if (source.worldAsset?.type !== "layout") throw Error("配方错误");
    const before = JSON.stringify(source),
        instance = generatePrevisLayout(source.worldAsset.layout).instances[0];
    const world = new Matrix4().compose(new Vector3(21, 3, -9), new Quaternion().setFromEuler(new Euler(0.3, 1, -0.2)), new Vector3(2, 2, 2));
    const result = extractedLayoutProp(source, 0, world);
    const expected = world.clone().multiply(new Matrix4().compose(new Vector3(instance.x, 0, instance.z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), instance.rotationY), new Vector3().setScalar(instance.scale)));
    const actual = new Matrix4().compose(new Vector3(...result.position), new Quaternion().setFromEuler(new Euler(...result.rotation)), new Vector3(...result.scale));
    actual.elements.forEach((value, index) => expect(value).toBeCloseTo(expected.elements[index], 8));
    expect(result.worldAsset).toMatchObject({ type: "prop", propId: instance.propId, variant: instance.variant });
    expect(result.previs?.extra).toMatchObject({ kind: "prop", castShadow: false, receiveShadow: true });
    expect(result.id).not.toBe(source.id);
    expect(JSON.stringify(source)).toBe(before);
    const batch = makeWorldAsset(source),
        single = makeWorldAsset(result);
    try {
        const parts: InstancedMesh[] = [];
        batch.traverse((node) => {
            if (node instanceof InstancedMesh && node.userData.worldLayoutIndices?.includes(0)) parts.push(node);
        });
        expect(single.children.length).toBe(parts.length);
        single.children.forEach((node, index) => {
            expect(node).toBeInstanceOf(Mesh);
            expect(Array.from((node as Mesh).geometry.attributes.position.array)).toEqual(Array.from(parts[index].geometry.attributes.position.array));
        });
    } finally {
        disposeTree(batch);
        disposeTree(single);
    }
});

test("已拆出、无效索引、隐藏和锁定均拒绝；剪切不能静默变形", () => {
    const source = layout(),
        world = new Matrix4();
    if (source.worldAsset?.type !== "layout") throw Error("配方错误");
    source.worldAsset.layout.removed = [0];
    for (const index of [0, -1, 0.5, 1e7]) expect(() => extractedLayoutProp(source, index, world)).toThrow();
    source.locked = true;
    expect(() => extractedLayoutProp(source, 1, world)).toThrow();
    source.locked = false;
    source.visible = false;
    expect(() => extractedLayoutProp(source, 1, world)).toThrow();
    source.visible = true;
    expect(() => extractedLayoutProp(source, 1, new Matrix4().makeShear(0.3, 0, 0, 0, 0, 0))).toThrow("剪切");
});

test("每个可选网格保留原始实例索引，拆出后从所有部件批次移除且源几何可重建", () => {
    const source = layout();
    const inspect = (removed: number[]) => {
        if (source.worldAsset?.type !== "layout") throw Error("配方错误");
        source.worldAsset.layout.removed = removed;
        const root = makeWorldAsset(source),
            indices: number[] = [];
        try {
            root.traverse((node) => {
                if (node instanceof InstancedMesh && node.userData.previsLayoutPickable) {
                    expect(node.userData.worldLayoutIndices.length).toBe(node.count);
                    indices.push(...node.userData.worldLayoutIndices);
                }
            });
            return indices;
        } finally {
            disposeTree(root);
        }
    };
    const initial = inspect([]);
    expect(initial).toContain(0);
    expect(inspect([0])).not.toContain(0);
    expect(inspect([])).toEqual(initial);
});
