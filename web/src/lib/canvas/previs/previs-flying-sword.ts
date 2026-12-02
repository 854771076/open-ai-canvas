import { BoxGeometry, ConeGeometry, Group, Mesh, MeshStandardMaterial } from "three";

/** 御剑沿演员前方（+Z），保持原视口尺寸、发光和脚下偏移语义。 */
export function createPrevisFlyingSword() {
    const group = new Group();
    group.name = "previs-flying-sword";
    group.visible = false;
    const blade = new MeshStandardMaterial({ color: "#dfe9f5", metalness: 0.85, roughness: 0.18, emissive: "#7cc8ff", emissiveIntensity: 0.35 });
    const metal = new MeshStandardMaterial({ color: "#b8913f", metalness: 0.7, roughness: 0.3 });
    const parts: Array<[BoxGeometry, MeshStandardMaterial, [number, number, number]]> = [
        [new BoxGeometry(0.16, 0.025, 1.5), blade, [0, 0, 0.35]],
        [new BoxGeometry(0.42, 0.05, 0.06), metal, [0, 0, -0.42]],
        [new BoxGeometry(0.05, 0.05, 0.3), metal, [0, 0, -0.6]],
    ];
    for (const [geometry, material, position] of parts) {
        const mesh = new Mesh(geometry, material);
        mesh.position.set(...position);
        mesh.castShadow = true;
        group.add(mesh);
    }
    const tip = new Mesh(new ConeGeometry(0.08, 0.28, 4), blade);
    tip.rotation.set(Math.PI / 2, Math.PI / 4, 0);
    tip.scale.set(1, 1, 0.16);
    tip.position.set(0, 0, 1.24);
    group.add(tip);
    return group;
}
