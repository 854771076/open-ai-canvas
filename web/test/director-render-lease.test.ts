import { expect, test } from "bun:test";
import { RenderLease } from "../director-desk/src/core/editor/render-lease.ts";
import type { Engine } from "../director-desk/src/core/engine.ts";

function fixture() {
    const restored: number[] = [];
    const engine = {
        time: 2,
        exporting: false,
        disposed: false,
        restorePreview(time: number) {
            this.time = time;
            this.exporting = false;
            restored.push(time);
        },
    };
    // 借用器只依赖时间、占用和恢复合同；这里无需创建 GPU 或浏览器视口。
    return { engine, restored, lease: new RenderLease(engine as unknown as Engine) };
}
test("前台导出占用时不执行后台任务，也不恢复或释放前台缓冲", async () => {
    const { engine, restored, lease } = fixture();
    engine.exporting = true;
    let called = false;
    await expect(
        lease.borrow(() => {
            called = true;
        }),
    ).rejects.toThrow("正在执行导出");
    expect(called).toBe(false);
    expect(engine.exporting).toBe(true);
    expect(engine.time).toBe(2);
    expect(restored).toEqual([]);
});
test("后台借用严格串行，每次都恢复原播放时间", async () => {
    const { engine, restored, lease } = fixture();
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const started = new Promise<void>((resolve) => {
        entered = resolve;
    });
    const first = lease.borrow(async () => {
        engine.time = 7;
        entered();
        await gate;
        return 1;
    });
    await started;
    let secondCalled = false;
    const second = lease.borrow(() => {
        secondCalled = true;
        expect(engine.time).toBe(2);
        expect(engine.exporting).toBe(true);
        return 2;
    });
    expect(secondCalled).toBe(false);
    expect(engine.time).toBe(7);
    release();
    expect(await Promise.all([first, second])).toEqual([1, 2]);
    expect(engine.exporting).toBe(false);
    expect(restored).toEqual([2, 2]);
});
test("后台失败释放占用，后续任务仍可执行", async () => {
    const { engine, restored, lease } = fixture();
    await expect(
        lease.borrow(() => {
            engine.time = 9;
            throw Error("采样失败");
        }),
    ).rejects.toThrow("采样失败");
    expect(engine.time).toBe(2);
    expect(engine.exporting).toBe(false);
    expect(await lease.borrow(() => "完成")).toBe("完成");
    expect(restored).toEqual([2, 2]);
});
test("取消或关闭的任务不采样、不恢复渲染器", async () => {
    const { engine, restored, lease } = fixture();
    let called = false;
    expect(
        await lease.borrow(
            () => {
                called = true;
            },
            () => true,
        ),
    ).toBeUndefined();
    engine.disposed = true;
    await expect(
        lease.borrow(() => {
            called = true;
        }),
    ).rejects.toThrow("导演台已关闭");
    expect(called).toBe(false);
    expect(restored).toEqual([]);
});
