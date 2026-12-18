import { expect, test } from "bun:test";
import { Box3, PerspectiveCamera, Vector3 } from "three";
import { CameraGuide } from "../director-desk/src/core/editor/camera-guide";

test("摄像机辅助框限制在机位附近，保留真实拍摄裁剪和投影", () => {
    for (const far of [2000, 12000]) {
        const camera = new PerspectiveCamera(45, 16 / 9, 0.025, far);
        camera.position.set(12, 4, 8);
        camera.lookAt(0, 1, 0);
        camera.updateMatrixWorld(true);
        const projection = camera.projectionMatrix.clone();
        const inverse = camera.projectionMatrixInverse.clone();
        const guide = new CameraGuide(camera);
        const bounds = new Box3().setFromBufferAttribute(guide.geometry.getAttribute("position"));
        expect(bounds.min.z).toBeCloseTo(-3);
        expect(bounds.getSize(new Vector3()).length()).toBeLessThan(7);
        expect(camera.far).toBe(far);
        expect(camera.projectionMatrix.equals(projection)).toBe(true);
        expect(camera.projectionMatrixInverse.equals(inverse)).toBe(true);
        expect(guide.matrix).toBe(guide.camera.matrixWorld);
        expect(guide.camera.matrixWorld.equals(camera.matrixWorld)).toBe(true);
        guide.dispose();
    }
});

test("辅助框跟随机位移动、焦距及画幅变化，近裁剪面大于辅助长度也不翻转", () => {
    const camera = new PerspectiveCamera(45, 16 / 9, 0.025, 12000);
    const guide = new CameraGuide(camera);
    const initial = new Box3().setFromBufferAttribute(guide.geometry.getAttribute("position"));
    camera.aspect = 9 / 16;
    camera.setFocalLength(85);
    camera.near = 5;
    camera.position.set(-4, 2, 9);
    camera.lookAt(0, 1, 0);
    camera.updateMatrixWorld(true);
    guide.update();
    const bounds = new Box3().setFromBufferAttribute(guide.geometry.getAttribute("position"));
    expect(bounds.max.x).toBeLessThan(initial.max.x);
    expect(bounds.min.z).toBeCloseTo(-3);
    expect(guide.camera.near).toBeLessThan(guide.camera.far);
    expect(guide.camera.matrixWorld.equals(camera.matrixWorld)).toBe(true);
    expect(camera.near).toBe(5);
    expect(camera.far).toBe(12000);
    guide.dispose();
});
