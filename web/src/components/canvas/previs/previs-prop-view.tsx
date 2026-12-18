import type { ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { BoxGeometry, EdgesGeometry, Group, LineBasicMaterial, LineSegments, Matrix4 } from "three";

import { generatePrevisLayout } from "@/lib/canvas/previs/previs-layout";
import { buildPrevisPropParts, previsPropMaterial } from "@/lib/canvas/previs/previs-prop-geometry";
import { buildPrevisLayoutMeshes, previsLayoutPersonMatrix } from "@/lib/canvas/previs/previs-layout-geometry";
import type { PrevisLayout, PrevisObject } from "@/types/previs";

/** 单个目录道具：几何体与材质都来自共享缓存，卸载时不释放。 */
export function PrevisPropVisual({ object, selected }: { object: PrevisObject; selected: boolean }) {
    const parts = useMemo(() => buildPrevisPropParts(object.propId || "", object.variant ?? 0, object.params), [object.params, object.propId, object.variant]);
    return (
        <>
            {parts.map((part) => (
                <mesh key={part.key} geometry={part.geometry} material={previsPropMaterial(part.key, object.color, selected)} castShadow={object.castShadow} receiveShadow={object.receiveShadow} />
            ))}
        </>
    );
}

/** 布景里第 index 个实例的世界变换（拆出为独立对象时用），按布景对象的位置、偏航与缩放换算。 */
export function resolvePrevisLayoutInstanceWorld(object: PrevisObject, index: number) {
    if (!object.layout) return null;
    const instance = generatePrevisLayout(object.layout).instances[index];
    if (!instance) return null;
    const [px, py, pz] = object.transform.position;
    const yaw = object.transform.rotation[1];
    const [sx, sy, sz] = object.transform.scale;
    const lx = instance.x * sx;
    const lz = instance.z * sz;
    return {
        instance,
        position: [px + lx * Math.cos(yaw) + lz * Math.sin(yaw), py, pz - lx * Math.sin(yaw) + lz * Math.cos(yaw)] as [number, number, number],
        rotation: [0, yaw + instance.rotationY, 0] as [number, number, number],
        scale: [instance.scale * sx, instance.scale * sy, instance.scale * sz] as [number, number, number],
    };
}

/** 布景包围盒高度：选中框与取景都用它。 */
export function previsLayoutHeight(layout?: PrevisLayout) {
    if (!layout) return 10;
    return layout.template === "modern_city" ? 120 : layout.template === "modern_street" ? 40 : layout.template === "ancient_city" ? 26 : 14;
}

/** 整片布景：同种道具同变体合并为 InstancedMesh；路人按镜头时间走动。 */
export function PrevisLayoutVisual({ object, selected, playhead, onPickInstance }: { object: PrevisObject; selected: boolean; playhead: number; onPickInstance?: (index: number) => void }) {
    const layout = object.layout;
    const plan = useMemo(() => (layout ? generatePrevisLayout(layout) : null), [layout]);
    const removedKey = layout?.removed?.join(",") ?? "";
    const records = useMemo(() => (plan ? buildPrevisLayoutMeshes(plan, new Set(removedKey ? removedKey.split(",").map(Number) : [])) : []), [plan, removedKey]);
    const groupRef = useRef<Group>(null);
    useEffect(
        () => () =>
            records.forEach(({ mesh }) => {
                mesh.dispose();
                mesh.geometry.dispose();
                for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
            }),
        [records],
    );

    const walkers = useMemo(() => records.filter((record) => record.walkers), [records]);
    const updateWalkers = useMemo(() => {
        const matrix = new Matrix4();
        return (time: number) => {
            walkers.forEach(({ mesh, walkers: people }) => {
                people?.forEach((person, index) => {
                    if (person.walk) mesh.setMatrixAt(index, previsLayoutPersonMatrix(matrix, person, time));
                });
                mesh.instanceMatrix.needsUpdate = true;
            });
        };
    }, [walkers]);
    useEffect(() => updateWalkers(playhead), [playhead, updateWalkers]);
    useEffect(() => {
        const group = groupRef.current;
        if (!group) return;
        group.userData.previsEvaluate = updateWalkers;
        return () => {
            delete group.userData.previsEvaluate;
        };
    }, [updateWalkers]);

    const outline = useMemo(() => {
        if (!layout) return null;
        const height = previsLayoutHeight(layout);
        const edges = new EdgesGeometry(new BoxGeometry(layout.size, height, layout.size).translate(0, height / 2, 0));
        const line = new LineSegments(edges, new LineBasicMaterial({ color: "#ffb020", transparent: true, opacity: 0.85 }));
        line.userData.previsCaptureExclude = true;
        return line;
    }, [layout]);
    useEffect(
        () => () => {
            outline?.geometry.dispose();
            (outline?.material as LineBasicMaterial | undefined)?.dispose();
        },
        [outline],
    );

    return (
        <group ref={groupRef}>
            {records.map(({ mesh, indices }) =>
                indices && onPickInstance ? (
                    <primitive
                        key={mesh.uuid}
                        object={mesh}
                        onClick={(event: ThreeEvent<MouseEvent>) => {
                            // 拖动视角后松开不算点击；只有原地点击才拆出这栋建筑。
                            if (event.delta > 4 || event.instanceId === undefined) return;
                            event.stopPropagation();
                            const index = indices[event.instanceId];
                            if (index !== undefined) onPickInstance(index);
                        }}
                        onPointerOver={(event: ThreeEvent<PointerEvent>) => {
                            event.stopPropagation();
                            document.body.style.cursor = "pointer";
                        }}
                        onPointerOut={() => {
                            document.body.style.cursor = "";
                        }}
                    />
                ) : (
                    <primitive key={mesh.uuid} object={mesh} />
                ),
            )}
            {selected && outline ? <primitive object={outline} /> : null}
        </group>
    );
}
