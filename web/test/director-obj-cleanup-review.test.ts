import { expect, spyOn, test } from "bun:test";
import { BufferGeometry } from "three";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { loadObjModel } from "../director-desk/src/core/resources/obj-model.ts";
import { packModelFiles } from "../director-desk/src/core/resources/model-package.ts";

test("OBJ 第二个材质构建失败时也释放之前与当前网格的几何", async () => {
    const bytes = (text: string) => new TextEncoder().encode(text);
    const model = packModelFiles("scene.obj", [
        { path: "scene.obj", bytes: bytes("mtllib scene.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\no first\nusemtl good\nf 1 2 3\no second\nusemtl bad\nf 1 2 3\n") },
        { path: "scene.mtl", bytes: bytes("newmtl good\nKd 1 0 0\nnewmtl bad\nKd 0 1 0\n") },
    ]);
    const original = MTLLoader.prototype.parse;
    const dispose = spyOn(BufferGeometry.prototype, "dispose");
    const parse = spyOn(MTLLoader.prototype, "parse").mockImplementation(function (text, path) {
        const materials = original.call(this, text, path);
        const create = materials.create.bind(materials);
        materials.create = (name) => {
            if (name === "bad") throw Error("材质构建失败");
            return create(name);
        };
        return materials;
    });
    try {
        await expect(loadObjModel(model)).rejects.toThrow("材质构建失败");
        expect(dispose).toHaveBeenCalledTimes(2);
    } finally {
        parse.mockRestore();
        dispose.mockRestore();
    }
});
