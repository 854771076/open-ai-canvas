import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { http } from "../src/services/api/request";
import { setActiveUserScope } from "../src/lib/user-scope";
import { defaultConfig, effectiveConfigForTeamWorkspace, selectableModelsByCapability, type ModelChannel } from "../src/stores/use-config-store";
import type { CreateTaskInput } from "../src/services/api/task-center";

// 隔离团队入口常量，执行真实任务准入逻辑，避免模块 mock 泄漏到其他测试。
const dir = mkdtempSync(join(tmpdir(), "team-generation-"));
writeFileSync(join(dir, "workspace.ts"), 'export const workspaceTeamId = "team"; export const workspaceApiPath = (path: string) => path;');
writeFileSync(
    join(dir, "task-center.ts"),
    readFileSync(new URL("../src/services/api/task-center.ts", import.meta.url), "utf8")
        .replace('"@/lib/workspace-routes"', JSON.stringify(join(dir, "workspace.ts")))
        .replace(/"@\/([^"\n]+)"/g, (_, path: string) => JSON.stringify(fileURLToPath(new URL(`../src/${path}`, import.meta.url)))),
);
const { createGenerationTask }: typeof import("../src/services/api/task-center") = await import(join(dir, "task-center.ts"));
const originalWindow = globalThis.window;
const originalPost = http.post;
let requests: { path: string; input: CreateTaskInput }[];
let quote: { maxChargeMicrocredits: number; billingSource?: string };
let confirmations: string[];
let accepted: boolean;

beforeEach(() => {
    requests = [];
    confirmations = [];
    accepted = true;
    quote = { maxChargeMicrocredits: 2_000_000, billingSource: "team" };
    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: Object.assign(new EventTarget(), {
            localStorage: { getItem: () => "member", setItem() {} },
            confirm: (message: string) => {
                confirmations.push(message);
                return accepted;
            },
        }),
    });
    setActiveUserScope("member");
    http.post = (async (path: string, input: CreateTaskInput) => {
        requests.push({ path, input });
        if (path === "/tasks/quote") return quote;
        return { id: "generated", type: input.type, status: "queued" };
    }) as typeof http.post;
});
afterEach(() => {
    http.post = originalPost;
    if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("团队全媒体生成准入", () => {
    test("系统模型保留四种能力和全部计费模式，排除个人渠道与工作流", () => {
        const capabilities = ["text", "image", "video", "audio"] as const;
        const system: ModelChannel = {
            id: "managed",
            name: "系统",
            scope: "system",
            baseUrl: "/api",
            apiKey: "",
            apiFormat: "openai",
            models: [...capabilities, "disabled"],
            modelCosts: [
                ...capabilities.map((capability, index) => ({
                    model: capability,
                    capability,
                    billingMode: (["token", "image_usage", "per_second", "fixed_request"] as const)[index],
                    unitPriceMicrocredits: 1,
                    inputTokenPriceMicrocredits: 1,
                    outputTokenPriceMicrocredits: 1,
                    cachedTokenPriceMicrocredits: 1,
                })),
                { model: "disabled", capability: "video", billingMode: "per_second", unitPriceMicrocredits: 1, available: false },
            ],
        };
        const config = effectiveConfigForTeamWorkspace({ ...defaultConfig, channels: [system, { ...system, id: "custom", scope: "user", apiKey: "private" }] });
        expect(config.channels.map((channel) => channel.id)).toEqual(["managed"]);
        expect(config.taskWorkflowProvider).toBe("model");
        for (const capability of capabilities) expect(selectableModelsByCapability(config, capability)).toEqual([`managed::${capability}`]);
    });

    for (const mode of ["text", "image", "video", "audio"]) {
        test(`${mode} 复用团队报价、扣款上限与幂等标识`, async () => {
            await createGenerationTask({ type: `canvas_${mode}`, operation: mode, prompt: "生成", input: { metadata: { clientOperationId: `operation-${mode}` } } });
            expect(requests.map((entry) => entry.path)).toEqual(["/tasks/quote", "/tasks"]);
            expect(requests[1].input.maxChargeMicrocredits).toBe(2_000_000);
            expect(requests[1].input.idempotencyKey).toBe(`operation-${mode}`);
            expect(confirmations).toHaveLength(1);
            expect(confirmations[0]).toContain("团队额度");
        });
    }

    test("取消团队扣款确认后不创建任务", async () => {
        accepted = false;
        await expect(createGenerationTask({ prompt: "生成" })).rejects.toMatchObject({ name: "AbortError" });
        expect(requests).toHaveLength(1);
    });

    test("报价期间切换成员后拒绝使用旧报价创建任务", async () => {
        http.post = (async (path: string, input: CreateTaskInput) => {
            requests.push({ path, input });
            setActiveUserScope("different-member");
            return quote;
        }) as typeof http.post;
        await expect(createGenerationTask({ prompt: "生成" })).rejects.toThrow();
        expect(requests).toHaveLength(1);
        expect(confirmations).toEqual([]);
    });

    test("报价异常或计费来源缺失时拒绝创建，不回退个人钱包", async () => {
        for (const invalid of [{ maxChargeMicrocredits: -1, billingSource: "team" }, { maxChargeMicrocredits: 0 }, { maxChargeMicrocredits: 1, billingSource: "personal" }]) {
            quote = invalid;
            await expect(createGenerationTask({ prompt: "生成" })).rejects.toThrow();
        }
        expect(requests.every((entry) => entry.path === "/tasks/quote")).toBe(true);
        expect(confirmations).toEqual([]);
    });
});
