import * as T from "three";
import { findAsset } from "../asset-catalog.ts";
import { entity } from "../model.ts";
import { makeActor } from "./actors.ts";
import { makeProp } from "./props.ts";
import { disposeTree } from "./dispose.ts";
import { resolvePrevisLayoutTemplate } from "@/lib/canvas/previs/previs-prop-catalog";

const cache = new Map<string, string>();
const dimensions = new Map<string, [number, number, number]>();
export const assetDimensions = (id: string) => dimensions.get(id);
let renderer: T.WebGLRenderer | undefined,
    queue: Promise<unknown> = Promise.resolve();
function paint(id: string, angle = 0, layoutTemplate?: string) {
    const definition = findAsset(id);
    if (!definition) throw new Error("资产不存在");
    renderer ??= new T.WebGLRenderer({ antialias: true, alpha: true });
    // 布景包含细小树木与浅色屋顶，固定中性底便于在明暗两种界面中辨认。
    renderer.setClearColor(layoutTemplate ? 0x30343b : 0x000000, layoutTemplate ? 1 : 0);
    renderer.setSize(192, 132, false);
    renderer.setPixelRatio(1);
    const scene = new T.Scene();
    const object = entity(definition.kind, id, definition.name),
        root = new T.Group();
    if (layoutTemplate) {
        const template = resolvePrevisLayoutTemplate(layoutTemplate);
        if (!template) throw Error("布景模板不存在");
        object.worldAsset = { type: "layout", layout: { template: template.id, seed: 1, size: template.defaultSize, density: 0.5, crowd: true } };
    }
    try {
        if (definition.kind === "crowd")
            for (let i = 0; i < 3; i++) {
                const person = makeActor(object);
                person.root.position.set((i - 1) * 0.65, 0, (i % 2) * -0.22);
                root.add(person.root);
            }
        else root.add(definition.kind === "actor" ? makeActor(object).root : makeProp(object));
        dimensions.set(layoutTemplate ? `layout:${layoutTemplate}` : id, new T.Box3().setFromObject(root).getSize(new T.Vector3()).toArray());
        root.rotation.y = angle;
        scene.add(root);
        scene.add(new T.HemisphereLight(0xffffff, 0x666666, 2));
        const sun = new T.DirectionalLight(0xffffff, 2);
        sun.position.set(3, 6, 5);
        scene.add(sun);
        const bounds = new T.Box3().setFromObject(root, true),
            center = bounds.getCenter(new T.Vector3()),
            radius = bounds.getBoundingSphere(new T.Sphere()).radius;
        const camera = new T.PerspectiveCamera(35, 192 / 132, Math.max(0.0001, radius / 1000), radius * 100 + 10);
        camera.position.copy(center).add(new T.Vector3(0.8, 0.55, 1).normalize().multiplyScalar((radius / Math.sin(T.MathUtils.degToRad(17.5))) * 1.03));
        camera.lookAt(center);
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL("image/webp", 0.82);
    } finally {
        disposeTree(root);
        renderer.renderLists.dispose();
    }
}
/** One renderer, a bounded cache, and at most one generation during an idle slice. */
function queuedThumbnail(key: string, wanted: () => boolean, paintImage: () => string): Promise<string | null> {
    const task = queue.then(async () => {
        if (!wanted()) return null;
        const existing = cache.get(key);
        if (existing) {
            cache.delete(key);
            cache.set(key, existing);
            return existing;
        }
        await new Promise<void>((resolve) => {
            if ("requestIdleCallback" in globalThis) requestIdleCallback(() => resolve(), { timeout: 500 });
            else requestAnimationFrame(() => resolve());
        });
        if (!wanted()) return null;
        const data = paintImage();
        cache.set(key, data);
        if (cache.size > 96) cache.delete(cache.keys().next().value!);
        return data;
    });
    queue = task.catch(() => undefined);
    return task;
}

export function thumbnail(id: string, wanted: () => boolean, angle = 0) {
    return queuedThumbnail(`${id}:${angle.toFixed(3)}`, wanted, () => paint(id, angle));
}

/** 与真实生成使用同一布景配方，共用资产预览的串行渲染器和有界缓存。 */
export function layoutThumbnail(template: string, wanted: () => boolean) {
    return queuedThumbnail(`layout:${template}`, wanted, () => paint("world:layout", 0, template));
}
