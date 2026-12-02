import { expect, test } from "bun:test";
import { BoxGeometry, Group, InstancedMesh, Matrix4, MeshStandardMaterial } from "three";
import { localObjectBounds } from "../director-desk/src/core/editor/object-snapping.ts";

test("批量布景范围包含每个实例，根节点摆位旋转缩放不污染局部尺寸", () => {
    const root = new Group(),
        geometry = new BoxGeometry(2, 4, 6),
        material = new MeshStandardMaterial(),
        mesh = new InstancedMesh(geometry, material, 2);
    root.add(mesh);
    root.position.set(100, 5, 2);
    root.rotation.set(0.1, 0.5, -0.2);
    root.scale.set(2, 3, 0.5);
    mesh.position.set(2, 0, -1);
    mesh.setMatrixAt(0, new Matrix4().makeTranslation(-10, 0, 0));
    mesh.setMatrixAt(1, new Matrix4().makeTranslation(20, 4, 0));
    mesh.instanceMatrix.needsUpdate = true;
    try {
        const box = localObjectBounds(root)!;
        box.min.toArray().forEach((value, index) => expect(value).toBeCloseTo([-9, -2, -4][index], 8));
        box.max.toArray().forEach((value, index) => expect(value).toBeCloseTo([23, 6, 2][index], 8));
        mesh.setMatrixAt(1, new Matrix4().makeTranslation(40, 4, 0));
        mesh.instanceMatrix.needsUpdate = true;
        expect(localObjectBounds(root)!.max.x).toBeCloseTo(43, 8);
    } finally {
        mesh.dispose();
        geometry.dispose();
        material.dispose();
    }
});

test("静态批次重复查询复用范围，实例变化后刷新且减少实例能缩小范围", () => {
    const root = new Group(),
        geometry = new BoxGeometry(2, 2, 2),
        material = new MeshStandardMaterial(),
        mesh = new InstancedMesh(geometry, material, 2);
    root.add(mesh);
    mesh.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, 0));
    mesh.setMatrixAt(1, new Matrix4().makeTranslation(100, 0, 0));
    mesh.instanceMatrix.needsUpdate = true;
    const compute = mesh.computeBoundingBox.bind(mesh);
    let builds = 0;
    mesh.computeBoundingBox = () => {
        builds++;
        compute();
    };
    try {
        expect(localObjectBounds(root)!.max.x).toBe(101);
        expect(localObjectBounds(root)!.max.x).toBe(101);
        expect(builds).toBe(1);
        mesh.count = 1;
        expect(localObjectBounds(root)!.max.x).toBe(1);
        expect(builds).toBe(2);
    } finally {
        mesh.dispose();
        geometry.dispose();
        material.dispose();
    }
});
