/** 自包含小型 glTF；目标动画排在第二项，便于识别按旧目录顺序猜索引的问题。 */
export function directorAnimatedModelBytes(skinned = false): Uint8Array {
    const original = [-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0, 0, 1, 2, 0, 0, 0, 1, 0, 0, 2, 0, 0, 4, 0, 0, 4, 0, 0, 4, 0, 0];
    const skinValues = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, ...Array.from({ length: 32 }, (_, index) => ((index % 16) % 5 === 0 ? 1 : 0))];
    const values = new Float32Array(skinned ? [...original, ...skinValues] : original);
    const joints = new Uint16Array(skinned ? [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] : []);
    const data = {
        asset: { version: "2.0" },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: skinned
            ? [{ name: "AssetRoot", children: [1, 2] }, { name: "AnimatedPart", mesh: 0, skin: 0 }, { name: "RigRoot", children: [3] }, { name: "ArmActual" }]
            : [
                  { name: "AssetRoot", children: [1] },
                  { name: "AnimatedPart", mesh: 0 },
              ],
        ...(skinned ? { skins: [{ joints: [2, 3], inverseBindMatrices: 5 }] } : {}),
        meshes: [{ primitives: [{ attributes: { POSITION: 0, ...(skinned ? { JOINTS_0: 6, WEIGHTS_0: 4 } : {}) }, material: 0 }] }],
        materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.5, 0.6, 0.7, 1], metallicFactor: 0, roughnessFactor: 0.8 } }],
        buffers: [{ byteLength: values.byteLength + joints.byteLength }],
        bufferViews: [
            { buffer: 0, byteOffset: 0, byteLength: 36 },
            { buffer: 0, byteOffset: 36, byteLength: 12 },
            { buffer: 0, byteOffset: 48, byteLength: 36 },
            { buffer: 0, byteOffset: 84, byteLength: 36 },
            ...(skinned
                ? [
                      { buffer: 0, byteOffset: 120, byteLength: 48 },
                      { buffer: 0, byteOffset: 168, byteLength: 128 },
                      { buffer: 0, byteOffset: 296, byteLength: 24 },
                  ]
                : []),
        ],
        accessors: [
            { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-0.5, 0, 0], max: [0.5, 1, 0] },
            { bufferView: 1, componentType: 5126, count: 3, type: "SCALAR", min: [0], max: [2] },
            { bufferView: 2, componentType: 5126, count: 3, type: "VEC3" },
            { bufferView: 3, componentType: 5126, count: 3, type: "VEC3" },
            ...(skinned
                ? [
                      { bufferView: 4, componentType: 5126, count: 3, type: "VEC4" },
                      { bufferView: 5, componentType: 5126, count: 2, type: "MAT4" },
                      { bufferView: 6, componentType: 5123, count: 3, type: "VEC4" },
                  ]
                : []),
        ],
        animations: [
            { name: "Other animation", samplers: [{ input: 1, output: 3, interpolation: "LINEAR" }], channels: [{ sampler: 0, target: { node: skinned ? 3 : 1, path: "translation" } }] },
            { name: "Actual animation", samplers: [{ input: 1, output: 2, interpolation: "LINEAR" }], channels: [{ sampler: 0, target: { node: skinned ? 3 : 1, path: "translation" } }] },
        ],
    };
    // 二进制容器直接嵌入缓冲，不依赖外部文件或测试环境的浏览器进度事件。
    const json = new TextEncoder().encode(JSON.stringify(data)),
        jsonLength = Math.ceil(json.length / 4) * 4;
    const bytes = new Uint8Array(12 + 8 + jsonLength + 8 + values.byteLength + joints.byteLength),
        view = new DataView(bytes.buffer);
    view.setUint32(0, 0x46546c67, true);
    view.setUint32(4, 2, true);
    view.setUint32(8, bytes.length, true);
    view.setUint32(12, jsonLength, true);
    view.setUint32(16, 0x4e4f534a, true);
    bytes.fill(32, 20, 20 + jsonLength);
    bytes.set(json, 20);
    view.setUint32(20 + jsonLength, values.byteLength + joints.byteLength, true);
    view.setUint32(24 + jsonLength, 0x004e4942, true);
    bytes.set(new Uint8Array(values.buffer), 28 + jsonLength);
    bytes.set(new Uint8Array(joints.buffer), 28 + jsonLength + values.byteLength);
    return bytes;
}
