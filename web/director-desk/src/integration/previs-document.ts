import type { PrevisAspectRatio, PrevisCamera, PrevisLight, PrevisObject, PrevisScene, PrevisShot, PrevisTransform } from "@/types/previs";
import { PREVIS_CAMERA_MOVE_IDS } from "@/types/previs";
import { resolvePrevisCatalogProp } from "@/lib/canvas/previs/previs-prop-catalog";
import { createPrevisObject, resolvePrevisActorColor } from "@/lib/canvas/previs/previs-scene";
import { preserveDirectorOutputReferences } from "@/lib/canvas/previs/previs-session";
import { PREVIS_DEFAULT_ASPECT_RATIO, previsHorizontalFov } from "@/lib/canvas/previs/previs-optics";
import { defaultLight, defaultLighting, type PanoramaConfig } from "../core/lighting/model.ts";
import { clone, entity, type Entity } from "../core/model.ts";
import { readSceneDocument, type SceneDocument, type SceneEntry } from "../core/scenes/sequence-project.ts";
import type { WorldAsset } from "../core/world/model.ts";
import type { ExternalModel, ModelResource } from "../core/resources/project-resources.ts";
import { resourceFileUrl } from "@/services/api/resources";
import { migratedCameraPath } from "./previs-camera-path.ts";
import { migratedObjectPath, migratedObjectRotation, migratedObjectScale } from "./previs-object-path.ts";
import { migratedModelMotion } from "./previs-native-motion.ts";
import { migratedSkeletalAnimation } from "./previs-skeletal-animation.ts";
import { migratedWorldActor } from "./previs-world-actor.ts";
import { isPrevisStandardActor } from "@/lib/canvas/previs/previs-mannequin-profile";
import { worldActorHeight } from "../core/world/actor-model.ts";

function transform(item: Entity): PrevisTransform {
    return { position: [...item.position], rotation: [...item.rotation], scale: [...item.scale] };
}

function sourceObject(object: PrevisObject, duration: number): Entity {
    const actor = object.kind === "actor" || object.primitive === "character";
    const worldActor = migratedWorldActor(object);
    let asset: string;
    let worldAsset: WorldAsset | undefined;
    let external: ExternalModel | undefined;
    if (object.kind === "model" && object.storageKey?.startsWith("resource:")) {
        const resourceId = object.storageKey.slice("resource:".length);
        asset = "external-model";
        external = { resourceId: `canvas-model:${resourceId}`, appearance: "original", unitScale: 1, orientation: [0, 0, 0], ...(object.meshEditable ? { origin: "source" } : { normalization: "previs" }) };
        const skeletalAnimation = migratedSkeletalAnimation(object);
        if (skeletalAnimation) external.skeletalAnimation = skeletalAnimation;
    } else if (actor) {
        if (!worldActor) throw Error(`演员「${object.name}」引用的外部模型尚待适配，不能替换为白模`);
        asset = "world:actor";
    } else if (object.kind === "prop" && object.propId) {
        asset = `world:${object.propId}`;
        worldAsset = { type: "prop", propId: object.propId, variant: object.variant ?? 0, params: clone(object.params ?? {}) };
    } else if (object.kind === "layout" && object.layout) {
        asset = "world:layout";
        worldAsset = { type: "layout", layout: clone(object.layout) };
    } else if (object.kind === "sculpt" && object.sculpt) {
        asset = "world:sculpt";
        worldAsset = { type: "sculpt", recipe: clone(object.sculpt) };
    } else if (object.kind === "mesh" && object.mesh) {
        asset = "world:mesh";
        worldAsset = { type: "mesh", mesh: clone(object.mesh) };
    } else if (object.kind === "primitive" && object.primitive && object.primitive !== "character") {
        asset = "world:primitive";
        worldAsset = { type: "primitive", primitive: object.primitive };
    } else throw Error(`模型「${object.name}」需要先解析正式资源，不能用占位模型替换`);
    const value = entity(actor ? "actor" : "prop", asset, object.name, [...object.transform.position]);
    value.id = object.id;
    value.rotation = [...object.transform.rotation];
    value.scale = [...object.transform.scale];
    if (worldActor) {
        value.worldActor = worldActor;
        value.height = worldActorHeight(worldActor);
        value.face = "fixed";
    }
    value.path = migratedObjectPath(object);
    value.clips = migratedModelMotion(object, duration);
    if (value.path) {
        // 旧求值器在首帧之前使用首帧完整变换，不能恢复成未参与播放的静态基座。
        value.rotation = [...object.keyframes[0].transform.rotation];
        value.scale = [...object.keyframes[0].transform.scale];
        value.scaleAnimation = migratedObjectScale(object);
        const rotation = migratedObjectRotation(object);
        if (rotation) {
            value.rotationAnimation = rotation;
            value.rotation = [0, 0, 0];
        }
    }
    value.color = worldActor ? resolvePrevisActorColor(object.color) : object.color;
    value.visible = object.visible;
    if (worldAsset) value.worldAsset = worldAsset;
    if (external) value.external = external;
    const {
        id: _id,
        name: _name,
        color: _color,
        visible: _visible,
        transform: _transform,
        keyframes: _keyframes,
        motionPath: _motionPath,
        motionClips: _motionClips,
        activeMotionClipId: _activeMotionClipId,
        propId: _propId,
        variant: _variant,
        params: _params,
        layout: _layout,
        sculpt: _sculpt,
        mesh: _mesh,
        ...extra
    } = object;
    value.previs = { type: "object", extra: clone(extra) };
    // 未启用的文件动画目录仅是加载缓存；活动表演只保存在原生 clips，不能形成第二份主数据。
    if (!object.activeMotionClipId && object.motionClips) value.previs.extra.motionClips = clone(object.motionClips);
    if (external) delete value.previs.extra.url;
    if (external?.skeletalAnimation) {
        for (const key of ["rig", "boneTracks", "boneOverrides", "pose"] as const) delete value.previs.extra[key];
    }
    if (worldActor) {
        for (const key of ["archetype", "actorProfile", "pose", "motions", "travels", "rig", "boneTracks", "boneOverrides", "url"] as const) delete value.previs.extra[key];
    }
    return value;
}

