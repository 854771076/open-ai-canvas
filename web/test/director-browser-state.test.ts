import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { directorStorageStatePath, requireDirectorStorageState } from "../scripts/director-browser-state.mjs";

test("验收会话支持显式配置，并在浏览器启动前拒绝缺失或损坏状态", () => {
    const directory = mkdtempSync(join(tmpdir(), "director-auth-"));
    const path = join(directory, "state.json");
    const previous = process.env.DIRECTOR_STORAGE_STATE;
    try {
        process.env.DIRECTOR_STORAGE_STATE = path;
        expect(directorStorageStatePath()).toBe(path);
        expect(() => requireDirectorStorageState()).toThrow("test:director:product");
        for (const value of ["private-cookie-broken-json", JSON.stringify({ cookies: "private-cookie", origins: [] })]) {
            writeFileSync(path, value);
            try {
                requireDirectorStorageState();
                throw Error("应拒绝状态");
            } catch (error) {
                expect((error as Error).message).toContain("DIRECTOR_STORAGE_STATE");
                expect((error as Error).message).not.toContain("private-cookie");
            }
        }
        writeFileSync(path, JSON.stringify({ cookies: [], origins: [] }));
        expect(requireDirectorStorageState()).toBe(path);
    } finally {
        if (previous === undefined) delete process.env.DIRECTOR_STORAGE_STATE;
        else process.env.DIRECTOR_STORAGE_STATE = previous;
        rmSync(directory, { recursive: true, force: true });
    }
});
