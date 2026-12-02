import { expect, test } from "bun:test";
import { DirectionalLight, Scene, SpotLight, WebGLRenderTarget } from "three";
import { entity } from "../director-desk/src/core/model.ts";
import { defaultLighting } from "../director-desk/src/core/lighting/model.ts";
import { makeLight, SceneLighting } from "../director-desk/src/core/lighting/runtime.ts";

test("中等质量切到关闭释放手工灯与默认太阳的阴影贴图，相同分辨率不遗留缓存", () => {
    const scene = new Scene(),
        runtime = new SceneLighting(scene),
        lamp = entity("prop", "light-spot", "聚光灯"),
        root = makeLight(lamp),
        models = new Map([[lamp.id, root]]);
    scene.add(root);
    const light = root.getObjectByName("director-light") as SpotLight,
        sun = scene.children.find((node) => node instanceof DirectionalLight && node.castShadow) as DirectionalLight;
    const first = new WebGLRenderTarget(8, 8),
        second = new WebGLRenderTarget(8, 8),
        lampPass = new WebGLRenderTarget(8, 8),
        sunPass = new WebGLRenderTarget(8, 8);
    let released = 0;
    first.addEventListener("dispose", () => released++);
    second.addEventListener("dispose", () => released++);
    lampPass.addEventListener("dispose", () => released++);
    sunPass.addEventListener("dispose", () => released++);
    light.shadow.map = first;
    sun.shadow.map = second;
    light.shadow.mapPass = lampPass;
    sun.shadow.mapPass = sunPass;
    try {
        runtime.sample(scene, { ...defaultLighting(), quality: "off" }, [lamp], models, 0, []);
        expect(light.castShadow).toBe(false);
        expect(sun.castShadow).toBe(false);
        expect(light.shadow.map).toBeNull();
        expect(sun.shadow.map).toBeNull();
        expect(light.shadow.mapPass).toBeNull();
        expect(sun.shadow.mapPass).toBeNull();
        expect(released).toBe(4);
        runtime.sample(scene, { ...defaultLighting(), quality: "medium" }, [lamp], models, 0, []);
        expect(light.castShadow).toBe(true);
        expect(sun.castShadow).toBe(true);
    } finally {
        runtime.dispose();
        root.removeFromParent();
        light.dispose();
        first.dispose();
        second.dispose();
        lampPass.dispose();
        sunPass.dispose();
    }
});

test("启用世界照明时释放停用的默认太阳贴图，关闭单个灯光阴影也会释放", () => {
    const scene = new Scene(),
        runtime = new SceneLighting(scene),
        lamp = entity("prop", "light-spot", "聚光灯"),
        root = makeLight(lamp),
        models = new Map([[lamp.id, root]]);
    scene.add(root);
    const light = root.getObjectByName("director-light") as SpotLight,
        sun = scene.children.find((node) => node instanceof DirectionalLight && node.castShadow) as DirectionalLight;
    const first = new WebGLRenderTarget(8, 8),
        second = new WebGLRenderTarget(8, 8);
    light.shadow.map = first;
    sun.shadow.map = second;
    lamp.light!.shadows = false;
    try {
        runtime.sample(scene, { ...defaultLighting(), defaultLights: false }, [lamp], models, 0, []);
        expect(light.shadow.map).toBeNull();
        expect(sun.shadow.map).toBeNull();
        expect(light.castShadow).toBe(false);
        expect(sun.visible).toBe(false);
    } finally {
        runtime.dispose();
        root.removeFromParent();
        light.dispose();
        first.dispose();
        second.dispose();
    }
});