function sourceCamera(camera: PrevisCamera): Entity {
    const value = entity("camera", "camera", camera.name, [...camera.transform.position]);
    value.id = camera.id;
    value.rotation = [...camera.transform.rotation];
    value.scale = [...camera.transform.scale];
    value.camera!.focal = camera.focalLength;
    value.camera!.target = [...camera.target];
    value.camera!.upRotation = { keys: camera.keyframes.map((key) => ({ id: key.id, time: key.time, rotation: [...key.transform.rotation], ...(key.easing ? { easing: key.easing } : {}) })) };
    value.path = migratedCameraPath(camera);
    if (camera.moves) value.camera!.worldMoves = clone(camera.moves);
    const { id: _id, name: _name, transform: _transform, target: _target, focalLength: _focalLength, moves: _moves, keyframes: _keyframes, motionPath: _motionPath, ...extra } = camera;
    value.previs = { type: "camera", importedFocal: camera.focalLength, extra: clone(extra) };
    return value;
}

const lightAssets = { directional: "light-sun", point: "light-point", spot: "light-spot", ambient: "light-ambient" } as const;
function sourceLight(light: PrevisLight): Entity {
    const value = entity("prop", lightAssets[light.type], light.name, [...light.transform.position]);
    value.id = light.id;
    value.rotation = [...light.transform.rotation];
    value.scale = [...light.transform.scale];
    value.color = light.color;
    value.light = {
        ...defaultLight(value.asset),
        intensity: light.intensity,
        shadows: light.castShadow,
        ...(light.angle === undefined ? {} : { angle: (light.angle * 180) / Math.PI }),
        ...(light.penumbra === undefined ? {} : { penumbra: light.penumbra }),
    };
    const { id: _id, name: _name, transform: _transform, color: _color, intensity: _intensity, ...extra } = light;
    value.previs = { type: "light", extra: clone(extra) };
    return value;
}

