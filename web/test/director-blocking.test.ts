import { expect, test } from "bun:test";
import { assertBlocking, editBlocking } from "../director-desk/src/core/blocking.ts";
import { BlockingHelpers } from "../director-desk/src/core/editor/blocking-helpers.ts";
import { migratePrevisDocument } from "../director-desk/src/integration/previs-document.ts";
import { projectForScene } from "../director-desk/src/core/scenes/sequence-project.ts";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { entityPosition } from "../director-desk/src/core/timeline.ts";
import { useEditorStore } from "../director-desk/src/state/editor-store.ts";

test("同一工程的提交镜像保留连续绘制模式，切换选区则退出", () => {
    const before = useEditorStore.getState();
    try {
        before.patch({ selected: "", blockingMode: "path" });
        useEditorStore.getState().patch({ selected: "", project: before.project, revision: before.revision + 1 });
        expect(useEditorStore.getState().blockingMode).toBe("path");
        useEditorStore.getState().patch({ selected: "object-selection" });
        expect(useEditorStore.getState().blockingMode).toBeNull();
    } finally {
        useEditorStore.setState(before, true);
    }
});

test("空间参考验证标识、标签、坐标与数量边界", () => {
    const valid = {
        markers: [{ id: "a", label: "A", position: [0, 0, 0] }],
        paths: [
            {
                id: "p",
                label: "路线",
                points: [
                    [0, 0, 0],
                    [1, 0, 0],
                ],
            },
        ],
    };
    expect(() => assertBlocking(valid)).not.toThrow();
    for (const invalid of [
        { ...valid, markers: [...valid.markers, { id: "b", label: "a", position: [1, 0, 0] }] },
        { ...valid, markers: [{ ...valid.markers[0], position: [Infinity, 0, 0] }] },
        { ...valid, paths: [{ ...valid.paths[0], points: [[0, 0, 0]] }] },
        { ...valid, paths: [{ ...valid.paths[0], id: "a" }] },
        { ...valid, extra: "未知字段" },
        { ...valid, markers: [{ ...valid.markers[0], label: "A\u0085" }] },
    ])
        expect(() => assertBlocking(invalid)).toThrow();
    expect(() => assertBlocking(valid, ["a"])).toThrow("标识");
});
test("新增与编辑参考保持实体不变，显式应用才独立生成带高度的位置轨道", () => {
    const project = projectForScene(migratePrevisDocument(createPrevisReproScene()));
    const before = JSON.stringify(project.entities);
    const marker = editBlocking(project, { type: "marker_add", position: [1, 0, 2] })!;
    const sketch = editBlocking(project, {
        type: "path_add",
        points: [
            [0, 0, 0],
            [3, 4, 0],
            [6, 4, 0],
        ],
    })!;
    expect(project.blocking?.markers[0].label).toBe("A");
    expect(JSON.stringify(project.entities)).toBe(before);
    editBlocking(project, { type: "path_apply", id: sketch.id, entityId: project.entities[0].id, duration: 4 });
    expect(entityPosition(project.entities[0], 4).toArray()).toEqual([6, 4, 0]);
    const motion = JSON.stringify(project.entities[0].path);
    editBlocking(project, {
        type: "path_update",
        id: sketch.id,
        points: [
            [10, 0, 0],
            [12, 0, 0],
        ],
    });
    expect(JSON.stringify(project.entities[0].path)).toBe(motion);
    editBlocking(project, { type: "path_remove", id: sketch.id });
    editBlocking(project, { type: "marker_remove", id: marker.id });
    expect(project.entities).toHaveLength(5);
    expect(project.entities[0].path).not.toBeNull();
});
test("无效编辑保持原空间参考；锁定对象不可应用；长笔画保留首尾并简化至容量内", () => {
    const project = projectForScene(migratePrevisDocument(createPrevisReproScene()));
    editBlocking(project, { type: "marker_add", position: [0, 0, 0] });
    const before = JSON.stringify(project.blocking);
    expect(() => editBlocking(project, { type: "marker_add", position: [NaN, 0, 0] })).toThrow();
    expect(JSON.stringify(project.blocking)).toBe(before);
    const points: [number, number, number][] = Array.from({ length: 500 }, (_, i) => [i / 10, Math.sin(i / 2), 0]);
    const path = editBlocking(project, { type: "path_add", points })!;
    expect(project.blocking!.paths[0].points.length).toBeLessThanOrEqual(64);
    expect(project.blocking!.paths[0].points[0]).toEqual(points[0]);
    expect(project.blocking!.paths[0].points.at(-1)).toEqual(points.at(-1));
    project.entities[0].locked = true;
    expect(() => editBlocking(project, { type: "path_apply", id: path.id, entityId: project.entities[0].id, duration: 2 })).toThrow("未锁定");
});
test("参考辅助几何只在编辑层，重复配置不分配，清理释放几何", () => {
    const helpers = new BlockingHelpers();
    const blocking = {
        markers: [{ id: "a", label: "A", position: [0, 0, 0] as [number, number, number] }],
        paths: [
            {
                id: "p",
                label: "路径",
                points: [
                    [0, 0, 0],
                    [2, 0, 0],
                ] as [number, number, number][],
            },
        ],
    };
    helpers.configure(blocking);
    const children = [...helpers.root.children];
    helpers.configure(structuredClone(blocking));
    expect(helpers.root.children).toEqual(children);
    helpers.root.traverse((node) => expect(node.layers.mask).toBe(2));
    let released = 0;
    helpers.root.traverse((node) => {
        const geometry = (node as unknown as { geometry?: { addEventListener(type: string, fn: () => void): void } }).geometry;
        geometry?.addEventListener("dispose", () => released++);
    });
    helpers.clear();
    expect(released).toBeGreaterThanOrEqual(3);
});
