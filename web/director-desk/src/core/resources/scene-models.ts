import * as T from "three";
import { cloneModelResource } from "./model-data.ts";
import { assertInitialPoseBindings } from "../scenes/pose-binding-validation.ts";
import { clone, type Entity, type Project, type Vec3 } from "../model.ts";
import { geometryBounds } from "../spatial/geometry.ts";
import { modelResourceId, type ModelResource } from "./project-resources.ts";
import type { LoadedModel, ModelInstance } from "./model-runtime.ts";
import { assertRigBindings } from "./rig-definition.ts";
import { assertNativeBindings, nativeSample, type AnimationDescriptor } from "./native-animation.ts";
import { ModelMotion } from "./model-motion.ts";
import { RetargetRuntime } from "../animation/retarget-runtime.ts";
import { retargetSetupKey, validateRetargetSetup } from "../animation/retarget-validation.ts";
import { builtinHumanoidSkeleton } from "../animation/builtin-humanoid.ts";
import type { Rig } from "../assets/human-legacy.ts";
import type { FootSurface } from "../animation/foot-grounding.ts";
import { MotionTransitions } from "../animation/motion-transitions.ts";
import { sampleHumanAction, sampleHumanBody } from "../assets/human-animation.ts";
import { usesMaterialTransition } from "../animation/transition-plan.ts";
import { BasicHumanMotion, hasBasicHumanMotion } from "../animation/basic-human-motion.ts";
import { assertModelNodeBindings } from "./model-node-edits.ts";
import { sameModelSource } from "./package-validation.ts";
import { assertSkeletalBindings } from "./skeletal-animation.ts";
import { resolveCanvasModelPackage } from "./canvas-model-resource.ts";
import { WorldActors } from "../world/actors.ts";

// 尺寸摘要使用文件静置姿态；动态骨骼帧不应复制进缓存键或使静态实例重复生成。
const staticBoundsKey = (entity: Entity) => JSON.stringify([entity.external && { ...entity.external, skeletalAnimation: undefined }, entity.kind, entity.kind === "actor" ? entity.height : null]);

