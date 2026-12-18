import { Box3, BoxGeometry, BufferAttribute, BufferGeometry, Color, Euler, InstancedMesh, Matrix4, Quaternion, Vector3 } from "three";
import type { PrevisLayoutPerson, PrevisLayoutResult, PrevisLayoutSurfaceKind } from "./previs-layout-core";
import { buildPrevisPropParts, defaultPrevisPropColor, previsPropMaterial } from "./previs-prop-geometry";
import { previsRandom, PrevisPropKit } from "./previs-prop-kit";

const SURFACE_STYLE: Record<PrevisLayoutSurfaceKind, { color: string[]; height: number }> = {
    road: { color: ["#5d6168"], height: 0.03 },
    street: { color: ["#b9b3a6"], height: 0.04 },
    plaza: { color: ["#cfc8ba"], height: 0.06 },
    path: { color: ["#b7a07f"], height: 0.035 },
    water: { color: ["#6f9ab8"], height: 0.05 },
    field: { color: ["#b9b46a", "#8faa5c", "#a3b56d", "#c8b77a"], height: 0.045 },
    lawn: { color: ["#8faa5c"], height: 0.04 },
    sidewalk: { color: ["#c9cbcd"], height: 0.12 },
};

const CLOTHES = ["#5a6b7d", "#8b5e4a", "#c9b9a0", "#3f4a57", "#9e3a30", "#6e7f5e"].map((value) => new Color(value));

/** 路人：低模人形，衣服按实例着色，头部统一肤色。 */
const PERSON_PARTS = (() => {
    const kit = new PrevisPropKit(previsRandom(3));
    kit.box("accent", 0.13, 0.82, 0.16, -0.1, 0, 0);
    kit.box("accent", 0.13, 0.82, 0.16, 0.1, 0, 0);
    kit.cyl("accent", 0.2, 0.17, 0.62, 0, 0.82, 0, 8);
    kit.box("accent", 0.09, 0.55, 0.11, -0.25, 0.9, 0);
    kit.box("accent", 0.09, 0.55, 0.11, 0.25, 0.9, 0);
    kit.sphere("plaster", 0.12, [0, 1.6, 0], [1, 1.12, 1], 10, 8);
    return kit.build();
})();

const BOX = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

/** 只复用全部属性逐位相同的顶点，保留硬边、UV接缝和三角形顺序。 */
function indexLayoutGeometry(geometry: BufferGeometry): BufferGeometry {
    if (geometry.index) return geometry;
    const attributes = Object.values(geometry.attributes);
    // 当前目录使用连续Float32属性；其他表示保持原样，不作有损转换。
    if (!attributes.every((attribute) => attribute instanceof BufferAttribute && attribute.array instanceof Float32Array)) return geometry;
    const channels = attributes.map((attribute) => {
        const buffer = attribute as BufferAttribute;
        return { size: buffer.itemSize, bits: new Uint32Array(buffer.array.buffer, buffer.array.byteOffset, buffer.array.length) };
    });
    const unique = new Map<string, number>();
    const indices: number[] = [];
    for (let vertex = 0; vertex < geometry.attributes.position.count; vertex++) {
        let key = "";
        for (const channel of channels) for (let component = 0; component < channel.size; component++) key += `${channel.bits[vertex * channel.size + component]},`;
        let previous = unique.get(key);
        if (previous === undefined) {
            previous = vertex;
            unique.set(key, vertex);
        }
        indices.push(previous);
    }
    // 不压缩属性数组，避免改变尺寸、拾取和派生网格读取到的原始顶点。
    if (unique.size < indices.length) geometry.setIndex(indices);
    return geometry;
}

/** indices：实例序号 → 布景展开结果里的序号；只有建筑、植物等可拆出的道具实例才有。 */
export type PrevisLayoutMeshRecord = { mesh: InstancedMesh; walkers?: PrevisLayoutPerson[]; indices?: number[] };

function composeMatrix(target: Matrix4, x: number, y: number, z: number, rotationY: number, sx: number, sy = sx, sz = sx) {
    return target.compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(0, rotationY, 0)), new Vector3(sx, sy, sz));
}

/** 路人来回走 8m：三角波位移，掉头时朝向翻转。 */
export function previsLayoutPersonMatrix(target: Matrix4, person: PrevisLayoutPerson, time: number) {
    if (!person.walk) return composeMatrix(target, person.x, 0, person.z, person.rotationY, person.scale);
    const span = 8;
    const cycle = (person.phase + (time * 1.3) / (span * 2)) % 1;
    const forward = cycle < 0.5;
    const offset = (forward ? cycle * 2 : 2 - cycle * 2) * span - span / 2;
    const bob = Math.abs(Math.sin(time * 7 + person.phase * 20)) * 0.04;
    return composeMatrix(target, person.x + Math.sin(person.rotationY) * offset, bob, person.z + Math.cos(person.rotationY) * offset, forward ? person.rotationY : person.rotationY + Math.PI, person.scale);
}

