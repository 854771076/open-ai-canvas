import { describe, expect, test } from "bun:test";
import { DirectorHostSession } from "../director-desk/src/core/host-session.ts";

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

describe("宿主模型异步载入与会话绑定", () => {
    test("尚未开始的旧初始化在取消后不能再调用载入函数", async () => {
        const host = new DirectorHostSession();
        let staleCalls = 0;
        const old = host.initializeAsync("old", async () => {
            staleCalls++;
        });
        const current = host.initializeAsync("current", async () => {});
        await expect(old).rejects.toThrow();
        expect(await current).toBe(true);
        expect(staleCalls).toBe(0);
        expect(host.hostInstanceId).toBe("current");
    });
    test("重复初始化共用载入，只在校验完成后连接可写会话", async () => {
        const host = new DirectorHostSession();
        const ready = deferred();
        let loads = 0;
        const first = host.initializeAsync("first", async () => {
            loads++;
            await ready.promise;
        });
        const duplicate = host.initializeAsync("first", async () => {
            loads++;
        });
        await Promise.resolve();
        expect(host.hostInstanceId).toBe("first");
        expect(host.connected).toBe(false);
        expect(loads).toBe(1);
        ready.resolve();
        expect(await first).toBe(true);
        expect(await duplicate).toBe(false);
        expect(host.connected).toBe(true);
    });

    test("换实例会取消旧载入，旧失败不能清空已绑定的新实例", async () => {
        const host = new DirectorHostSession();
        const ready = deferred();
        let oldSignal!: AbortSignal;
        const old = host.initializeAsync("old", async (signal) => {
            oldSignal = signal;
            await ready.promise;
        });
        await Promise.resolve();
        expect(await host.initializeAsync("new", async () => {})).toBe(true);
        expect(oldSignal.aborted).toBe(true);
        ready.resolve();
        await expect(old).rejects.toThrow();
        expect(host.hostInstanceId).toBe("new");
        expect(host.connected).toBe(true);
    });

    test("载入失败不绑定默认场景，也不保留可写会话", async () => {
        const host = new DirectorHostSession();
        await expect(
            host.initializeAsync("bad", async () => {
                throw Error("模型失效");
            }),
        ).rejects.toThrow("模型失效");
        expect(host.connected).toBe(false);
        expect(host.hostInstanceId).toBeNull();
    });
});