/** Prepared sources survive synchronous scene rebuilds and undo; instances never share mutable bones/materials. */
export class SceneModels {
    readonly worldActors = new WorldActors();
    private sources = new Map<string, { model: LoadedModel; resource: ModelResource }>();
    private staticBounds = new Map<string, { resourceId: string; bounds: { min: Vec3; max: Vec3 } | null }>();
    private instances = new Map<string, { instance: ModelInstance; motion: ModelMotion; root: T.Group; sourceHeight: number; poseKey: string; animations: AnimationDescriptor[] }>();
    private preparation = Promise.resolve();
    private retargets = new RetargetRuntime((id) => this.loaded(id));
    private transitions = new MotionTransitions();
    private humanRigs = new Map<string, Rig>();
    private basics?: BasicHumanMotion;
    private validRetargets = new Set<string>();
    private loaded(id: string) {
        const source = this.sources.get(id);
        if (!source) throw Error("动作模型资源尚未加载");
        return source.model;
    }
    private validateRetargets(project: Project, load: (id: string) => LoadedModel, cache = false) {
        for (const entity of project.entities)
            if (entity.clips.some((c) => c.retarget) || hasBasicHumanMotion(entity)) {
                const key = retargetSetupKey(entity);
                if (cache && this.validRetargets.has(key)) continue;
                validateRetargetSetup(entity, load);
                if (cache) this.validRetargets.add(key);
            }
    }
    prepare(project: Project, signal?: AbortSignal) {
        const task = this.preparation.then(() => this.prepareSources(project, signal));
        this.preparation = task.catch(() => {});
        return task;
    }
    private async prepareSources(project: Project, signal?: AbortSignal) {
        const staged = new Map<string, { model: LoadedModel; resource: ModelResource }>();
        try {
            await this.worldActors.prepare(project, signal);
            for (const resource of project.resources ?? []) {
                signal?.throwIfAborted();
                const old = this.sources.get(resource.id);
                if (old && sameModelSource(old.resource, resource)) continue;
                if (old) throw Error("相同模型资源 ID 对应了不同内容");
                try {
                    const data = resource.canvasResourceId ? await resolveCanvasModelPackage(resource.canvasResourceId, signal) : resource.package;
                    if (!data) throw Error("模型缺少文件包或正式资源引用");
                    if (!resource.canvasResourceId && (await modelResourceId(data, signal)) !== resource.id) throw Error("模型资源内容与标识不匹配");
                    const { loadModelPackage } = await import("./model-loader.ts");
                    const model = await loadModelPackage(data, signal);
                    staged.set(resource.id, { model, resource: cloneModelResource(resource) });
                } catch (cause) {
                    if (signal?.aborted) throw cause;
                    throw Error(`模型「${resource.name}」（${resource.canvasResourceId ?? resource.id}）载入失败：${cause instanceof Error ? cause.message : String(cause)}`);
                }
            }
            signal?.throwIfAborted();
            for (const entity of project.entities)
                if (entity.external) {
                    const source = staged.get(entity.external.resourceId) ?? this.sources.get(entity.external.resourceId);
                    if (source) {
                        const info = source.model.inspection;
                        if (!info.meshes) throw Error("独立动作资源不能作为场景模型放置，请应用到已有的人物");
                        assertRigBindings(entity.external.rig, entity.external.defaultPose, info.bones);
                        assertNativeBindings(entity, info.animations, info.nodes);
                        assertModelNodeBindings(entity.external.nodeEdits, info.nodes);
                        assertSkeletalBindings(entity.external.skeletalAnimation, info.nodes);
                    }
                }
            this.validateRetargets(project, (id) => {
                const source = staged.get(id) ?? this.sources.get(id);
                if (!source) throw Error("适配动作资源不存在");
                return source.model;
            });
            staged.forEach((value, id) => this.sources.set(id, value));
        } catch (error) {
            staged.forEach((value) => value.model.dispose());
            throw error;
        }
    }
    assertReady(project: Project) {
        this.worldActors.assertReady(project);
        for (const resource of project.resources ?? []) {
            const source = this.sources.get(resource.id);
            if (!source || !sameModelSource(source.resource, resource)) throw Error("请先完成工程模型资源加载");
        }
        for (const entity of project.entities)
            if (entity.external) {
                const info = this.sources.get(entity.external.resourceId)!.model.inspection;
                if (!info.meshes) throw Error("独立动作资源不能作为场景模型放置，请应用到已有的人物");
                assertRigBindings(entity.external.rig, entity.external.defaultPose, info.bones);
                assertNativeBindings(entity, info.animations, info.nodes);
                assertModelNodeBindings(entity.external.nodeEdits, info.nodes);
                assertSkeletalBindings(entity.external.skeletalAnimation, info.nodes);
            }
        this.validateRetargets(project, (id) => this.loaded(id), true);
        for (const entity of project.entities)
            assertInitialPoseBindings(entity, () => {
                const instance = this.loaded(entity.external!.resourceId).instantiate(),
                    root = new T.Group();
                root.add(new ModelMotion(instance).root);
                return { root, dispose: () => instance.dispose() };
            });
    }
    inspection(resource: ModelResource) {
        const source = this.sources.get(resource.id);
        if (!source) throw Error("模型尚未加载");
        return source.model.inspection;
    }
    nodes(project: Project, entityId: string, options: { path?: string; query?: string; offset?: number; limit?: number } = {}) {
        const e = project.entities.find((e) => e.id === entityId);
        if (!e?.external) throw Error("请选择导入模型实例");
        const info = this.loaded(e.external.resourceId).inspection,
            edits = e.external.nodeEdits ?? {},
            instance = this.instances.get(e.id)?.instance;
        if (!instance) throw Error("模型实例尚未准备");
        const offset = options.offset ?? 0,
            limit = options.limit ?? 30;
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw Error("节点分页参数无效");
        if (options.path !== undefined && !info.nodes.some((n) => n.path === options.path)) throw Error("源模型节点不存在");
        const query = (options.query ?? "").trim().toLocaleLowerCase();
        const matching = info.nodes.filter(
            (n) => (options.path === undefined || n.path === options.path || n.parent === options.path) && (!query || [n.path, n.name, edits[n.path]?.name, edits[n.path]?.category].filter(Boolean).join(" ").toLocaleLowerCase().includes(query)),
        );
        return {
            entityId,
            resourceId: e.external.resourceId,
            total: matching.length,
            offset,
            nextOffset: offset + limit < matching.length ? offset + limit : null,
            nodes: matching.slice(offset, offset + limit).map((n) => ({
                ...n,
                displayName: edits[n.path]?.name ?? n.name,
                category: edits[n.path]?.category ?? "",
                edit: structuredClone(edits[n.path] ?? {}),
                ...instance.nodeState(n.path),
            })),
            coordinates: "origin/bounds 为当前帧世界米；offset 为模型坐标米（对象缩放前），rotation 为节点自身 XYZ 弧度，scale 为源节点倍率。名称和分类不改变源节点路径。",
        };
    }
    bonePosition(entityId: string, path: string) {
        const entry = this.instances.get(entityId);
        if (!entry) throw Error("模型实例不存在");
        return entry.instance.bonePosition(path);
    }
    handFrame(actor: Entity, hand: "left" | "right") {
        const entry = this.instances.get(actor.id),
            bone = entry?.instance.humanoidNodes(actor.external!.rig!)[`${hand}Hand`];
        if (!bone) throw Error("手部骨架尚未准备");
        bone.updateWorldMatrix(true, false);
        return {
            position: bone.getWorldPosition(new T.Vector3()),
            rotation: bone.getWorldQuaternion(new T.Quaternion()).normalize(),
        };
    }
    motionState(entityId: string) {
        return this.instances.get(entityId)?.motion.state() ?? null;
    }
    measure(resource: ModelResource, unitScale: number, orientation: [number, number, number]) {
        const source = this.sources.get(resource.id);
        if (!source) throw Error("模型尚未加载");
        const instance = source.model.instantiate();
        try {
            instance.root.scale.setScalar(unitScale);
            instance.root.rotation.set(...orientation);
            return geometryBounds(instance.root)!.getSize(new T.Vector3()).toArray();
        } finally {
            instance.dispose();
        }
    }
    registerHuman(entity: Entity, rig: Rig, id = entity.id) {
        if (entity.clips.some((c) => c.retarget)) {
            this.retargets.register(id, entity, builtinHumanoidSkeleton(rig, entity));
            this.humanRigs.set(id, rig);
            this.transitions.register(id, rig.root, rig.hips);
        }
    }
    sampleHuman(entity: Entity, time: number, id = entity.id, phase = 0) {
        if (
            this.transitions.sample(id, entity, time, (at) => {
                if (!this.retargets.sample(id, entity, at, phase)) {
                    const sample = usesMaterialTransition(entity, at) ? sampleHumanAction : sampleHumanBody;
                    sample(this.humanRigs.get(id)!, entity, at, phase);
                }
            })
        )
            return true;
        return this.retargets.sample(id, entity, time, phase);
    }
    groundHuman(entity: Entity, time: number, surface: FootSurface, id = entity.id, samplePose?: (entity: Entity, time: number) => void, phase = 0) {
        this.retargets.ground(id, entity, time, surface, samplePose, phase);
    }
    humanContactState(id: string) {
        return this.retargets.contactState(id);
    }
    humanPlantState(id: string) {
        return this.retargets.plantState(id);
    }
    estimateStride(entity: Entity, clipId: string) {
        if (entity.kind !== "crowd") return this.retargets.estimateStride(entity.id, entity, clipId);
        const members = Array.from({ length: entity.count }, (_, index) => ({
            index,
            rig: this.humanRigs.get(`${entity.id}:${index}`),
        }))
            .filter((member) => member.rig)
            .map(({ index, rig }) => ({ index, scale: rig!.root.getWorldScale(new T.Vector3()).z }))
            .sort((a, b) => a.scale - b.scale);
        if (!members.length) throw Error("群演人形骨架尚未准备");
        const sampleMember = members[Math.floor(members.length / 2)].index;
        return {
            ...this.retargets.estimateStride(`${entity.id}:${sampleMember}`, entity, clipId),
            crowd: { sampleMember, count: members.length },
        };
    }
    motionTransitionState(id: string) {
        return this.transitions.state(id);
    }
    removeInstance(id: string, crowdIds: string[] = []) {
        for (const key of [id, ...crowdIds]) {
            this.retargets.remove(key);
            this.transitions.remove(key);
            this.humanRigs.delete(key);
            this.basics?.remove(key);
        }
        const entry = this.instances.get(id);
        if (entry) {
            entry.instance.dispose();
            entry.root.removeFromParent();
            entry.root.clear();
            this.instances.delete(id);
        }
        return !!entry;
    }
    physicsBones(actor: Entity) {
        return actor.external?.rig ? this.instances.get(actor.id)?.instance.humanoidNodes(actor.external.rig) : undefined;
    }
    clearInstances() {
        this.worldActors.clearInstances();
        this.retargets.clear();
        this.transitions.clear();
        this.humanRigs.clear();
        this.basics?.dispose();
        this.basics = undefined;
        this.instances.forEach(({ instance, root }) => {
            instance.dispose();
            root.removeFromParent();
            root.clear();
        });
        this.instances.clear();
    }
    /** 静态尺寸排除对象摆位、旋转和缩放，保留单位、朝向、人物高度及节点精修。 */
    localBounds(entity: Entity): { min: Vec3; max: Vec3 } | null {
        const resourceId = entity.external!.resourceId;
        const key = staticBoundsKey(entity);
        const cached = this.staticBounds.get(key);
        if (cached) return clone(cached.bounds);
        const bounds = this.readStaticModel(entity, (root) => {
            const box = geometryBounds(root);
            return box ? { min: box.min.toArray(), max: box.max.toArray() } : null;
        });
        this.staticBounds.set(key, { resourceId, bounds });
        return clone(bounds);
    }

