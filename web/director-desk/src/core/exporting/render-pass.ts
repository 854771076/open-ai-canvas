import * as T from "three";
import type { PrevisRenderMode } from "@/types/previs";
import { createPrevisDepthMaterial } from "@/lib/canvas/previs/previs-depth-material";
import { readPrevisRenderMode } from "@/lib/canvas/previs/previs-render-modes";
import type { Rig } from "../assets.ts";

export type OutputPassOptions = { renderMode?: PrevisRenderMode; depthNear?: number; depthFar?: number };
export function assertOutputPass(options: OutputPassOptions) {
    readPrevisRenderMode(options.renderMode);
    const near = options.depthNear ?? 0,
        far = options.depthFar ?? 30;
    if (!Number.isFinite(near) || !Number.isFinite(far) || near < 0 || far <= near || far > 12000) throw Error("深度范围需满足 0 ≤ 近端 < 远端 ≤ 12000 米");
}

/** 通道共享实际机位和采样结果；数据目标不经过曝光、后期与 sRGB 编码。 */
export class RenderPass {
    private target = new T.WebGLRenderTarget(2, 2);
    private normal = new T.MeshNormalMaterial();
    private clay = new T.MeshStandardMaterial({ color: "#d6d9dd", roughness: 0.88, metalness: 0 });
    private depth?: T.MeshDepthMaterial;
    private depthKey = "";
    private pose = new T.Scene();
    private poseGeometry = new T.BufferGeometry();
    private poseMaterial = new T.LineBasicMaterial({ color: "#ffffff", toneMapped: false, depthTest: false });
    private poseLines = new T.LineSegments(this.poseGeometry, this.poseMaterial);
    private canvas = document.createElement("canvas");
    private pixels = new Uint8Array(16);
    private image = new ImageData(2, 2);
    constructor() {
        this.canvas.width = this.canvas.height = 2;
        this.pose.background = new T.Color(0, 0, 0);
        this.poseLines.frustumCulled = false;
        this.pose.add(this.poseLines);
    }
    private poseFrame(roots: Iterable<T.Object3D>, rigs: Iterable<Rig>) {
        const points: number[] = [];
        const add = (nodes: Set<T.Object3D>) => {
            for (const node of nodes) {
                if (!node.visible) continue;
                let parent = node.parent;
                while (parent && !nodes.has(parent)) parent = parent.parent;
                if (!parent) continue;
                points.push(...parent.getWorldPosition(new T.Vector3()).toArray(), ...node.getWorldPosition(new T.Vector3()).toArray());
            }
        };
        for (const rig of rigs) if (rig.root.visible) add(new Set([rig.hips, ...Object.values(rig.joints), rig.head]));
        for (const root of roots) {
            if (!root.visible) continue;
            const nodes = new Set<T.Object3D>();
            // 规范骨架代理只用于编辑与重定向，不能和可见蒙皮骨架一起进入姿态通道。
            const visit = (node: T.Object3D) => {
                if (!node.visible || node.userData.previsCaptureExclude === true) return;
                if (node instanceof T.Bone) nodes.add(node);
                node.children.forEach(visit);
            };
            visit(root);
            add(nodes);
        }
        if (!points.length) throw Error("当前机位没有可输出的角色骨架，请添加角色或带骨架的模型");
        let attribute = this.poseGeometry.getAttribute("position");
        if (!attribute || attribute.array.length < points.length) {
            this.poseGeometry.dispose();
            this.poseGeometry = new T.BufferGeometry();
            this.poseLines.geometry = this.poseGeometry;
            attribute = new T.BufferAttribute(new Float32Array(points.length), 3);
            this.poseGeometry.setAttribute("position", attribute);
        }
        (attribute.array as Float32Array).set(points);
        attribute.needsUpdate = true;
        this.poseGeometry.setDrawRange(0, points.length / 3);
    }
    render(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.Camera, width: number, height: number, options: OutputPassOptions, roots: Iterable<T.Object3D>, rigs: Iterable<Rig>, colorRender: () => void) {
        assertOutputPass(options);
        const mode = options.renderMode ?? "beauty";
        if (mode === "beauty") {
            colorRender();
            return renderer.domElement;
        }
        const data = mode !== "clay";
        if (mode === "pose") this.poseFrame(roots, rigs);
        const hidden: T.Object3D[] = [];
        const materials: Array<[T.Mesh, T.Material | T.Material[]]> = [];
        const previous = {
            material: scene.overrideMaterial,
            background: scene.background,
            fog: scene.fog,
            tone: renderer.toneMapping,
            target: renderer.getRenderTarget(),
            viewport: renderer.getViewport(new T.Vector4()),
            scissor: renderer.getScissor(new T.Vector4()),
            scissorTest: renderer.getScissorTest(),
            clear: renderer.getClearColor(new T.Color()),
            alpha: renderer.getClearAlpha(),
        };
        try {
            scene.traverse((node) => {
                if (data && node.visible && node.userData.previsDataPassExclude) {
                    hidden.push(node);
                    node.visible = false;
                }
                if (mode === "clay" && node instanceof T.Mesh) {
                    const shader = (Array.isArray(node.material) ? node.material : [node.material]).some((material) => "uniforms" in material);
                    if (!shader) {
                        materials.push([node, node.material]);
                        node.material = this.clay;
                    }
                }
            });
            if (mode === "clay") {
                colorRender();
                return renderer.domElement;
            }
            if (mode === "depth") {
                const key = `${options.depthNear ?? 0}:${options.depthFar ?? 30}`;
                if (this.depthKey !== key) {
                    this.depth?.dispose();
                    this.depth = createPrevisDepthMaterial(options.depthNear ?? 0, options.depthFar ?? 30);
                    this.depthKey = key;
                }
            }
            scene.overrideMaterial = mode === "depth" ? this.depth! : this.normal;
            scene.background = mode === "normal" ? new T.Color(0.5, 0.5, 1) : new T.Color(0, 0, 0);
            scene.fog = null;
            renderer.toneMapping = T.NoToneMapping;
            if (this.canvas.width !== width || this.canvas.height !== height) {
                this.canvas.width = width;
                this.canvas.height = height;
                this.target.setSize(width, height);
                this.pixels = new Uint8Array(width * height * 4);
                this.image = new ImageData(width, height);
            }
            renderer.setRenderTarget(this.target);
            renderer.setScissorTest(false);
            renderer.clear();
            renderer.render(mode === "pose" ? this.pose : scene, camera);
            renderer.readRenderTargetPixels(this.target, 0, 0, width, height, this.pixels);
            for (let y = 0; y < height; y++) this.image.data.set(this.pixels.subarray((height - y - 1) * width * 4, (height - y) * width * 4), y * width * 4);
            const context = this.canvas.getContext("2d");
            if (!context) throw Error("无法创建输出画布");
            context.putImageData(this.image, 0, 0);
            return this.canvas;
        } finally {
            for (const [mesh, material] of materials) mesh.material = material;
            hidden.forEach((node) => {
                node.visible = true;
            });
            scene.overrideMaterial = previous.material;
            scene.background = previous.background;
            scene.fog = previous.fog;
            renderer.toneMapping = previous.tone;
            renderer.setClearColor(previous.clear, previous.alpha);
            renderer.setRenderTarget(previous.target);
            renderer.setViewport(previous.viewport);
            renderer.setScissor(previous.scissor);
            renderer.setScissorTest(previous.scissorTest);
        }
    }
    dispose() {
        this.target.dispose();
        this.normal.dispose();
        this.clay.dispose();
        this.depth?.dispose();
        this.poseGeometry.dispose();
        this.poseMaterial.dispose();
        this.canvas.width = this.canvas.height = 1;
    }
    /** 编码或读取像素完成后归还大缓冲；材质与骨架小缓存继续复用。 */
    release() {
        this.target.setSize(2, 2);
        this.canvas.width = this.canvas.height = 2;
        this.pixels = new Uint8Array(16);
        this.image = new ImageData(2, 2);
    }
}
