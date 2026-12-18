import { Group, Quaternion, Vector3, type Object3D } from "three";
import type { PrevisMannequin } from "@/lib/canvas/previs/previs-mannequin";
import { evaluatePrevisActorPose } from "@/lib/canvas/previs/previs-motion";
import type { Entity, Project } from "../model.ts";
import { assertWorldActor } from "./actor-model.ts";
import { SkeletalRuntime } from "../resources/skeletal-animation.ts";
import { worldActorLocomotion } from "./actor-locomotion.ts";
import { entityScaleAt } from "../animation/entity-scale.ts";
import { actorLiftAt } from "./actor-lift.ts";
import { worldActorTravel } from "./actor-travel.ts";
import { createPrevisFlyingSword } from "@/lib/canvas/previs/previs-flying-sword";
import { disposePrevisObject3D } from "@/lib/canvas/previs/previs-resources";

interface ActorInstance {
    root: Group;
    mannequin: PrevisMannequin;
    skeleton: SkeletalRuntime;
    color: string;
    sword?: Group;
}

/** 世界人偶复用原蒙皮、规范骨架和贴地，外层变换继续交给V3；模板只读共享。 */
export class WorldActors {
    private template: Object3D | null = null;
    private instances = new Map<string, ActorInstance>();
    private build: typeof import("@/lib/canvas/previs/previs-mannequin").buildPrevisMannequin | null = null;
    constructor(private load?: () => Promise<Object3D>) {}
    async prepare(project: Pick<Project, "entities">, signal?: AbortSignal) {
        if (!project.entities.some((entity) => entity.worldActor)) return;
        signal?.throwIfAborted();
        const module = await import("@/lib/canvas/previs/previs-mannequin");
        this.build = module.buildPrevisMannequin;
        this.template ??= await (this.load ? this.load() : module.loadPrevisMannequinTemplate());
        signal?.throwIfAborted();
    }
    assertReady(project: Pick<Project, "entities">) {
        if (project.entities.some((entity) => entity.worldActor) && !this.template) throw Error("世界人偶模板尚未加载，请重试工程加载");
    }
    create(entity: Entity) {
        assertWorldActor(entity);
        if (!this.template || !this.build || !entity.worldActor) throw Error("世界人偶模板尚未加载");
        this.remove(entity.id);
        const actor = entity.worldActor,
            source = entity.previs?.type === "object" ? entity.previs.extra : undefined;
        const mannequin = this.build({ template: this.template, archetype: actor.archetype, profile: actor.profile, color: entity.color, castShadow: source?.castShadow ?? true, receiveShadow: source?.receiveShadow ?? true });
        const root = new Group();
        root.add(mannequin.root);
        const instance = { root, mannequin, skeleton: new SkeletalRuntime(mannequin.bones.hips), color: "" };
        this.instances.set(entity.id, instance);
        this.sample(entity, false, 0);
        return root;
    }
    sample(entity: Entity, monochrome: boolean, time: number) {
        const entry = this.instances.get(entity.id),
            actor = entity.worldActor;
        if (!entry || !actor) throw Error("世界人偶实例不存在");
        // 贴地和重定向会读取父级世界矩阵；动态比例必须先于原人偶同步生效。
        entry.root.scale.fromArray(entityScaleAt(entity, time));
        entry.skeleton.restore();
        const travel = worldActorTravel(entity, time);
        const movement = worldActorLocomotion(entity.path, time, actorLiftAt(actor.lift, time));
        movement.travel = travel;
        const pose = evaluatePrevisActorPose({ pose: actor.pose, keyframes: [], motions: actor.motions }, time, movement);
        entry.mannequin.applyPose(pose, false);
        entry.skeleton.apply(actor.skeletalAnimation, time, false);
        // 原人偶会在层叠完成后归一化规范骨骼，再重定向到可见蒙皮。
        Object.values(entry.mannequin.bones).forEach((bone) => bone.quaternion.normalize());
        entry.mannequin.sync();
        // 首次需要御剑时才分配模型；往返跳播复用同一实例，移除演员时一起释放。
        const swordVisible = travel?.style === "sword_fly" && travel.weight > 0.05;
        if (swordVisible && !entry.sword) {
            entry.sword = createPrevisFlyingSword();
            entry.root.add(entry.sword);
        }
        if (entry.sword) {
            entry.sword.visible = swordVisible;
            entry.sword.position.y = Math.max(0, pose.lift) * actor.profile.height + Math.max(0, pose.worldLift) - 0.02;
        }
        const color = monochrome ? "#d9dcd7" : entity.color;
        if (entry.color !== color) {
            entry.mannequin.setColor(color, false);
            entry.color = color;
        }
    }
    handFrame(entityId: string, hand: "left" | "right") {
        const node = this.instances.get(entityId)?.mannequin.joints[`${hand}Hand`];
        if (!node) throw Error("世界人偶手部不存在");
        node.updateWorldMatrix(true, false);
        return { position: node.getWorldPosition(new Vector3()), rotation: node.getWorldQuaternion(new Quaternion()) };
    }
    remove(id: string) {
        const entry = this.instances.get(id);
        if (!entry) return false;
        this.instances.delete(id);
        entry.skeleton.restore();
        entry.mannequin.dispose();
        if (entry.sword) disposePrevisObject3D(entry.sword);
        entry.root.removeFromParent();
        entry.root.clear();
        return true;
    }
    clearInstances() {
        for (const id of this.instances.keys()) this.remove(id);
    }
    dispose() {
        this.clearInstances();
        this.template = null;
        this.build = null;
    }
}
