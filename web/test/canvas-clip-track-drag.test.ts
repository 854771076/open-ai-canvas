import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("画布剪辑主轨与副轨的定位、拖动、裁切和取消", () => {
    const result = Bun.spawnSync([process.execPath, "test", "./test/fixtures/canvas-clip-track-drag.harness.tsx"], { cwd: resolve(import.meta.dir, ".."), timeout: 30000 });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
    expect(output).toContain("6 pass");
}, 35000); // 外层须覆盖子进程的 30 秒预算与退出回收，避免默认 5 秒提前终止真实交互检查。
