import { BoxGeometry, CylinderGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, SphereGeometry } from "three";
import { buildPrevisPropParts, previsPropMaterial } from "@/lib/canvas/previs/previs-prop-geometry";
import { generatePrevisLayout } from "@/lib/canvas/previs/previs-layout";
import { buildPrevisLayoutMeshes, previsLayoutPersonMatrix } from "@/lib/canvas/previs/previs-layout-geometry";
import { buildPrevisSculptGroup } from "@/lib/canvas/previs/previs-sculpt";
import { buildPrevisMeshGroup } from "@/lib/canvas/previs/previs-mesh";
import type { Entity } from "../model.ts";

export function makeWorldAsset(entity: Entity): Group {
    const root = buildWorldAsset(entity);
    const source = entity.previs?.type === "object" ? entity.previs.extra : undefined;
    if (source)
        root.traverse((child) => {
            if (child instanceof Mesh) {
                child.castShadow = source.castShadow ?? true;
                child.receiveShadow = source.receiveShadow ?? true;
            }
        });
    return root;
}

function buildWorldAsset(entity: Entity): Group {
    const asset = entity.worldAsset;
    if (!asset) throw Error("世界模型缺少配方");
    if (asset.type === "sculpt") return buildPrevisSculptGroup(asset.recipe);
    if (asset.type === "mesh") return buildPrevisMeshGroup(asset.mesh);
    const root = new Group();
    if (asset.type === "primitive") {
        const geometry = asset.primitive === "sphere" ? new SphereGeometry(0.6, 32, 24) : asset.primitive === "cylinder" ? new CylinderGeometry(0.5, 0.5, 1.2, 32) : asset.primitive === "plane" ? new PlaneGeometry(1.6, 1) : new BoxGeometry(1, 1, 1);
        const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: entity.color, roughness: 0.85 }));
        mesh.castShadow = mesh.receiveShadow = true;
        root.add(mesh);
        return root;
    }
    if (asset.type === "prop") {
        for (const part of buildPrevisPropParts(asset.propId, asset.variant, asset.params)) {
            // 缓存几何属于生成器；实例持有副本，删除或更新一个模型不影响其他实例。
            const mesh = new Mesh(part.geometry.clone(), previsPropMaterial(part.key, entity.color).clone());
            mesh.castShadow = mesh.receiveShadow = true;
            root.add(mesh);
        }
    } else {
        const records = buildPrevisLayoutMeshes(generatePrevisLayout(asset.layout), new Set(asset.layout.removed ?? []));
        for (const record of records) if (record.indices) record.mesh.userData.worldLayoutIndices = record.indices;
        root.add(...records.map((record) => record.mesh));
        const matrix = new Matrix4();
        root.userData.worldEvaluate = (time: number) => {
            for (const { mesh, walkers } of records) {
                if (!walkers) continue;
                walkers.forEach((person, index) => mesh.setMatrixAt(index, previsLayoutPersonMatrix(matrix, person, time)));
                mesh.instanceMatrix.needsUpdate = true;
            }
        };
    }
    return root;
}
