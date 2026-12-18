import { describe, expect, test } from "bun:test";
import { entity, demoProject } from "../director-desk/src/core/model.ts";
import { readSceneDocument, projectForScene } from "../director-desk/src/core/scenes/sequence-project.ts";
import { makeWorldAsset } from "../director-desk/src/core/world/assets.ts";
import { disposeTree } from "../director-desk/src/core/assets/dispose.ts";
import { Box3, InstancedMesh, Mesh } from "three";
import { generatePrevisLayout } from "../src/lib/canvas/previs/previs-layout.ts";

describe("V3 世界资产文档", () => {
    test("Agent 无参数目录道具的空配方重开后恢复为空对象，不改变来源文档", () => {
        const project = demoProject();
        const lamp = entity("prop", "world:street_lamp", "巴黎街灯");
        project.entities.push(lamp);
        const document = readSceneDocument(project);
        const source = JSON.parse(JSON.stringify(document));
        source.scenes[0].state.entities.find((item: { id: string }) => item.id === lamp.id).worldAsset.params = null;
        const reopened = readSceneDocument(source);
        const restored = projectForScene(reopened).entities.find((item) => item.id === lamp.id)!;
        expect(restored.worldAsset).toEqual(lamp.worldAsset);
        expect(source.scenes[0].state.entities.find((item: { id: string }) => item.id === lamp.id).worldAsset.params).toBeNull();
        delete source.scenes[0].state.entities.find((item: { id: string }) => item.id === lamp.id).worldAsset.params;
        expect(() => readSceneDocument(source)).not.toThrow();
    });
    test("空配方恢复不放行未知模型、非法变体、数组或参数建筑缺失配方", () => {
        for (const patch of [{ propId: "unknown", params: null }, { variant: -1, params: null }, { params: [] }, { propId: "building", params: null }]) {
            const project = demoProject();
            const item = entity("prop", "world:street_lamp", "异常道具");
            Object.assign(item.worldAsset!, patch);
            if (patch.propId === "building") item.asset = "world:building";
            project.entities.push(item);
            expect(() => readSceneDocument(JSON.parse(JSON.stringify(project)))).toThrow();
        }
    });
    test("参数建筑与天气保存、重开后仍保留可编辑数据", () => {
        const project = demoProject();
        project.world = { timeOfDay: 18.2, weather: "snow", ground: "snow", groundSize: 2000, horizon: true };
        const building = entity("prop", "world:building", "三层中式楼房");
        building.worldAsset = { type: "prop", propId: "building", variant: 2, params: { floors: 3, roof: "chinese", style: "brick" } };
        project.entities.push(building);
        const reopened = projectForScene(readSceneDocument(JSON.parse(JSON.stringify(readSceneDocument(project)))));
        expect(reopened.world).toEqual(project.world);
        expect(reopened.entities.find((item) => item.id === building.id)?.worldAsset).toEqual(building.worldAsset);
    });
    test("参数超出目录范围、非法枚举与无效天气拒绝载入", () => {
        const project = demoProject();
        const building = entity("prop", "world:building", "楼房");
        project.entities.push(building);
        if (building.worldAsset?.type !== "prop") throw Error("目录缺少参数配方");
        building.worldAsset.params.floors = 1000;
        expect(() => readSceneDocument(project)).toThrow("模型参数无效");
        building.worldAsset.params.floors = 3;
        building.worldAsset.params.roof = "unknown";
        expect(() => readSceneDocument(project)).toThrow("模型参数无效");
        building.worldAsset.params.roof = "flat";
        project.world = { timeOfDay: Infinity, weather: "snow", ground: "grass", groundSize: 1000, horizon: true };
        expect(() => readSceneDocument(project)).toThrow("世界环境参数无效");
    });
    test("建筑参数改变真实几何，删除一个实例不释放另一个实例的几何", () => {
        const building = entity("prop", "world:building", "楼房");
        if (building.worldAsset?.type !== "prop") throw Error("目录缺少参数配方");
        building.worldAsset.params.floors = 3;
        const short = makeWorldAsset(building);
        building.worldAsset.params.floors = 9;
        const tall = makeWorldAsset(building);
        const copy = makeWorldAsset(building);
        expect(new Box3().setFromObject(tall).max.y).toBeGreaterThan(new Box3().setFromObject(short).max.y + 10);
        const firstGeometry = (tall.children[0] as Mesh).geometry;
        const secondGeometry = (copy.children[0] as Mesh).geometry;
        const secondMaterial = (copy.children[0] as Mesh).material;
        expect(firstGeometry).not.toBe(secondGeometry);
        let otherDisposed = false;
        secondGeometry.addEventListener("dispose", () => {
            otherDisposed = true;
        });
        for (const material of Array.isArray(secondMaterial) ? secondMaterial : [secondMaterial])
            material.addEventListener("dispose", () => {
                otherDisposed = true;
            });
        disposeTree(tall);
        expect(otherDisposed).toBe(false);
        disposeTree(short);
        disposeTree(copy);
    });
    test("布景保存可编辑种子，生成实例与几何保持一致且可按时间求值", () => {
        const project = demoProject();
        const forest = entity("prop", "world:layout", "森林");
        forest.worldAsset = { type: "layout", layout: { template: "forest", seed: 42, size: 200, density: 0.2, crowd: false } };
        project.entities.push(forest);
        const reopened = projectForScene(readSceneDocument(project)).entities.find((item) => item.id === forest.id)!;
        expect(reopened.worldAsset).toEqual(forest.worldAsset);
        const group = makeWorldAsset(reopened);
        expect(group.children.length).toBeGreaterThan(1);
        expect(group.children.every((child) => child instanceof InstancedMesh)).toBe(true);
        expect(new Box3().setFromObject(group).isEmpty()).toBe(false);
        const plan = generatePrevisLayout(forest.worldAsset.layout);
        expect(plan.instances.length).toBe(81);
        expect(plan.surfaces.length).toBe(1);
        expect(plan.instances[0].propId).toBe("tree_broadleaf");
        expect(plan.instances[0].x).toBeCloseTo(88.82268983870745, 8);
        group.userData.worldEvaluate(2);
        disposeTree(group);
    });
});
