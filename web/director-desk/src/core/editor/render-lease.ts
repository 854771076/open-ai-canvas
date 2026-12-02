import type { Engine } from "../engine.ts";

/**
 * Borrow the renderer for a moment in order to look at a different point in time.
 *
 * Several features need a frame the user is not currently looking at: shot thumbnails, the
 * previous-shot overlay, the spatial check, single-shot export. Each one has to reposition the
 * engine, render, and put it back — and doing that naively fights the editor in three ways:
 *
 * 1. `prepareOutput` rewrites engine time, so a concurrent `frame()` tick would sample the
 *    borrowed time and draw it into the viewport.
 * 2. Two features borrowing at once interleave their `sample` calls and render each other's
 *    frames.
 * 3. A throw in the middle leaves `exporting` stuck true, which silently freezes playback.
 *
 * So every borrowed render goes through this one gate: ownership is exclusive, `exporting` is
 * restored no matter what, and the previous engine time is put back before releasing. Callers
 * stay responsible for what they draw; this owns *when* they may draw.
 */
export class RenderLease {
    private queue: Promise<void> = Promise.resolve();
    private readonly engine: Engine;

    constructor(engine: Engine) {
        this.engine = engine;
    }

    /** 后台借用或前台导出持有渲染器时，均视为占用。 */
    get busy(): boolean {
        return this.engine.exporting;
    }

    /**
     * 后台借用串行执行，结束或失败后恢复原播放时间。
     * 前台导出持有渲染器时拒绝后台任务，不能穿插采样或释放其输出缓冲。
     * shouldSkip 允许已关闭面板或已过期的任务退出，不改变渲染器状态。
     */
    async borrow<T>(work: () => Promise<T> | T, shouldSkip?: () => boolean): Promise<T> {
        const run = this.queue.then(async () => {
            const previousTime = this.engine.time;
            if (shouldSkip?.()) return undefined as T;
            if (this.engine.disposed) throw Error("导演台已关闭，无法借用渲染器");
            // 外部导出拥有时间与缓冲；拒绝时不得调用 restorePreview，避免中断编码。
            if (this.engine.exporting) throw Error("渲染器正在执行导出，请等待完成");
            this.engine.exporting = true;
            try {
                return await work();
            } finally {
                this.engine.exporting = false;
                // Restore the borrowed time even when the work threw: leaving the engine on a
                // sample nobody asked for makes the viewport disagree with the playhead.
                this.engine.restorePreview(previousTime);
            }
        });
        // Keep the chain alive after a failure so one broken borrow cannot wedge every later one.
        this.queue = run.then(
            () => undefined,
            () => undefined,
        );
        return run;
    }
}
