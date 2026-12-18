import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { generatePrevisLayout } from "@/lib/canvas/previs/previs-layout";
import { resolvePrevisCatalogProp } from "@/lib/canvas/previs/previs-prop-catalog";
import { defaultPrevisPropColor } from "@/lib/canvas/previs/previs-prop-geometry";
import { entity, type Entity, type Vec3 } from "../model.ts";

/** 按当前实际世界矩阵冻结单个实例；调用方在同一次历史事务中标记源实例移除。 */
export function extractedLayoutProp(source: Entity, index: number, world: Matrix4): Entity {
    const asset = source.worldAsset;
    if (source.locked || !source.visible || asset?.type !== "layout") throw Error("请先选择可编辑的程序化布景");
    if (!Number.isInteger(index) || index < 0 || asset.layout.removed?.includes(index)) throw Error("该布景实例已拆出或不存在");
    const instance = generatePrevisLayout(asset.layout).instances[index];
    if (!instance) throw Error("该布景实例不存在");
    const catalog = resolvePrevisCatalogProp(instance.propId);
    if (!catalog) throw Error("该实例缺少可编辑的目录配方");
    const matrix = world.clone().multiply(new Matrix4().compose(new Vector3(instance.x, 0, instance.z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), instance.rotationY), new Vector3().setScalar(instance.scale)));
    const position = new Vector3(),
        rotation = new Quaternion(),
        scale = new Vector3();
    matrix.decompose(position, rotation, scale);
    const restored = new Matrix4().compose(position, rotation, scale);
    // 非等比整体缩放与实例旋转可能产生剪切，普通参数道具无法无损表达，不能悄悄改变外形。
    if (matrix.elements.some((value, i) => !Number.isFinite(value) || Math.abs(value - restored.elements[i]) > 1e-6 * Math.max(1, Math.abs(value))) || scale.toArray().some((value) => value <= 0))
        throw Error("当前布景变换产生了剪切，请先将整体缩放调为等比后再拆出");
    const result = entity("prop", `world:${instance.propId}`, catalog.name, position.toArray() as Vec3);
    const angles = new Euler().setFromQuaternion(rotation);
    result.rotation = [angles.x, angles.y, angles.z];
    result.scale = scale.toArray() as Vec3;
    result.color = instance.color || defaultPrevisPropColor(instance.propId);
    result.worldAsset = { type: "prop", propId: instance.propId, variant: instance.variant, params: Object.fromEntries((catalog.params ?? []).map((parameter) => [parameter.key, parameter.default])) };
    const extra = source.previs?.type === "object" ? source.previs.extra : undefined;
    result.previs = { type: "object", extra: { kind: "prop", castShadow: extra?.castShadow ?? true, receiveShadow: extra?.receiveShadow ?? true } };
    return result;
}
