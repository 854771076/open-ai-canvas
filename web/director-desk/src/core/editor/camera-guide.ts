import { CameraHelper, PerspectiveCamera } from "three";

/** 编辑视锥只表达机位朝向和视角，不能沿真实远裁剪面延伸数千米。 */
export class CameraGuide extends CameraHelper {
    private sourceCamera?: PerspectiveCamera;

    constructor(camera: PerspectiveCamera) {
        super(camera.clone());
        this.sourceCamera = camera;
        this.update();
    }

    override update() {
        const camera = this.camera as PerspectiveCamera;
        if (this.sourceCamera) camera.copy(this.sourceCamera, false);
        camera.far = Math.min(camera.far, 3);
        camera.near = Math.min(camera.near, 0.1, camera.far / 2);
        camera.updateProjectionMatrix();
        super.update();
    }
}
