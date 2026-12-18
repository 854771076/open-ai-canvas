import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { directorPreviewSourceHash } from "../src/lib/canvas/previs/director-preview-source.ts";

/** 用真实 Go 工具返回值校验浏览器预演协议；不调用模型，不修改用户数据。 */
export async function directorPreviewContract() {
    const temporary = mkdtempSync(resolve(tmpdir(), "director-preview-contract-"));
    try {
        const path = resolve(temporary, "preview.json");
        const run = spawnSync("go", ["test", "./internal/app", "-run", "^TestCloudAgentDirectorPreview", "-count=1"], {
            cwd: resolve(import.meta.dirname, "../../backend"),
            env: { ...process.env, DIRECTOR_PREVIEW_CONTRACT_PATH: path },
            encoding: "utf8",
            timeout: 180000,
        });
        assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}\n${run.error ?? ""}`);
        const fixture = JSON.parse(readFileSync(path, "utf8"));
        for (const item of fixture.cases) assert.equal(await directorPreviewSourceHash(item.value), item.hash, "Go 与浏览器的原生工程指纹必须一致");
        assert.equal(await directorPreviewSourceHash(fixture.scene.directorDocument), fixture.request.directorSourceHash);
        return fixture;
    } finally {
        rmSync(temporary, { recursive: true, force: true });
    }
}

if (import.meta.main) {
    await directorPreviewContract();
    console.log("PASS 原生预演的正式 Go 工具、范围与归属保护、跨端指纹一致");
}