/** 旧场景只在第一次打开时迁移；随后直接读取原生文档，不反复重建或清除编辑历史。 */
export function migratePrevisDocument(scene: PrevisScene): SceneDocument {
    if (scene.directorDocument !== undefined) {
        const document = readSceneDocument(preserveDirectorOutputReferences(scene, scene).directorDocument);
        if (document.previs?.id !== scene.id) throw Error("导演工程与当前画布场景不匹配");
        return document;
    }
    if (!scene.shots.length || !scene.cameras.length) throw Error("导演工程至少需要一个镜头和机位");
    // 迁移必须能真实播放已有运动；只把关键帧藏入元数据会让保存看似成功、画面实际退化。
    const unsupported: string[] = [];
    let panorama: PanoramaConfig | undefined;
    if (scene.environment?.mode === "panorama") {
        const environment = scene.environment;
        const resourceId = environment.storageKey?.match(/^resource:([\p{L}\p{N}_:.-]{1,160})$/u)?.[1];
        if (!resourceId) unsupported.push("全景背景缺少正式图片资源，请先保存素材");
        else if (environment.opacity !== undefined && environment.opacity !== 1) unsupported.push("全景背景的透明混合");
        else
            panorama = {
                canvasResourceId: resourceId,
                name: "迁入的全景背景",
                ...(environment.sourceNodeId ? { sourceNodeId: environment.sourceNodeId } : {}),
                rotationY: environment.rotationY ?? 0,
                intensity: 2 ** (environment.exposure ?? 0),
                useAsLighting: environment.useAsLighting ?? false,
                lightingIntensity: environment.lightingIntensity ?? 0.2,
            };
    }
    for (const object of scene.objects) {
        // 旧加载器会为静态模型缓存 rig 和动画目录；未启用的目录不是已编排的表演。
        const staticResourceModel = object.kind === "model" && object.storageKey?.startsWith("resource:");
        const standardActor = isPrevisStandardActor(object);
        try {
            migratedObjectPath(object);
            migratedObjectRotation(object);
            migratedModelMotion(object, Math.max(...scene.shots.map((shot) => shot.duration)));
            migratedSkeletalAnimation(object);
            migratedWorldActor(object);
        } catch (error) {
            unsupported.push(error instanceof Error ? error.message : `「${object.name}」的对象位置时间线`);
        }
        if (
            (!standardActor && object.motions?.length) ||
            (!standardActor && object.travels?.length) ||
            (!staticResourceModel && object.motionClips?.length) ||
            (!staticResourceModel && !standardActor && (object.boneTracks?.length || Object.keys(object.boneOverrides ?? {}).length))
        )
            unsupported.push(`「${object.name}」的动作或骨骼时间线`);
        if (!staticResourceModel && !standardActor && object.pose && !["neutral", "stand"].includes(object.pose)) unsupported.push(`「${object.name}」的 ${object.pose} 姿态`);
        if ((object.rig || object.actorProfile) && !staticResourceModel && !standardActor) unsupported.push(`「${object.name}」的角色绑定或体型`);
    }
    for (const camera of scene.cameras) {
        try {
            migratedCameraPath(camera);
        } catch (error) {
            unsupported.push(error instanceof Error ? error.message : `「${camera.name}」的机位时间线`);
        }
    }
    // 镜头设计标签不参与旧视口求值；保留在previsShot中，不将其误判为未迁移的运动。
    for (const shot of scene.shots) if (!PREVIS_CAMERA_MOVE_IDS.includes(shot.cameraMove)) unsupported.push(`「${shot.name}」的镜头设计标签无效`);
    if (unsupported.length) throw Error(`以下能力尚未完成 V3 迁移：${unsupported.join("、")}。原工程未改动，请返回原世界引擎继续编辑`);
    const { objects, cameras, lights, shots, activeShotId, directorDocument: _directorDocument, markers, paths, ...context } = scene;
    if (panorama) delete context.environment;
    const entities = [...objects.map((object) => sourceObject(object, Math.max(...shots.map((shot) => shot.duration)))), ...cameras.map(sourceCamera), ...lights.map(sourceLight)];
    const resources = new Map<string, ModelResource>();
    for (const value of entities) {
        if (!value.external) continue;
        const id = value.external.resourceId;
        if (!resources.has(id)) resources.set(id, { id, name: value.name, canvasResourceId: id.slice("canvas-model:".length), source: "canvas-resource", copyright: "", license: "用户素材" });
    }
    const document: SceneDocument = {
        format: "director-desk",
        version: 3,
        name: scene.title,
        projectId: scene.id,
        activeSceneId: activeShotId,
        resources: [...resources.values()],
        previs: clone(context),
        scenes: shots.map((shot) => {
            const { id, name, duration, fps, aspectRatio, ...metadata } = shot;
            return {
                id,
                name,
                previsShot: { ...clone(metadata), ...(aspectRatio === undefined ? { implicitAspect: true } : { originalAspect: aspectRatio }) },
                state: {
                    duration,
                    fps,
                    aspect: aspectRatio === "auto" ? "16:9" : (aspectRatio ?? PREVIS_DEFAULT_ASPECT_RATIO),
                    room: { enabled: false, width: 8, depth: 6, height: 2.8 },
                    entities: clone(entities).map((entity) => {
                        // 旧活动文件动画在每个独立镜头都持续采样，不能沿用另一镜头的结束时间。
                        entity.clips.forEach((clip) => {
                            if (clip.action === "native") clip.end = duration;
                        });
                        return entity;
                    }),
                    cuts: [{ time: 0, cameraId: shot.cameraId }],
                    references: [],
                    ...(markers !== undefined || paths !== undefined ? { blocking: { markers: clone(markers ?? []), paths: clone(paths ?? []) } } : {}),
                    lighting: { ...defaultLighting(), defaultLights: false, ambient: scene.environmentIntensity, background: scene.background, ...(panorama ? { panorama: clone(panorama) } : {}) },
                    ...(scene.world ? { world: clone(scene.world) } : {}),
                },
            };
        }),
    };
    return readSceneDocument(document);
}

