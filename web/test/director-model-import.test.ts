import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createDirectorModelImporter } from "../src/services/director-model-import";
import { captureUserSession, setActiveUserScope } from "../src/lib/user-scope";
import type { RemoteResource } from "../src/services/api/resources";

const source = { id: `model-${"a".repeat(64)}`, name: "导入模型", copyright: "作者", license: "许可", source: "本地文件", package: {} };
const archive = { id: source.id, bytes: new Uint8Array([1, 2, 3]) };
const uploaded = { id: "formal-model", status: "ready" } as RemoteResource;
beforeEach(() => setActiveUserScope("director-import-user"));
afterEach(() => setActiveUserScope(undefined));

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => (resolve = done));
    return { promise, resolve };
}

describe("导演模型宿主上传", () => {
    test("重复消息只上传一次，正式引用不携带文件包或上游地址", async () => {
        let count = 0;
        const importer = createDirectorModelImporter(captureUserSession(), new AbortController().signal, {
            archive: async () => archive,
            upload: async (_file, _kind, meta) => {
                count++;
                expect(meta?.expectedUserId).toBe("director-import-user");
                return uploaded;
            },
        });
        const first = importer.import("request", source);
        expect(importer.import("request", source)).toBe(first);
        const result = await first;
        expect(count).toBe(1);
        expect(result).toEqual({ id: "canvas-model:formal-model", canvasResourceId: "formal-model", name: source.name, copyright: source.copyright, source: source.source, license: source.license });
        expect(importer.hasResource("formal-model")).toBe(true);
    });
    test("校验期间取消不上传，不引入资源引用", async () => {
        const gate = deferred<typeof archive>();
        let count = 0;
        const importer = createDirectorModelImporter(captureUserSession(), new AbortController().signal, {
            archive: () => gate.promise,
            upload: async () => {
                count++;
                return uploaded;
            },
        });
        const task = importer.import("cancel", source);
        importer.cancel("cancel");
        gate.resolve(archive);
        await expect(task).rejects.toHaveProperty("name", "AbortError");
        expect(count).toBe(0);
        expect(importer.hasResource("formal-model")).toBe(false);
    });
    test("上传完成前切换账号，不把旧资源授权给新工程", async () => {
        const gate = deferred<RemoteResource>();
        const started = deferred<void>();
        const importer = createDirectorModelImporter(captureUserSession(), new AbortController().signal, {
            archive: async () => archive,
            upload: async () => {
                started.resolve();
                return gate.promise;
            },
        });
        const task = importer.import("switch", source);
        await started.promise;
        setActiveUserScope("other-user");
        gate.resolve(uploaded);
        await expect(task).rejects.toThrow();
        expect(importer.hasResource("formal-model")).toBe(false);
    });
    test("校验标识不符或上传失败时不返回本地包冒充成功", async () => {
        const importer = createDirectorModelImporter(captureUserSession(), new AbortController().signal, { archive: async () => ({ ...archive, id: "model-invalid" }), upload: async () => uploaded });
        await expect(importer.import("hash", source)).rejects.toThrow("标识");
        const failure = createDirectorModelImporter(captureUserSession(), new AbortController().signal, {
            archive: async () => archive,
            upload: async () => {
                throw Error("上传失败");
            },
        });
        await expect(failure.import("failure", source)).rejects.toThrow("上传失败");
        expect(failure.hasResource("formal-model")).toBe(false);
    });
});
