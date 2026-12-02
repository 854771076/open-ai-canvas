import { expect, test } from "bun:test";
import { DirectionalLight, PerspectiveCamera, Scene, WebGLRenderTarget } from "three";
import { WorldEnvironment } from "../director-desk/src/core/world/environment.ts";
import { PREVIS_DEFAULT_WORLD } from "../src/lib/canvas/previs/previs-world";

test("世界太阳遵循阴影质量，采样不重置质量或重建地表", () => {
    const environment = new WorldEnvironment();
    environment.configure(PREVIS_DEFAULT_WORLD);
    const sun = environment.root.children.find((item): item is DirectionalLight => item instanceof DirectionalLight)!;
    const ground = environment.root.children.find((item) => item.type === "Mesh");
    for (const [quality, size] of [
        ["low", 512],
        ["medium", 2048],
        ["high", 4096],
    ] as const) {
        environment.setShadowQuality(quality);
        environment.sample(new Scene(), PREVIS_DEFAULT_WORLD, 0, new PerspectiveCamera());
        expect(sun.castShadow).toBe(true);
        expect(sun.shadow.mapSize.x).toBe(size);
        expect(environment.root.children).toContain(ground);
    }
    environment.clear();
});

test("切换分辨率或关闭阴影释放原贴图，重复应用不会重复释放", () => {
    const environment = new WorldEnvironment();
    environment.configure(PREVIS_DEFAULT_WORLD);
    const sun = environment.root.children.find((item): item is DirectionalLight => item instanceof DirectionalLight)!;
    let released = 0;
    const attach = () => {
        const target = new WebGLRenderTarget(2048, 2048);
        target.addEventListener("dispose", () => released++);
        sun.shadow.map = target;
    };
    attach();
    environment.setShadowQuality("medium");
    expect(released).toBe(0);
    environment.setShadowQuality("low");
    expect(released).toBe(1);
    expect(sun.shadow.map).toBeNull();
    attach();
    environment.setShadowQuality("off");
    expect(released).toBe(2);
    expect(sun.castShadow).toBe(false);
    expect(sun.shadow.map).toBeNull();
    environment.setShadowQuality("off");
    expect(released).toBe(2);
    environment.clear();
});
