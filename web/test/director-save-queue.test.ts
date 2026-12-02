import { describe, expect, test } from "bun:test";
import { createDirectorSaveQueue } from "../src/lib/canvas/previs/director-save-queue";
import { createPrevisReproScene } from "../src/lib/canvas/previs/previs-repro-fixture";
import { CanvasSyncPendingError } from "../src/lib/canvas/sync-recovery";

describe("导演台保存与画布并发交接", () => {
    test("等待原事务后继续完整确认，期间只追赶最新修订且不重放场景写入", async () => {
        let current = createPrevisReproScene();
        let complete!: () => void;
        const pending = new Promise<void>((resolve) => (complete = resolve));
        const writes: string[] = [];
        let confirmations = 0;
        const queue = createDirectorSaveQueue({
            initialScene: current,
            getScene: () => current,
            onChange: (scene) => {
                current = scene;
                writes.push(scene.title);
            },
            onFlush: async () => {
                if (++confirmations === 1) throw new CanvasSyncPendingError("仍待原事务", pending);
            },
        });
        queue.enqueue(1, { ...current, title: "第一笔" });
        await Promise.resolve();
        expect(queue.snapshot().status).toBe("saving");
        expect(queue.snapshot().confirmedRevision).toBe(-1);
        queue.enqueue(2, { ...current, title: "第二笔" });
        queue.enqueue(3, { ...current, title: "第三笔" });
        complete();
        expect(await queue.flush()).toBe(true);
        expect(writes).toEqual(["第一笔", "第三笔"]);
        expect(confirmations).toBe(3);
        expect(queue.snapshot().confirmedRevision).toBe(3);
        expect(queue.dirty()).toBe(false);
    });
    test("本地事务迟到完成不能代替后续服务端确认", async () => {
        let current = createPrevisReproScene();
        let completeLocal!: () => void, completeRemote!: () => void;
        const local = new Promise<void>((resolve) => (completeLocal = resolve));
        const remote = new Promise<void>((resolve) => (completeRemote = resolve));
        let calls = 0;
        const queue = createDirectorSaveQueue({
            initialScene: current,
            getScene: () => current,
            onChange: (scene) => (current = scene),
            onFlush: async () => {
                if (++calls === 1) throw new CanvasSyncPendingError("本地事务等待", local);
                await remote;
            },
        });
        queue.enqueue(1, { ...current, title: "需服务端确认" });
        await Promise.resolve();
        completeLocal();
        await Promise.resolve();
        await Promise.resolve();
        expect(calls).toBe(2);
        expect(queue.snapshot().confirmedRevision).toBe(-1);
        completeRemote();
        expect(await queue.flush()).toBe(true);
        expect(queue.snapshot().confirmedRevision).toBe(1);
    });
    test("迟到事务失败保留草稿，销毁队列后不继续确认", async () => {
        for (const dispose of [false, true]) {
            let current = createPrevisReproScene();
            let reject!: (reason: Error) => void;
            const pending = new Promise<void>((_, fail) => (reject = fail));
            let calls = 0;
            const queue = createDirectorSaveQueue({
                initialScene: current,
                getScene: () => current,
                onChange: (scene) => (current = scene),
                onFlush: async () => {
                    calls++;
                    throw new CanvasSyncPendingError("仍待回执", pending);
                },
            });
            queue.enqueue(1, { ...current, title: "保留草稿" });
            const flushing = queue.flush();
            await Promise.resolve();
            if (dispose) queue.dispose();
            reject(Error("服务端写入失败"));
            expect(await flushing).toBe(false);
            expect(calls).toBe(1);
            expect(queue.snapshot().confirmedRevision).toBe(-1);
            if (!dispose) {
                expect(queue.snapshot().status).toBe("error");
                expect(queue.snapshot().error).toBe("服务端写入失败");
                expect(queue.draft().title).toBe("保留草稿");
            }
        }
    });
    test("等待期间Agent改写画布时不能用旧回执确认人工草稿", async () => {
        let current = createPrevisReproScene();
        let complete!: () => void;
        const pending = new Promise<void>((resolve) => (complete = resolve));
        let calls = 0;
        const queue = createDirectorSaveQueue({
            initialScene: current,
            getScene: () => current,
            onChange: (scene) => (current = scene),
            onFlush: async () => {
                if (++calls === 1) throw new CanvasSyncPendingError("等待云端", pending);
            },
        });
        queue.enqueue(1, { ...current, title: "人工草稿" });
        await Promise.resolve();
        current = { ...current, title: "Agent新版本" };
        complete();
        expect(await queue.flush()).toBe(false);
        expect(current.title).toBe("Agent新版本");
        expect(queue.snapshot().confirmedRevision).toBe(-1);
        expect(queue.draft().title).toBe("人工草稿");
        expect(queue.snapshot().error).toContain("其他操作修改");
    });
    test("保存中继续编辑只追赶最新修订，不让旧回执标记新修订已保存", async () => {
        let current = createPrevisReproScene();
        let finish!: () => void;
        const first = new Promise<void>((resolve) => {
            finish = resolve;
        });
        const titles: string[] = [];
        const queue = createDirectorSaveQueue({
            initialScene: current,
            getScene: () => current,
            onChange: (scene) => {
                current = scene;
                titles.push(scene.title);
            },
            onFlush: () => (titles.length === 1 ? first : Promise.resolve()),
        });
        queue.enqueue(1, { ...current, title: "第一笔" });
        queue.enqueue(2, { ...current, title: "第二笔" });
        queue.enqueue(3, { ...current, title: "第三笔" });
        expect(queue.snapshot().confirmedRevision).toBe(-1);
        finish();
        expect(await queue.flush()).toBe(true);
        expect(titles).toEqual(["第一笔", "第三笔"]);
        expect(current.title).toBe("第三笔");
        expect(queue.snapshot().confirmedRevision).toBe(3);
        expect(queue.dirty()).toBe(false);
    });
    test("产物上传回执更新时仍可保存人工编辑，不误判为内容冲突", async () => {
        let current = createPrevisReproScene();
        const queue = createDirectorSaveQueue({
            initialScene: current,
            getScene: () => current,
            onChange: (scene) => {
                current = scene;
            },
            onFlush: () => undefined,
        });
        current = { ...current, updatedAt: "2026-11-30T00:00:00Z", shots: current.shots.map((shot) => ({ ...shot, previewNodeId: "new-preview" })) };
        queue.enqueue(1, { ...current, title: "继续人工编辑" });
        expect(await queue.flush()).toBe(true);
        expect(current.title).toBe("继续人工编辑");
    });
    test("保存失败保留草稿，显式重试后才确认成功", async () => {
        let current = createPrevisReproScene();
        let fail = true;
        const queue = createDirectorSaveQueue({
            initialScene: current,
            getScene: () => current,
            onChange: (scene) => {
                current = scene;
            },
            onFlush: async () => {
                if (fail) throw Error("测试保存失败");
            },
        });
        queue.enqueue(1, { ...current, title: "保留的草稿" });
        expect(await queue.flush()).toBe(false);
        expect(queue.draft().title).toBe("保留的草稿");
        expect(queue.dirty()).toBe(true);
        fail = false;
        expect(await queue.flush()).toBe(true);
        expect(queue.dirty()).toBe(false);
    });
    test("Agent 已写入新场景时拒绝过期人工草稿，不覆盖新内容", async () => {
        let current = createPrevisReproScene();
        let writes = 0;
        const queue = createDirectorSaveQueue({
            initialScene: current,
            getScene: () => current,
            onChange: () => {
                writes++;
            },
            onFlush: () => undefined,
        });
        current = { ...current, title: "Agent 新版本" };
        queue.enqueue(1, { ...current, title: "旧人工草稿" });
        expect(await queue.flush()).toBe(false);
        expect(writes).toBe(0);
        expect(current.title).toBe("Agent 新版本");
        expect(queue.snapshot().error).toContain("其他操作修改");
    });
});
