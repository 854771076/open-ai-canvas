import { MeshDepthMaterial, PerspectiveCamera } from "three";

/** 固定米制深度，近白远黑；同一段视频不逐帧归一化，避免控制图闪烁。 */
export function createPrevisDepthMaterial(near: number, far: number) {
    if (!Number.isFinite(near) || !Number.isFinite(far) || near < 0 || far <= near) throw new Error("深度范围必须满足 0 ≤ 近端 < 远端");
    const material = new MeshDepthMaterial();
    let captureNear = 0.05;
    let captureFar = 500;
    material.onBeforeCompile = (shader) => {
        shader.uniforms.depthNear = { value: near };
        shader.uniforms.depthFar = { value: far };
        shader.uniforms.captureNear = { value: captureNear };
        shader.uniforms.captureFar = { value: captureFar };
        material.userData.depthUniforms = shader.uniforms;
        shader.fragmentShader = `uniform float depthNear; uniform float depthFar; uniform float captureNear; uniform float captureFar;\n${shader.fragmentShader}`.replace(
            "1.0 - fragCoordZ",
            "1.0 - clamp((-perspectiveDepthToViewZ(fragCoordZ, captureNear, captureFar) - depthNear) / (depthFar - depthNear), 0.0, 1.0)",
        );
    };
    material.onBeforeRender = (_renderer, _scene, camera) => {
        const uniforms = material.userData.depthUniforms;
        if (camera instanceof PerspectiveCamera) {
            captureNear = camera.near;
            captureFar = camera.far;
            if (uniforms) {
                uniforms.captureNear.value = captureNear;
                uniforms.captureFar.value = captureFar;
            }
        }
    };
    return material;
}
