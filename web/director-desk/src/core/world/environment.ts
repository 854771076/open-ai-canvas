import { BufferAttribute, BufferGeometry, Camera, DirectionalLight, FogExp2, Group, HemisphereLight, LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial, PlaneGeometry, Points, PointsMaterial, RingGeometry, Scene, Vector3 } from "three";
import { Sky } from "three/addons/objects/Sky.js";
import { resolvePrevisGroundColors, resolvePrevisWorldLighting } from "@/lib/canvas/previs/previs-world";
import { previsRandom } from "@/lib/canvas/previs/previs-prop-kit";
import type { PrevisWorld } from "@/types/previs";
import { disposeTree } from "../assets/dispose.ts";
import type { LightingConfig } from "../lighting/model.ts";

const SHADOW_SIZE = { off: 2048, low: 512, medium: 2048, high: 4096 } as const;

/** 共用世界参数求值，原生 Three 场景持有几何与灯光；不启动第二套 React 渲染树。 */
export class WorldEnvironment {
    readonly root = new Group();
    private key = "";
    private sky: Sky | null = null;
    private precipitation: Points | LineSegments | null = null;
    private seeds = new Float32Array();
    private fog: FogExp2 | null = null;
    private lighting: ReturnType<typeof resolvePrevisWorldLighting> | null = null;
    private sun: DirectionalLight | null = null;

