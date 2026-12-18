import { expect, test } from "bun:test";
import { clone, entity } from "../director-desk/src/core/model.ts";
import { createScene } from "../director-desk/src/core/scene-templates.ts";
import { packModelFiles } from "../director-desk/src/core/resources/model-package.ts";
import { modelResourceId } from "../director-desk/src/core/resources/project-resources.ts";
import { SceneModels } from "../director-desk/src/core/resources/scene-models.ts";
import { refreshPrevisModelBounds } from "../director-desk/src/integration/previs-model-bounds.ts";
import { migratePrevisDocument, projectPrevisScene } from "../director-desk/src/integration/previs-document.ts";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";
import { previsObjectToEditableMesh } from "../src/lib/canvas/previs/previs-mesh-conversion.ts";
import { applyWorldModeling, worldModelingDraft } from "../director-desk/src/core/world/modeling.ts";

test("导入道具复制为网格保留校正和节点精修，不共享源资源或重复烘焙摆位", async () => {
    const { models, model, resource } = await fixture();
    const project = createScene();
    project.version = 2;
    project.resources = [resource];
    project.entities = [model];
    try {
        model.position = [10, 20, 30];
        model.rotation = [0, 0.5, 0];
        model.scale = [-2, 3, 4];
        model.external!.unitScale = 2;
        model.external!.appearance = "color";
        model.color = "#336699";
        const node = models.inspection(resource).nodes.find((item) => item.editable && item.kind === "Mesh")!;
        model.external!.nodeEdits = { [node.path]: { offset: [0, 1, 0] } };
        const before = JSON.stringify(model);
        const request = { kind: "mesh" as const, entityId: model.id, copy: true };
        const draft = worldModelingDraft(project, request, (source) => models.readStaticModel(source, previsObjectToEditableMesh));
        if (draft.kind !== "mesh") throw Error("需要网格草稿");
        expect(draft.mesh.colors?.every((color) => color === "#336699")).toBe(true);
        const bounds = models.localBounds(model)!;
        for (let axis = 0; axis < 3; axis++) {
            expect(Math.min(...draft.mesh.vertices.map((vertex) => vertex[axis]))).toBeCloseTo(bounds.min[axis], 6);
            expect(Math.max(...draft.mesh.vertices.map((vertex) => vertex[axis]))).toBeCloseTo(bounds.max[axis], 6);
        }
        const id = applyWorldModeling(project, request, draft, [0, 0, 0]);
        const copy = project.entities.find((item) => item.id === id)!;
        expect(copy.external).toBeUndefined();
        expect(copy.position).toEqual(model.position);
        expect(copy.scale).toEqual(model.scale);
        expect(copy.rotation).toEqual(model.rotation);
        expect(JSON.stringify(model)).toBe(before);
        draft.mesh.vertices[0][0] = 999;
        expect(copy.worldAsset?.type === "mesh" && copy.worldAsset.mesh.vertices[0][0]).not.toBe(999);
        expect(() =>
            models.readStaticModel(model, () => {
                throw Error("转换失败");
            }),
        ).toThrow("转换失败");
        expect(models.localBounds(model)).toEqual(bounds);
        expect(() => worldModelingDraft(project, request)).toThrow("模型尚未加载");
        model.kind = "actor";
        expect(() => worldModelingDraft(project, request)).toThrow("不能直接复制");
    } finally {
        models.dispose();
    }
});

async function fixture() {
    const content = "o offset-box\nv 10 3 -4\nv 14 3 -4\nv 14 5 -4\nv 10 5 -4\nv 10 3 -3\nv 14 3 -3\nv 14 5 -3\nv 10 5 -3\nf 1 2 3 4\nf 5 8 7 6\nf 1 5 6 2\nf 4 3 7 8\nf 1 4 8 5\nf 2 6 7 3\n";
    const pack = packModelFiles("box.obj", [{ path: "box.obj", bytes: new TextEncoder().encode(content) }]);
    const resource = { id: await modelResourceId(pack), package: pack, name: "偏心模型", copyright: "", license: "", source: "" };
    const project = createScene();
    project.resources = [resource];
    project.version = 2;
    const model = entity("prop", "external-model", "测试模型");
    model.external = { resourceId: resource.id, appearance: "original", unitScale: 1, orientation: [0, 0, 0] };
    project.entities = [model];
    const models = new SceneModels();
    await models.prepare(project);
    return { models, model, resource };
}

