import { expect, test } from "bun:test";
import { Box3, Frustum, Group, Matrix4, PerspectiveCamera, Vector3 } from "three";
import { buildPrevisLayoutMeshes, previsLayoutPersonMatrix } from "../src/lib/canvas/previs/previs-layout-geometry.ts";
import { disposeTree } from "../director-desk/src/core/assets/dispose.ts";
import type { PrevisLayoutPerson } from "../src/lib/canvas/previs/previs-layout-core.ts";

test("布景路人的静态剔除球覆盖完整往返周期，当前帧尺寸不被扩大", () => {
    const people: PrevisLayoutPerson[] = [
        { x: 0, z: 0, rotationY: Math.PI / 2, scale: 1.2, tone: 0, walk: true, phase: 0.5 },
        { x: 3, z: -2, rotationY: -0.4, scale: 0.8, tone: 1, walk: true, phase: 0.1 },
        { x: -3, z: 4, rotationY: 0.3, scale: 1, tone: 2, walk: false, phase: 0.7 },
    ];
    const records = buildPrevisLayoutMeshes({ instances: [], surfaces: [], people }, new Set()),
        root = new Group(),
        matrix = new Matrix4(),
        point = new Vector3(),
        current = new Box3(),
        part = new Box3();
    root.add(...records.map((record) => record.mesh));
    try {
        for (const { mesh, walkers } of records) {
            expect(walkers).toBeDefined();
            current.makeEmpty();
            for (let i = 0; i < people.length; i++) {
                mesh.getMatrixAt(i, matrix);
                current.union(part.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix));
            }
            expect(mesh.boundingBox!.min.toArray()).toEqual(current.min.toArray());
            expect(mesh.boundingBox!.max.toArray()).toEqual(current.max.toArray());
            for (const time of [0, 0.1, 1, 3, 6, 80 / 13 - 1e-7, 80 / 13 + 1e-7, 9, 12, 17])
                for (const person of people) {
                    previsLayoutPersonMatrix(matrix, person, time);
                    const positions = mesh.geometry.attributes.position;
                    for (let vertex = 0; vertex < positions.count; vertex++) {
                        point.fromBufferAttribute(positions, vertex).applyMatrix4(matrix);
                        expect(mesh.boundingSphere!.containsPoint(point)).toBe(true);
                    }
                }
        }
    } finally {
        disposeTree(root);
    }
});

test("机位只看到移动终点时，原第零帧剔除球会漏掉路人，完整周期范围仍允许实际网格绘制", () => {
    const person: PrevisLayoutPerson = { x: 0, z: 0, rotationY: Math.PI / 2, scale: 1, tone: 0, walk: true, phase: 0.5 };
    const records = buildPrevisLayoutMeshes({ instances: [], surfaces: [], people: [person] }, new Set()),
        root = new Group();
    root.add(...records.map((record) => record.mesh));
    try {
        const mesh = records[0].mesh,
            matrix = new Matrix4();
        mesh.getMatrixAt(0, matrix);
        const first = mesh.geometry.boundingSphere!.clone().applyMatrix4(matrix);
        previsLayoutPersonMatrix(matrix, person, 80 / 13);
        mesh.setMatrixAt(0, matrix);
        mesh.instanceMatrix.needsUpdate = true;
        const target = mesh.geometry.boundingSphere!.center.clone().applyMatrix4(matrix),
            camera = new PerspectiveCamera(20, 1, 0.01, 30);
        camera.position.copy(target).add(new Vector3(0, 0, 10));
        camera.lookAt(target);
        camera.updateMatrixWorld(true);
        root.updateMatrixWorld(true);
        const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        expect(frustum.intersectsSphere(first)).toBe(false);
        expect(frustum.intersectsObject(mesh)).toBe(true);
    } finally {
        disposeTree(root);
    }
});