function projectedObject(value: Entity): PrevisObject {
    const extra = value.previs?.type === "object" ? clone(value.previs.extra) : undefined;
    const object: PrevisObject = {
        ...createPrevisObject("box", value.name, value.position, value.color),
        ...extra,
        id: value.id,
        name: value.name,
        color: value.color,
        visible: value.visible,
        transform: transform(value),
    };
    const asset = value.worldAsset;
    if (value.external) {
        const id = value.external.resourceId;
        if (!id.startsWith("canvas-model:")) throw Error(`「${value.name}」需要先保存为正式画布模型素材`);
        const resourceId = id.slice("canvas-model:".length);
        Object.assign(object, { kind: "model", primitive: undefined, storageKey: `resource:${resourceId}`, url: resourceFileUrl(resourceId) });
    } else if (asset?.type === "prop") Object.assign(object, { kind: "prop", primitive: undefined, propId: asset.propId, variant: asset.variant, params: clone(asset.params) });
    else if (asset?.type === "primitive") Object.assign(object, { kind: "primitive", primitive: asset.primitive });
    else if (asset?.type === "layout") Object.assign(object, { kind: "layout", primitive: undefined, layout: clone(asset.layout) });
    else if (asset?.type === "sculpt") Object.assign(object, { kind: "sculpt", primitive: undefined, sculpt: clone(asset.recipe) });
    else if (asset?.type === "mesh") Object.assign(object, { kind: "mesh", primitive: undefined, mesh: clone(asset.mesh) });
    else if (value.kind === "actor") Object.assign(object, { kind: "actor", primitive: "character" });
    else if (resolvePrevisCatalogProp(`shotloom-${value.asset}`)) Object.assign(object, { kind: "prop", primitive: undefined, propId: `shotloom-${value.asset}` });
    else if (!extra) throw Error(`「${value.name}」的原生资产暂未提供画布读取视图`);
    if (extra?.kind === "prop" && extra.primitive === undefined) delete object.primitive;
    if (value.worldActor) Object.assign(object, { archetype: value.worldActor.archetype, actorProfile: clone(value.worldActor.profile), pose: value.worldActor.pose, motions: clone(value.worldActor.motions ?? []) });
    // 旧工程未显式指定的可选字段不在首次迁移时凭空补值。
    if (extra && !Object.hasOwn(extra, "castShadow")) delete (object as Partial<PrevisObject>).castShadow;
    return object;
}

