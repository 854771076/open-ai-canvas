import { Quaternion, type Object3D } from "three";
import { assertEasing, eased, type Easing } from "../animation/channels.ts";

export type BoneQuaternion = [number, number, number, number];
export interface SkeletalKey {
    id: string;
    time: number;
    rotation: BoneQuaternion;
    easing?: Easing;
}
export interface SkeletalTrack {
    id: string;
    name: string;
    /** 姿势相对文件静置骨骼叠加；播放文件动作时暂停这一层。 */
    delta?: BoneQuaternion;
    /** 静态覆盖和关键帧都是骨骼局部绝对旋转，优先于文件动画。 */
    override?: BoneQuaternion;
    keys: SkeletalKey[];
}
export interface SkeletalAnimation {
    tracks: SkeletalTrack[];
}
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const quaternion = (value: unknown) => Array.isArray(value) && value.length === 4 && value.every((item) => typeof item === "number" && Number.isFinite(item)) && Math.abs(Math.hypot(...value) - 1) < 1e-4;

/** 四元数不能按欧拉逐轴转换；无效引用在加载正式文件后再次验证。 */
export function assertSkeletalAnimation(value: unknown): asserts value is SkeletalAnimation | undefined {
    if (value === undefined) return;
    if (!record(value) || Object.keys(value).some((key) => key !== "tracks") || !Array.isArray(value.tracks) || !value.tracks.length || value.tracks.length > 128) throw Error("骨骼轨道需要1至128个绑定");
    const ids = new Set<string>(),
        names = new Set<string>();
    let count = 0;
    for (const track of value.tracks) {
        if (
            !record(track) ||
            Object.keys(track).some((key) => !["id", "name", "delta", "override", "keys"].includes(key)) ||
            typeof track.id !== "string" ||
            !track.id ||
            track.id.length > 200 ||
            ids.has(track.id) ||
            typeof track.name !== "string" ||
            !track.name ||
            track.name.length > 200 ||
            names.has(track.name) ||
            !Array.isArray(track.keys) ||
            track.keys.length > 4096
        )
            throw Error("骨骼绑定身份、名称或帧数无效");
        ids.add(track.id);
        names.add(track.name);
        for (const field of ["delta", "override"]) if (track[field] !== undefined && !quaternion(track[field])) throw Error("骨骼旋转需要单位四元数");
        const keys = new Set<string>();
        let previous = -Infinity;
        for (const key of track.keys) {
            if (
                !record(key) ||
                Object.keys(key).some((field) => !["id", "time", "rotation", "easing"].includes(field)) ||
                typeof key.id !== "string" ||
                !key.id ||
                key.id.length > 200 ||
                keys.has(key.id) ||
                typeof key.time !== "number" ||
                !Number.isFinite(key.time) ||
                key.time < 0 ||
                key.time <= previous ||
                !quaternion(key.rotation)
            )
                throw Error("骨骼关键帧身份、时间或旋转无效");
            if (key.easing !== undefined) assertEasing(key.easing);
            keys.add(key.id);
            previous = key.time;
        }
        count += track.keys.length;
    }
    if (count > 32768) throw Error("骨骼关键帧总数不能超过32768");
}

/** 起点缓动与原世界引擎一致；首末帧夹持，二分查找避免每帧复制整条轨道。 */
export function skeletalKeyAt(keys: readonly SkeletalKey[], time: number): BoneQuaternion | undefined {
    if (!keys.length) return undefined;
    if (time <= keys[0].time) return keys[0].rotation;
    if (time >= keys.at(-1)!.time) return keys.at(-1)!.rotation;
    let low = 0,
        high = keys.length - 1;
    while (high - low > 1) {
        const middle = (low + high) >>> 1;
        if (keys[middle].time <= time) low = middle;
        else high = middle;
    }
    const a = keys[low],
        b = keys[high];
    // 轨道已校验时间严格递增，保留亚毫秒间隔，避免接近终点时突然跳到末帧。
    const progress = eased((time - a.time) / (b.time - a.time), a.easing ?? "linear");
    return new Quaternion(...a.rotation).slerp(new Quaternion(...b.rotation), progress).toArray() as BoneQuaternion;
}

export function assertSkeletalBindings(animation: SkeletalAnimation | undefined, nodes: readonly { name: string }[]) {
    assertSkeletalAnimation(animation);
    const names = new Set(nodes.map((node) => node.name));
    for (const track of animation?.tracks ?? []) if (!names.has(track.name)) throw Error(`骨骼「${track.name}」不存在于源模型`);
}

/** 每实例缓存名称与静置姿态，不共享可变骨骼；恢复后再采样防止撤销与跳播累积。 */
export class SkeletalRuntime {
    private readonly nodes = new Map<string, { node: Object3D; rest: Quaternion }>();
    private applied = new Map<Object3D, Quaternion>();
    constructor(root: Object3D, rests?: ReadonlyMap<Object3D, Quaternion>) {
        root.traverse((node) => {
            if (node.name && !this.nodes.has(node.name)) this.nodes.set(node.name, { node, rest: (rests?.get(node) ?? node.quaternion).clone() });
        });
    }
    assertBindings(animation?: SkeletalAnimation) {
        assertSkeletalAnimation(animation);
        for (const track of animation?.tracks ?? []) if (!this.nodes.has(track.name)) throw Error(`骨骼「${track.name}」不存在于源模型`);
    }
    restore() {
        for (const [node, rotation] of this.applied) {
            node.quaternion.copy(rotation);
            node.updateMatrix();
        }
        this.applied.clear();
    }
    apply(animation: SkeletalAnimation | undefined, time: number, activeMotion: boolean) {
        this.restore();
        for (const track of animation?.tracks ?? []) {
            const source = this.nodes.get(track.name);
            if (!source) throw Error(`骨骼「${track.name}」不存在于源模型`);
            const rotation = skeletalKeyAt(track.keys, time) ?? track.override;
            if (!rotation && (!track.delta || activeMotion)) continue;
            this.applied.set(source.node, source.node.quaternion.clone());
            if (rotation) source.node.quaternion.fromArray(rotation);
            else source.node.quaternion.copy(source.rest).multiply(new Quaternion(...track.delta!));
            source.node.updateMatrix();
        }
    }
}
