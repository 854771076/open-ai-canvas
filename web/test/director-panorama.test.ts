import { expect, test } from "bun:test";
import { Color, DirectionalLight, PerspectiveCamera, Scene, Texture } from "three";
import { assertLighting, defaultLighting, type PanoramaConfig } from "../director-desk/src/core/lighting/model.ts";
import { PanoramaLibrary } from "../director-desk/src/core/lighting/panorama.ts";
import { WorldEnvironment } from "../director-desk/src/core/world/environment.ts";
import { PREVIS_DEFAULT_WORLD } from "../src/lib/canvas/previs/previs-world";
import { directorLibraryPanorama } from "../src/services/director-model-library";
import type { ImageAsset } from "../src/stores/use-asset-store";
import { SceneSession } from "../director-desk/src/core/scenes/sequence-session.ts";
import { migratePrevisDocument } from "../director-desk/src/integration/previs-document.ts";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture.ts";

const config: PanoramaConfig = { canvasResourceId: "panorama", name: "全景", rotationY: 0.5, intensity: 2, useAsLighting: true, lightingIntensity: 0.8 };
test("全景白名单拒绝地址、无效资源和越界光照，素材只转换正式身份", () => {
    expect(() => assertLighting({ ...defaultLighting(), panorama: config })).not.toThrow();
    for (const change of [{ url: "https://example.invalid" }, { canvasResourceId: "../secret" }, { rotationY: Infinity }, { intensity: 0 }, { lightingIntensity: -1 }])
        expect(() => assertLighting({ ...defaultLighting(), panorama: { ...config, ...change } })).toThrow("全景");
    const asset = { kind: "image", title: "背景", status: "confirmed", data: { storageKey: "resource:panorama", dataUrl: "https://example.invalid?private" } } as ImageAsset;
    expect(directorLibraryPanorama(asset).canvasResourceId).toBe("panorama");
    expect(JSON.stringify(directorLibraryPanorama(asset))).not.toContain("private");
    expect(() => directorLibraryPanorama({ ...asset, status: "archived" })).toThrow("未归档");
    expect(() => directorLibraryPanorama({ ...asset, data: { ...asset.data, storageKey: "local:image" } })).toThrow("正式素材");
});
test("全景与天气共存、采样不分配纹理，切换照明不删除人工灯光", async () => {
    let loads = 0,
        releases = 0;
    const texture = new Texture();
    texture.addEventListener("dispose", () => releases++);
    const library = new PanoramaLibrary(async () => {
        loads++;
        return texture;
    });
    await library.prepare(config, new AbortController().signal);
    const scene = new Scene(),
        world = new WorldEnvironment();
    const manual = new DirectionalLight("#ffaa66", 4);
    scene.add(manual, world.root);
    for (let i = 0; i < 100; i++) {
        world.sample(scene, PREVIS_DEFAULT_WORLD, i / 10, new PerspectiveCamera(), true);
        await library.prepare(config, new AbortController().signal);
        library.sample(scene, config);
    }
    expect(loads).toBe(1);
    expect(scene.background).toBe(texture);
    expect(scene.environment).toBe(texture);
    expect(scene.backgroundRotation.y).toBe(0.5);
    expect(scene.environmentIntensity).toBe(0.8);
    expect(scene.children).toContain(manual);
    library.sample(scene, { ...config, useAsLighting: false });
    expect(scene.environment).toBeNull();
    expect(scene.background).toBe(texture);
    scene.background = new Color("#000000");
    library.sample(scene, null);
    expect(scene.backgroundIntensity).toBe(1);
    expect(scene.backgroundRotation.y).toBe(0);
    library.retain(new Set([config.canvasResourceId]));
    expect(releases).toBe(0);
    library.dispose();
    library.dispose();
    world.clear();
    expect(releases).toBe(1);
});
test("取消或关闭期间完成的旧全景会释放，失败后可重试", async () => {
    let release = 0;
    let finish!: (texture: Texture) => void;
    const library = new PanoramaLibrary(
        () =>
            new Promise((resolve) => {
                finish = resolve;
            }),
    );
    const abort = new AbortController();
    const loading = library.prepare(config, abort.signal);
    abort.abort();
    const texture = new Texture();
    texture.addEventListener("dispose", () => release++);
    finish(texture);
    await expect(loading).rejects.toThrow();
    expect(release).toBe(1);
    expect(() => library.assertReady(config)).toThrow("尚未载入");
    library.dispose();
});

test("全景文件失败不替换已准备纹理，失败后同一素材可重试", async () => {
    let fail = true;
    const texture = new Texture();
    const library = new PanoramaLibrary(async () => {
        if (fail) throw Error("图片不可读取");
        return texture;
    });
    await expect(library.prepare(config, new AbortController().signal)).rejects.toThrow("不可读取");
    expect(() => library.assertReady(config)).toThrow("尚未载入");
    fail = false;
    await library.prepare(config, new AbortController().signal);
    expect(() => library.assertReady(config)).not.toThrow();
    library.dispose();
});

test("非活动戏段和撤销重做历史继续保留全景身份", () => {
    const document = migratePrevisDocument(createPrevisReproScene());
    document.scenes[0].state.lighting!.panorama = config;
    document.scenes.push({ ...structuredClone(document.scenes[0]), id: "other-shot", name: "另一镜头" });
    document.scenes[1].state.lighting!.panorama = { ...config, canvasResourceId: "other-panorama" };
    const history = new SceneSession(document);
    const transaction = history.begin();
    transaction.project.lighting!.panorama = null;
    history.commit(transaction);
    expect(history.retainedPanoramaIds().sort()).toEqual(["other-panorama", "panorama"]);
    history.undo();
    expect(history.project().lighting?.panorama?.canvasResourceId).toBe("panorama");
    history.redo();
    expect(history.project().lighting?.panorama).toBeNull();
    expect(history.retainedPanoramaIds()).toContain("panorama");
});
