import { expect, test } from "bun:test";
import { directorPreviewSourceHash, directorPreviewSourceJSON } from "../src/lib/canvas/previs/director-preview-source";

test("Go 指纹序列化按字节排列数字与 Unicode 键并转义 HTML", () => {
    const json = directorPreviewSourceJSON({ "2": "two", "10": "ten", "😀": "emoji", "\ue000": "private", text: "<>&" });
    expect(json.indexOf('"10"')).toBeLessThan(json.indexOf('"2"'));
    expect(json.indexOf('"\ue000"')).toBeLessThan(json.indexOf('"😀"'));
    expect(json).toContain(String.raw`\u003c\u003e\u0026`);
});
test("指纹只忽略画布产物关联和更新时间，实体或嵌套动画编辑必须改变指纹", async () => {
    const source = { entities: [{ id: "a", color: "#ffffff", path: { points: [1, 2] } }] };
    const hash = await directorPreviewSourceHash(source);
    expect(await directorPreviewSourceHash({ ...source, updatedAt: "later", previewNodeId: "output" })).toBe(hash);
    expect(await directorPreviewSourceHash({ entities: [{ ...source.entities[0], color: "#000000" }] })).not.toBe(hash);
    expect(await directorPreviewSourceHash({ entities: [{ ...source.entities[0], path: { points: [2, 1] } }] })).not.toBe(hash);
});
test("数字与空值遵循 Go 表示，非有限数值拒绝生成来源指纹", () => {
    expect(directorPreviewSourceJSON([-0, 1e-7, 1e21, null])).toBe("[-0,1e-7,1e+21,null]");
    for (const value of [NaN, Infinity, -Infinity]) expect(() => directorPreviewSourceJSON({ value })).toThrow("无效数字");
});

test("宿主补齐根上下文不改变原生预演身份，但归属和实际世界设置必须参与指纹", async () => {
    const document = { format: "director-desk", version: 3, previs: { id: "scene" }, scenes: [{ state: { world: { timeOfDay: 18 } } }] };
    const hash = await directorPreviewSourceHash(document);
    expect(await directorPreviewSourceHash({ ...document, previs: { id: "scene", world: { timeOfDay: 18 }, title: "宿主补齐的旧副本" } })).toBe(hash);
    expect(await directorPreviewSourceHash({ ...document, previs: { id: "other-scene" } })).not.toBe(hash);
    expect(await directorPreviewSourceHash({ ...document, scenes: [{ state: { world: { timeOfDay: 12 } } }] })).not.toBe(hash);
});
