import { expect, test } from "bun:test";
import { Vector3 } from "three";
import { clone, entity, assertProject } from "../director-desk/src/core/model.ts";
import { createScene } from "../director-desk/src/core/scene-templates.ts";
import { applyWorldModeling, worldModelingDraft } from "../director-desk/src/core/world/modeling.ts";
import { makeWorldAsset } from "../director-desk/src/core/world/assets.ts";
import { geometryBounds } from "../director-desk/src/core/spatial/geometry.ts";
import { disposePrevisObject3D } from "../src/lib/canvas/previs/previs-resources";

test("新建造型与网格保存可再次编辑的主数据，不依赖 GLB 文件", () => {
    const project = createScene();
    for (const kind of ["sculpt", "mesh"] as const) {
        const request = { kind };
        const draft = worldModelingDraft(project, request);
        const id = applyWorldModeling(project, request, draft, [2, 0, 3]);
        const added = project.entities.find((item) => item.id === id)!;
        expect(added.position).toEqual([2, 0, 3]);
        expect(added.worldAsset?.type).toBe(kind);
        expect(added.external).toBeUndefined();
        expect(() => assertProject(project)).not.toThrow();
        expect(worldModelingDraft(project, { kind, entityId: id })).toMatchObject(draft);
    }
});

test("编辑造型保持对象身份、变换、走位与表演，草稿与原对象不共享", () => {
    const project = createScene();
    const initial = worldModelingDraft(project, { kind: "sculpt" });
    const id = applyWorldModeling(project, { kind: "sculpt" }, initial, [1, 0, 4]);
    const source = project.entities.find((item) => item.id === id)!;
    source.scale = [2, 3, 1];
    source.rotation = [0.1, 0.2, 0.3];
    source.path = {
        smooth: false,
        points: [
            { time: 0, position: [1, 0, 4] },
            { time: 3, position: [4, 0, 4] },
        ],
    };
    const before = clone(source);
    const request = { kind: "sculpt" as const, entityId: id };
    const draft = worldModelingDraft(project, request);
    if (draft.kind !== "sculpt") throw Error("测试需要造型草稿");
    draft.recipe.parts[0].size[1] = 3;
    draft.name = "精修造型";
    expect(source.worldAsset).toEqual(before.worldAsset);
    expect(applyWorldModeling(project, request, draft, [100, 0, 100])).toBe(id);
    expect(source.position).toEqual(before.position);
    expect(source.rotation).toEqual(before.rotation);
    expect(source.scale).toEqual(before.scale);
    expect(source.path).toEqual(before.path);
    expect(source.clips).toEqual(before.clips);
    expect(source.name).toBe("精修造型");
    const root = makeWorldAsset(source);
    try {
        expect(geometryBounds(root)!.getSize(new Vector3()).y).toBeCloseTo(3, 6);
    } finally {
        disposePrevisObject3D(root);
    }
});

test("静态世界资产复制为网格保留源对象及局部尺寸，并继承摆位", () => {
    const project = createScene();
    const source = entity("prop", "world:primitive", "源方块", [4, 2, 1]);
    source.worldAsset = { type: "primitive", primitive: "box" };
    source.scale = [2, 3, 4];
    source.rotation = [0, 1, 0];
    project.entities.push(source);
    const before = JSON.stringify(source);
    const request = { kind: "mesh" as const, entityId: source.id, copy: true };
    const draft = worldModelingDraft(project, request);
    const id = applyWorldModeling(project, request, draft, [0, 0, 0]);
    const copy = project.entities.find((item) => item.id === id)!;
    expect(id).not.toBe(source.id);
    expect(JSON.stringify(source)).toBe(before);
    expect(copy.position).toEqual(source.position);
    expect(copy.rotation).toEqual(source.rotation);
    expect(copy.scale).toEqual(source.scale);
    expect(copy.worldAsset?.type).toBe("mesh");
    expect(() => assertProject(project)).not.toThrow();
});

test("锁定、已删除、改类型和非法结果在修改前拒绝", () => {
    const project = createScene();
    const draft = worldModelingDraft(project, { kind: "mesh" });
    const id = applyWorldModeling(project, { kind: "mesh" }, draft, [0, 0, 0]);
    const source = project.entities.find((item) => item.id === id)!;
    source.locked = true;
    const before = JSON.stringify(project);
    expect(() => worldModelingDraft(project, { kind: "mesh", entityId: id })).toThrow("解锁");
    expect(() => applyWorldModeling(project, { kind: "mesh", entityId: id }, draft, [0, 0, 0])).toThrow("解锁");
    expect(JSON.stringify(project)).toBe(before);
    expect(() => worldModelingDraft(project, { kind: "sculpt", entityId: "missing" })).toThrow("不存在");
    source.locked = false;
    expect(() => worldModelingDraft(project, { kind: "sculpt", entityId: id })).toThrow("类型已变化");
    expect(() => applyWorldModeling(project, { kind: "sculpt" }, draft, [0, 0, 0])).toThrow("类型不一致");
    expect(() => applyWorldModeling(project, { kind: "mesh" }, { ...draft, name: "" }, [0, 0, 0])).toThrow("名称");
});