    configure(world: PrevisWorld | undefined) {
        const key = JSON.stringify(world) ?? "";
        if (key === this.key) return;
        this.clear();
        this.key = key;
        if (!world) return;
        const light = resolvePrevisWorldLighting(world);
        this.lighting = light;
        const ground = resolvePrevisGroundColors(world);
        this.fog = new FogExp2(light.fogColor, light.fogDensity);
        const ambient = new HemisphereLight(light.skyColor, light.groundColor, light.hemisphereIntensity);
        const sun = new DirectionalLight(light.sunColor, light.sunIntensity);
        this.sun = sun;
        sun.position.copy(light.sunDirection).multiplyScalar(700);
        sun.castShadow = true;
        sun.shadow.mapSize.set(2048, 2048);
        sun.shadow.bias = -0.0004;
        sun.shadow.normalBias = 0.04;
        const extent = Math.min(world.groundSize / 2, 170);
        Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, near: 1, far: 1600 });
        sun.shadow.camera.updateProjectionMatrix();
        this.root.add(ambient, sun, sun.target);
        const floor = new Mesh(new PlaneGeometry(world.groundSize, world.groundSize), new MeshStandardMaterial({ color: ground.near, roughness: 0.96, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 }));
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = -0.05;
        floor.receiveShadow = true;
        this.root.add(floor);
        if (world.horizon) {
            const ring = new RingGeometry(world.groundSize / 2 - 2, world.groundSize * 2.6, 160, 10);
            if (!ground.water) {
                const positions = ring.getAttribute("position");
                const point = new Vector3();
                const random = previsRandom(Math.round(world.groundSize));
                const phase = Array.from({ length: 5 }, () => random() * Math.PI * 2);
                for (let index = 0; index < positions.count; index++) {
                    point.fromBufferAttribute(positions, index);
                    const radius = Math.hypot(point.x, point.y);
                    const angle = Math.atan2(point.y, point.x);
                    const t = Math.max(0, (radius - world.groundSize / 2 + 2) / (world.groundSize * 2.1 + 2));
                    const ridge = 0.55 + 0.25 * Math.sin(angle * 3 + phase[0]) + 0.15 * Math.sin(angle * 7 + phase[1]) + 0.08 * Math.sin(angle * 17 + phase[2]) + 0.05 * Math.sin(angle * 31 + phase[3]);
                    positions.setZ(index, Math.pow(Math.min(1, t * 1.6), 1.4) * ridge * world.groundSize * 0.16 * (0.8 + 0.2 * Math.sin(radius * 0.01 + phase[4])));
                }
                ring.computeVertexNormals();
            }
            const horizon = new Mesh(ring, new MeshStandardMaterial({ color: ground.far, roughness: ground.water ? 0.2 : 1, metalness: ground.water ? 0.15 : 0, flatShading: !ground.water }));
            horizon.rotation.x = -Math.PI / 2;
            horizon.position.y = -0.08;
            horizon.receiveShadow = true;
            this.root.add(horizon);
        }
        if (light.physicalSky) {
            this.sky = new Sky();
            this.sky.scale.setScalar(9000);
            const uniforms = this.sky.material.uniforms;
            uniforms.sunPosition.value.copy(light.sunDirection);
            uniforms.turbidity.value = light.turbidity;
            uniforms.rayleigh.value = light.rayleigh;
            uniforms.mieCoefficient.value = 0.004;
            uniforms.mieDirectionalG.value = 0.82;
            this.sky.userData.previsDataPassExclude = true;
            this.root.add(this.sky);
        }
        if (["snow", "rain", "storm"].includes(world.weather)) {
            const snow = world.weather === "snow";
            const count = snow || world.weather === "storm" ? 9000 : 6000;
            const random = previsRandom(snow ? 7 : 11);
            this.seeds = Float32Array.from({ length: count * 4 }, () => random());
            const geometry = new BufferGeometry();
            geometry.setAttribute("position", new BufferAttribute(new Float32Array(count * (snow ? 3 : 6)), 3));
            this.precipitation = snow
                ? new Points(geometry, new PointsMaterial({ color: "#ffffff", size: 0.16, transparent: true, opacity: 0.92, depthWrite: false, fog: true }))
                : new LineSegments(geometry, new LineBasicMaterial({ color: "#c4ced8", transparent: true, opacity: world.weather === "storm" ? 0.55 : 0.42, depthWrite: false, fog: true }));
            this.precipitation.frustumCulled = false;
            this.precipitation.userData.previsDataPassExclude = true;
            this.root.add(this.precipitation);
        }
    }

    /** 世界太阳也遵循场景质量；只释放阴影缓存，不重建天空、地面或降水。 */
    setShadowQuality(quality: LightingConfig["quality"]) {
        const sun = this.sun;
        if (!sun) return;
        const size = SHADOW_SIZE[quality];
        if (quality === "off" || sun.shadow.mapSize.x !== size) {
            sun.shadow.map?.dispose();
            sun.shadow.map = null;
            sun.shadow.mapPass?.dispose();
            sun.shadow.mapPass = null;
        }
        sun.castShadow = quality !== "off";
        sun.shadow.mapSize.set(size, size);
    }

    sample(scene: Scene, world: PrevisWorld, time: number, camera: Camera, panorama = false) {
        this.configure(world);
        if (this.sky) this.sky.visible = !panorama;
        if (this.fog) {
            this.fog.density = this.lighting!.fogDensity * Math.max(0.15, Math.min(1, Math.pow(40 / Math.max(40, camera.position.y), 0.85)));
            scene.fog = this.fog;
        }
        scene.background = this.lighting!.skyColor;
        if (!this.precipitation) return;
        const positions = this.precipitation.geometry.getAttribute("position") as BufferAttribute;
        const snow = world.weather === "snow";
        const speed = snow ? 1.6 : world.weather === "storm" ? 26 : 18;
        for (let i = 0; i < this.seeds.length / 4; i++) {
            const base = i * 4;
            const x = camera.position.x + (this.seeds[base] - 0.5) * 180;
            const z = camera.position.z + (this.seeds[base + 1] - 0.5) * 180;
            const y = 70 - ((this.seeds[base + 2] * 70 + time * speed * (0.7 + this.seeds[base + 3] * 0.6)) % 70);
            if (snow) positions.setXYZ(i, x + Math.sin(time * 0.8 + this.seeds[base] * 40) * 0.6, y, z + Math.cos(time * 0.6 + this.seeds[base + 1] * 40) * 0.6);
            else {
                positions.setXYZ(i * 2, x, y, z);
                positions.setXYZ(i * 2 + 1, x + 0.12, y - (world.weather === "storm" ? 1.1 : 0.8), z + 0.05);
            }
        }
        positions.needsUpdate = true;
    }

    clear() {
        while (this.root.children.length) disposeTree(this.root.children[0]);
        this.sun = null;
        this.sky = null;
        this.precipitation = null;
        this.fog = null;
        this.lighting = null;
        this.seeds = new Float32Array();
        this.key = "";
    }
}