function projectedCamera(value: Entity): PrevisCamera {
    const source = value.previs?.type === "camera" ? value.previs.extra : undefined;
    const config = value.camera!;
    const fov = value.previs?.type === "camera" && value.previs.importedFocal === config.focal && source ? source.fov : previsHorizontalFov(config.focal);
    return {
        aperture: 2.8,
        focusDistance: 5,
        near: 0.05,
        far: 12000,
        keyframes: [],
        ...clone(source),
        moves: config.worldMoves ? clone(config.worldMoves) : undefined,
        fov,
        id: value.id,
        name: value.name,
        transform: transform(value),
        target: [...config.target],
        focalLength: config.focal,
    };
}

function projectedLight(value: Entity): PrevisLight {
    const source = value.previs?.type === "light" ? value.previs.extra : undefined;
    const config = value.light!;
    const type = value.asset === "light-ambient" ? "ambient" : value.asset === "light-sun" ? "directional" : value.asset === "light-spot" ? "spot" : "point";
    return {
        ...clone(source),
        type,
        castShadow: config.shadows,
        id: value.id,
        name: value.name,
        color: value.color,
        transform: transform(value),
        intensity: typeof config.intensity === "number" ? config.intensity : (config.intensity.keys[0]?.value ?? 0),
        ...(type === "spot" ? { angle: (config.angle * Math.PI) / 180, penumbra: config.penumbra } : {}),
    };
}

function projectedShot(entry: SceneEntry): PrevisShot {
    const source = entry.previsShot;
    const { originalAspect, implicitAspect, ...metadata } = source ?? {};
    const aspect = originalAspect === "auto" && entry.state.aspect === "16:9" ? "auto" : entry.state.aspect;
    const cameraId = entry.state.cuts[0]?.cameraId ?? entry.state.entities.find((item) => item.kind === "camera")?.id;
    if (!cameraId) throw Error(`「${entry.name}」缺少输出机位`);
    return {
        shotSize: "wide",
        cameraMove: "static",
        prompt: "",
        ...clone(metadata),
        id: entry.id,
        name: entry.name,
        duration: entry.state.duration,
        fps: entry.state.fps as PrevisShot["fps"],
        cameraId,
        ...(implicitAspect && entry.state.aspect === PREVIS_DEFAULT_ASPECT_RATIO ? {} : { aspectRatio: aspect as PrevisAspectRatio }),
    };
}

/** 派生视图服务旧画布合同；完整原生文档随保存传递，未映射的原生能力不在这里被丢弃。 */
export function projectPrevisScene(input: SceneDocument, updatedAt?: string): PrevisScene {
    const document = readSceneDocument(input);
    if (!document.previs?.id) throw Error("导演工程尚未绑定真实画布场景");
    delete (document.previs as Partial<PrevisScene>).markers;
    delete (document.previs as Partial<PrevisScene>).paths;
    const scene = document.scenes.find((entry) => entry.id === document.activeSceneId)!;
    const value: PrevisScene = {
        ...clone(document.previs),
        title: document.name,
        background: scene.state.lighting?.background ?? document.previs.background,
        environmentIntensity: typeof scene.state.lighting?.ambient === "number" ? scene.state.lighting.ambient : document.previs.environmentIntensity,
        objects: scene.state.entities.filter((item) => !item.camera && !item.light).map(projectedObject),
        cameras: scene.state.entities.filter((item) => item.camera).map(projectedCamera),
        lights: scene.state.entities.filter((item) => item.light).map(projectedLight),
        shots: document.scenes.map(projectedShot),
        activeShotId: scene.id,
        directorDocument: document,
        ...(updatedAt ? { updatedAt } : {}),
    };
    if (scene.state.world) value.world = clone(scene.state.world);
    else delete value.world;
    if (scene.state.blocking) {
        value.markers = clone(scene.state.blocking.markers);
        value.paths = clone(scene.state.blocking.paths);
    }
    const panorama = scene.state.lighting?.panorama;
    if (panorama)
        value.environment = {
            mode: "panorama",
            storageKey: `resource:${panorama.canvasResourceId}`,
            url: resourceFileUrl(panorama.canvasResourceId),
            ...(panorama.sourceNodeId ? { sourceNodeId: panorama.sourceNodeId } : {}),
            rotationY: panorama.rotationY,
            opacity: 1,
            exposure: Math.log2(panorama.intensity),
            useAsLighting: panorama.useAsLighting,
            lightingIntensity: panorama.lightingIntensity,
        };
    else if (value.environment?.mode === "panorama") delete value.environment;
    return value;
}