export function buildPrevisLayoutMeshes(plan: PrevisLayoutResult, removed: ReadonlySet<number>): PrevisLayoutMeshRecord[] {
    const records: PrevisLayoutMeshRecord[] = [];
    const matrix = new Matrix4();
    const groups = new Map<string, Array<{ instance: PrevisLayoutResult["instances"][number]; index: number }>>();
    plan.instances.forEach((instance, index) => {
        if (removed.has(index)) return;
        const key = `${instance.propId}:${instance.variant}`;
        const list = groups.get(key);
        if (list) list.push({ instance, index });
        else groups.set(key, [{ instance, index }]);
    });
    groups.forEach((entries, key) => {
        const [propId, variant] = key.split(":");
        const instances = entries.map((entry) => entry.instance);
        const indices = entries.map((entry) => entry.index);
        for (const part of buildPrevisPropParts(propId, Number(variant))) {
            const accent = part.key === "accent";
            const mesh = new InstancedMesh(indexLayoutGeometry(part.geometry.clone()), previsPropMaterial(part.key, accent ? "#ffffff" : undefined).clone(), instances.length);
            instances.forEach((instance, index) => {
                mesh.setMatrixAt(index, composeMatrix(matrix, instance.x, 0, instance.z, instance.rotationY, instance.scale));
                if (accent) mesh.setColorAt(index, new Color(instance.color || defaultPrevisPropColor(propId)));
            });
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.userData.previsLayoutPickable = true;
            records.push({ mesh, indices });
        }
    });
    const surfaces = new Map<PrevisLayoutSurfaceKind, PrevisLayoutResult["surfaces"]>();
    plan.surfaces.forEach((surface) => {
        const list = surfaces.get(surface.kind);
        if (list) list.push(surface);
        else surfaces.set(surface.kind, [surface]);
    });
    surfaces.forEach((list, kind) => {
        const style = SURFACE_STYLE[kind];
        const material = (kind === "water" ? previsPropMaterial("water") : previsPropMaterial("accent", "#ffffff")).clone();
        const mesh = new InstancedMesh(BOX.clone(), material, list.length);
        list.forEach((surface, index) => {
            mesh.setMatrixAt(index, composeMatrix(matrix, surface.x, -0.01, surface.z, surface.rotationY, surface.w, style.height, surface.d));
            if (kind !== "water") mesh.setColorAt(index, new Color(style.color[index % style.color.length]));
        });
        mesh.receiveShadow = true;
        records.push({ mesh });
    });
    if (plan.people.length) {
        for (const part of PERSON_PARTS) {
            const accent = part.key === "accent";
            const mesh = new InstancedMesh(indexLayoutGeometry(part.geometry.clone()), previsPropMaterial(part.key, accent ? "#ffffff" : undefined).clone(), plan.people.length);
            plan.people.forEach((person, index) => {
                mesh.setMatrixAt(index, previsLayoutPersonMatrix(matrix, person, 0));
                if (accent) mesh.setColorAt(index, CLOTHES[person.tone % CLOTHES.length]);
            });
            mesh.castShadow = true;
            records.push({ mesh, walkers: plan.people });
        }
    }
    const reverse = new Matrix4().makeRotationY(Math.PI),
        swept = new Box3(),
        partBounds = new Box3();
    records.forEach(({ mesh, walkers }) => {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.computeBoundingSphere();
        mesh.computeBoundingBox();
        if (walkers?.some((person) => person.walk)) {
            // 实例矩阵会随播放变化，静态包围球需覆盖完整往返周期，不能只覆盖第零帧。
            if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
            swept.makeEmpty();
            for (const person of walkers) {
                for (const phase of person.walk ? [0, 0.5] : [person.phase]) {
                    previsLayoutPersonMatrix(matrix, { ...person, phase }, 0);
                    swept.union(partBounds.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix));
                    if (person.walk) {
                        // 两个端点都可能对应掉头前或掉头后的朝向，不能遗漏不对称身体部件。
                        matrix.multiply(reverse);
                        swept.union(partBounds.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix));
                    }
                }
            }
            // bob只沿世界Y方向上浮0.04米，不扩大属性面板使用的当前帧包围盒。
            swept.max.y += 0.04;
            swept.getBoundingSphere(mesh.boundingSphere!);
        }
    });
    return records;
}