    /** 读取独立的静态实例，保留单位校正及节点精修；回调不可持有随后释放的材质与节点。 */
    readStaticModel<Result>(entity: Entity, read: (root: T.Group) => Result): Result {
        const { instance, root, height } = this.calibrated(entity);
        try {
            if (entity.kind === "actor") root.scale.setScalar(entity.height / height);
            instance.applyNodeEdits(entity.external!.nodeEdits);
            instance.setAppearance(entity.external!.appearance, entity.color);
            return read(root);
        } finally {
            instance.dispose();
            root.clear();
        }
    }

    /** 按当前工程配置回收历史尺寸，避免大型工程在固定条数缓存中反复驱逐仍在使用的模型。 */
    retainLocalBounds(entities: readonly Entity[]) {
        const keep = new Set(entities.filter((entity) => entity.external).map(staticBoundsKey));
        for (const key of this.staticBounds.keys()) if (!keep.has(key)) this.staticBounds.delete(key);
    }

    private calibrated(entity: Entity) {
        const data = entity.external!,
            source = this.sources.get(data.resourceId);
        if (!source) throw Error("模型尚未加载");
        const instance = source.model.instantiate(),
            motion = new ModelMotion(instance),
            root = new T.Group();
        root.add(motion.root);
        try {
            if (entity.previs?.type === "object") {
                const source = entity.previs.extra;
                instance.root.traverse((child) => {
                    if (child instanceof T.Mesh) {
                        child.castShadow = source.castShadow ?? true;
                        child.receiveShadow = source.receiveShadow ?? true;
                    }
                });
            }
            instance.root.rotation.set(...data.orientation);
            const normalization = data.normalization === "previs" ? 2 / Math.max(...source.model.inspection.bounds.size, 0.001) : 1;
            instance.root.scale.setScalar(data.unitScale * normalization);
            root.updateMatrixWorld(true);
            const bounds = geometryBounds(root)!;
            const height = bounds.max.y - bounds.min.y;
            if (entity.kind === "actor" && height < 1e-6) {
                throw Error("人物模型校正后的高度为零");
            }
            if (data.origin !== "source") instance.root.position.set(-(bounds.min.x + bounds.max.x) / 2, -bounds.min.y, -(bounds.min.z + bounds.max.z) / 2);
            instance.setDefaultPose(data.defaultPose);
            return { instance, motion, root, height };
        } catch (error) {
            instance.dispose();
            root.clear();
            throw error;
        }
    }
    create(entity: Entity): T.Group {
        const data = entity.external!;
        const { instance, motion, root, height } = this.calibrated(entity);
        this.instances.set(entity.id, {
            instance,
            motion,
            root,
            sourceHeight: height,
            poseKey: JSON.stringify(data.defaultPose ?? {}),
            animations: this.loaded(data.resourceId).inspection.animations,
        });
        if (entity.clips.some((c) => c.retarget) || hasBasicHumanMotion(entity)) {
            const skeleton = {
                frame: root,
                bones: instance.humanoidNodes(data.rig!),
                resetReference: () => {
                    motion.reset();
                    instance.setDefaultPose(entity.external!.defaultPose);
                },
            };
            if (entity.clips.some((c) => c.retarget)) this.retargets.register(entity.id, entity, skeleton);
            if (hasBasicHumanMotion(entity)) {
                this.basics ??= new BasicHumanMotion();
                this.basics.register(entity.id, skeleton);
            }
            this.transitions.register(entity.id, root, skeleton.bones.hips);
        }
        return root;
    }
    sample(entity: Entity, monochrome: boolean, time = 0) {
        const entry = this.instances.get(entity.id);
        if (!entry) throw Error("模型实例不存在");
        entry.instance.restoreNodeEdits();
        const factor = entity.kind === "actor" ? entity.height / entry.sourceHeight : 1;
        entry.root.scale.set(...(entity.scale.map((value) => value * factor) as [number, number, number]));
        const poseKey = JSON.stringify(entity.external!.defaultPose ?? {});
        const raw = (at: number) => {
            const animation = nativeSample(entity, at, entry.animations);
            if (this.retargets.sample(entity.id, entity, at)) {
                entry.poseKey = "";
            } else if (animation) {
                entry.motion.sample(animation.index, animation.time, animation.loop, animation.motion);
                entry.poseKey = "";
            } else if (this.basics?.sample(entity, at)) {
                entry.poseKey = "";
            } else if (poseKey !== entry.poseKey) {
                entry.motion.reset();
                entry.instance.setDefaultPose(entity.external!.defaultPose);
                entry.poseKey = poseKey;
            }
        };
        if (this.transitions.sample(entity.id, entity, time, raw)) entry.poseKey = "";
        else raw(time);
        const activeMotion = !!nativeSample(entity, time, entry.animations) || entity.clips.some((clip) => clip.action !== "idle" && clip.start <= time && time < clip.end);
        entry.instance.applySkeletalAnimation(entity.external!.skeletalAnimation, time, activeMotion);
        entry.instance.applyNodeEdits(entity.external!.nodeEdits);
        entry.instance.setAppearance(monochrome ? "white" : entity.external!.appearance, entity.color);
    }
    /** History owns which immutable sources must remain available for synchronous undo. */
    retain(projects: readonly { resources?: readonly { id: string }[] }[]) {
        const keep = new Set(projects.flatMap((project) => (project.resources ?? []).map((r) => r.id)));
        for (const [key, entry] of this.staticBounds) if (!keep.has(entry.resourceId)) this.staticBounds.delete(key);
        for (const [id, entry] of this.sources)
            if (!keep.has(id)) {
                entry.model.dispose();
                this.sources.delete(id);
            }
    }
    dispose() {
        this.worldActors.dispose();
        this.clearInstances();
        this.sources.forEach((entry) => entry.model.dispose());
        this.sources.clear();
        this.staticBounds.clear();
        this.validRetargets.clear();
    }
}
