import { describe, expect, test } from "bun:test";
import { PerspectiveCamera, Vector3 } from "three";
import { advancePrevisFreeView } from "../src/lib/canvas/previs/previs-free-navigation";

function navigate(keys: string[], fps = 60) {
    const camera = new PerspectiveCamera();
    camera.position.set(0, 1, 5);
    const target = new Vector3(0, 1, 0);
    for (let index = 0; index < fps; index++) advancePrevisFreeView(camera, target, new Set(keys), 1 / fps, 3);
    return { camera, target };
}

describe("自由观察相机漫游", () => {
    test("移动以米每秒计算，不因刷新率变化", () => {
        expect(navigate(["KeyW"], 30).camera.position.z).toBeCloseTo(2, 8);
        expect(navigate(["KeyW"], 60).camera.position.z).toBeCloseTo(2, 8);
    });
    test("斜向和升降组合保持速度归一化，Shift 显式加速", () => {
        const initial = new Vector3(0, 1, 5);
        expect(navigate(["KeyW", "KeyD", "KeyR"]).camera.position.distanceTo(initial)).toBeCloseTo(3, 8);
        expect(navigate(["KeyW", "ShiftLeft"]).camera.position.distanceTo(initial)).toBeCloseTo(9, 8);
    });
    test("转向不移动观察位置，目标距离保持，退出后可继续环绕", () => {
        const { camera, target } = navigate(["KeyQ"]);
        expect(camera.position.toArray()).toEqual([0, 1, 5]);
        expect(target.distanceTo(camera.position)).toBeCloseTo(5, 8);
        expect(target.x).toBeLessThan(0);
    });
    test("无按键或相反按键抵消，非法时间不产生 NaN", () => {
        expect(navigate([]).camera.position.toArray()).toEqual([0, 1, 5]);
        expect(navigate(["KeyW", "KeyS"]).camera.position.toArray()).toEqual([0, 1, 5]);
        const { camera, target } = navigate([]);
        advancePrevisFreeView(camera, target, new Set(["KeyW"]), NaN, 3);
        expect(camera.position.toArray()).toEqual([0, 1, 5]);
    });
});