test("模型局部静态包围盒使用实际顶点并与摆位、对象变换解耦", async () => {
    const { models, model } = await fixture();
    try {
        expect(models.localBounds(model)).toEqual({ min: [-2, 0, -0.5], max: [2, 2, 0.5] });
        model.scale = [-2, 3, 4];
        model.position = [100, 200, 300];
        model.rotation = [0.3, 0.5, 0.7];
        const bounds = models.localBounds(model)!;
        expect(bounds).toEqual({ min: [-2, 0, -0.5], max: [2, 2, 0.5] });
        bounds.min[0] = 999;
        expect(models.localBounds(model)!.min[0]).toBe(-2);
        model.external!.origin = "source";
        expect(models.localBounds(model)).toEqual({ min: [10, 3, -4], max: [14, 5, -3] });
    } finally {
        models.dispose();
    }
});

test("校正方向、单位、旧两米归一化与人物高度均刷新静态尺寸", async () => {
    const { models, model } = await fixture();
    const size = () => {
        const bounds = models.localBounds(model)!;
        return bounds.max.map((max, axis) => max - bounds.min[axis]);
    };
    try {
        model.external!.unitScale = 2;
        model.external!.orientation = [Math.PI / 2, 0, 0];
        for (const [axis, expected] of [8, 2, 4].entries()) expect(size()[axis]).toBeCloseTo(expected, 8);
        model.external!.normalization = "previs";
        for (const [axis, expected] of [4, 1, 2].entries()) expect(size()[axis]).toBeCloseTo(expected, 8);
        model.kind = "actor";
        model.height = 3;
        for (const [axis, expected] of [12, 3, 6].entries()) expect(size()[axis]).toBeCloseTo(expected, 8);
        model.height = 6;
        expect(size()[1]).toBeCloseTo(6, 8);
    } finally {
        models.dispose();
    }
});

test("局部节点精修与全部隐藏的模型不能复用过期尺寸", async () => {
    const { models, model, resource } = await fixture();
    try {
        const node = models.inspection(resource).nodes.find((item) => item.editable && item.kind === "Mesh")!;
        expect(node).toBeDefined();
        model.external!.nodeEdits = { [node.path]: { offset: [0, 1, 0] } };
        expect(models.localBounds(model)!.min[1]).toBeCloseTo(1, 8);
        model.external!.nodeEdits = { [node.path]: { hidden: true } };
        expect(models.localBounds(model)).toBeNull();
        models.retain([]);
        expect(() => models.localBounds(model)).toThrow("模型尚未加载");
    } finally {
        models.dispose();
    }
});

test("交付快照将模型范围同步到原生元数据与画布投影，隐藏时移除旧范围", () => {
    const source = createPrevisReproScene();
    source.objects[0] = { ...source.objects[0], kind: "model", primitive: undefined, storageKey: "resource:bounds-model" };
    const document = migratePrevisDocument(source);
    const fresh = entity("prop", "external-model", "无来源元数据的新模型");
    fresh.external = { resourceId: "canvas-model:bounds-model", appearance: "original", unitScale: 1, orientation: [0, 0, 0] };
    document.scenes[0].state.entities.push(fresh);
    document.scenes.push({ ...clone(document.scenes[0]), id: "inactive-scene" });
    const bounds = { min: [-2, 0, -1] as [number, number, number], max: [2, 3, 1] as [number, number, number] };
    refreshPrevisModelBounds(document, () => bounds);
    expect(document.scenes[0].state.entities[0].previs?.type).toBe("object");
    expect(projectPrevisScene(document).objects[0].modelBounds).toEqual(bounds);
    expect(document.scenes[1].state.entities.find((item) => item.id === fresh.id)?.previs).toMatchObject({ type: "object", extra: { kind: "model", modelBounds: bounds } });
    refreshPrevisModelBounds(document, () => null);
    expect(projectPrevisScene(document).objects[0].modelBounds).toBeUndefined();
    expect(() => refreshPrevisModelBounds(document, () => ({ min: [0, 0, 0], max: [10001, 2, 2] }))).toThrow("超出画布范围");
});
