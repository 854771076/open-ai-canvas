import { Vector3, type Camera } from "three";

export const PREVIS_NAVIGATION_KEYS = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "KeyR", "KeyF", "ShiftLeft", "ShiftRight"]);

/** 只更新独立观察相机及环绕中心，绝不接收或改写场景摄影机数据。 */
export function advancePrevisFreeView(camera: Camera, target: Vector3, keys: ReadonlySet<string>, delta: number, speed: number) {
    if (!Number.isFinite(delta) || delta <= 0 || !Number.isFinite(speed) || speed <= 0) return;
    const dt = Math.min(delta, 0.05);
    const axis = (positive: string, negative: string) => Number(keys.has(positive)) - Number(keys.has(negative));
    const up = new Vector3(0, 1, 0);
    const offset = target.clone().sub(camera.position);
    offset.applyAxisAngle(up, axis("KeyQ", "KeyE") * dt * 1.25);
    const forward = new Vector3(offset.x, 0, offset.z);
    if (forward.lengthSq() < 0.000001) forward.set(0, 0, -1);
    forward.normalize();
    const right = forward.clone().cross(up);
    const movement = forward.multiplyScalar(axis("KeyW", "KeyS")).addScaledVector(right, axis("KeyD", "KeyA")).addScaledVector(up, axis("KeyR", "KeyF"));
    if (movement.lengthSq() > 0) camera.position.add(movement.normalize().multiplyScalar(dt * speed * (keys.has("ShiftLeft") || keys.has("ShiftRight") ? 3 : 1)));
    target.copy(camera.position).add(offset);
    camera.lookAt(target);
    camera.updateMatrixWorld();
}
