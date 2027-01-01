import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { CUT_FPS, cutLayout, wholeClip, type CutEdit } from "../../src/lib/cut/cut-document";

const dom = new Window({ url: "http://localhost/projects/drama" });
for (const [key, value] of Object.entries({ window: dom, document: dom.document, navigator: dom.navigator, HTMLElement: dom.HTMLElement, Element: dom.Element, Node: dom.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CutPictureLane } = await import("../../src/lib/canvas-clip/picture-lane");
const { CutTimedBlock } = await import("../../src/lib/canvas-clip/track-block");
const { resolveCutDropTrack } = await import("../../src/lib/canvas-clip/track-drag");

const clip = wholeClip({ id: "film", name: "本集成片", origin: "episode", durationMs: 6000 }, "first");
const layout = cutLayout([
    { ...clip, outMs: 1000 },
    { ...clip, id: "middle", inMs: 1000, outMs: 3000 },
    { ...clip, id: "last", inMs: 3000 },
]);
let host: HTMLElement;
let root: ReturnType<typeof createRoot>;

function bounds(element: Element, left: number, width: number) {
    element.getBoundingClientRect = () => new dom.DOMRect(left, 0, width, 40) as DOMRect;
}
function boundsAt(element: Element, left: number, top: number, width: number, height: number) {
    element.getBoundingClientRect = () => new dom.DOMRect(left, top, width, height) as DOMRect;
}

beforeEach(() => {
    host = document.createElement("div");
    host.className = "cut-track-scroll";
    document.body.append(host);
    bounds(host, 50, 600);
    root = createRoot(host);
});
afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
});
afterAll(() => dom.happyDOM.abort());

async function picture() {
    const seeks: number[] = [];
    const edits: CutEdit[] = [];
    await act(async () => root.render(<CutPictureLane duration={6000} disabled={false} anchors={[]} layout={layout} track={0} storageKey="test" onChange={(edit) => edits.push(edit)} onSeek={(time) => seeks.push(time)} />));
    const lane = host.firstElementChild!;
    bounds(lane, 50, 600);
    const middle = lane.querySelector<HTMLButtonElement>('[aria-label^="选择片段 2"]')!;
    bounds(middle.parentElement!, 150, 200);
    bounds(middle, 150, 200);
    return { lane, middle, seeks, edits };
}

async function pointer(target: Element, type: string, clientX: number, clientY = 0) {
    await act(async () => {
        target.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, clientX, clientY, pointerId: 1, isPrimary: true, button: 0 }) as unknown as Event);
        if (type === "pointermove") await new Promise((resolve) => dom.requestAnimationFrame(resolve));
    });
}

test("跨轨按实际行框定位，跨过间距和不同轨高后仍落在指向的轨道", () => {
    host.classList.add("cut-tracks");
    const lanes = [6, 3, 0, -2].map((track, i) => {
        const lane = document.createElement("div");
        lane.dataset.cutTrackKind = "audio";
        lane.dataset.cutTrackIndex = String(track);
        boundsAt(lane, 50, 60 * i, 600, i === 0 ? 32 : 44);
        host.append(lane);
        return lane;
    });
    expect(resolveCutDropTrack(lanes[0], 16, 140)).toBe(0);
    expect(resolveCutDropTrack(lanes[3], 200, 70)).toBe(3);
    expect(resolveCutDropTrack(lanes[3], 200, -12)).toBe(7);
    expect(resolveCutDropTrack(lanes[0], 16, 240)).toBe(-3);
});

test("点在片段内按指针定位，键盘激活仍定位片首", async () => {
    const { middle, seeks } = await picture();
    await act(async () => middle.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, detail: 1, clientX: 275 }) as unknown as Event));
    await act(async () => middle.click());
    expect(seeks).toEqual([2250, 1000]);
});

test("主轨拖动预览绝对时间，取消不落位，松手才提交换位", async () => {
    const { middle, seeks, edits, lane } = await picture();
    await pointer(middle, "pointerdown", 250);
    await pointer(middle, "pointermove", 51);
    expect(lane.querySelector(".cut-insertion")).not.toBeNull();
    expect(edits).toEqual([]);
    await pointer(middle, "pointercancel", 51);
    expect(lane.querySelector(".cut-insertion")).toBeNull();
    expect(edits).toEqual([]);

    await pointer(middle, "pointerdown", 250);
    await pointer(middle, "pointermove", 649);
    expect(lane.querySelector(".cut-insertion")).not.toBeNull();
    expect(edits).toEqual([]);
    await pointer(middle, "pointerup", 649);
    expect(edits).toEqual([{ type: "position", id: "middle", startMs: 4990, track: 0 }]);
    expect(seeks.at(-1)).toBe(5990);
});

test("副轨片尾吸附并单次提交，方向键可逐帧微调", async () => {
    const onMove = mock((_time: number) => {});
    const onOpen = mock(() => {});
    await act(async () =>
        root.render(
            <div>
                <CutTimedBlock start={1000} length={500} duration={6000} maxStart={5500} anchors={[3000]} className="cut-caption-block" label="编辑字幕" disabled={false} onOpen={onOpen} onMove={onMove}>
                    对白
                </CutTimedBlock>
            </div>,
        ),
    );
    const block = host.querySelector("button")!;
    bounds(block.parentElement!.parentElement!, 50, 600);
    await pointer(block, "pointerdown", 160);
    await pointer(block, "pointermove", 308);
    expect(block.querySelector("output")?.textContent).toBe("00:00:02:15");
    expect(onMove).not.toHaveBeenCalled();
    await pointer(block, "pointerup", 308);
    await act(async () => block.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, detail: 1 }) as unknown as Event));
    expect(onMove.mock.calls).toEqual([[2500]]);
    expect(onOpen).not.toHaveBeenCalled();
    await act(async () => block.dispatchEvent(new dom.KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }) as unknown as Event));
    expect(onMove.mock.calls.at(-1)).toEqual([1033]);
});

test("副轨左右裁切手柄提交裁切而不是移动整块，并支持键盘微调", async () => {
    const onMove = mock((_time: number) => {});
    const onResize = mock((_start: number, _end: number) => {});
    const onOpen = mock(() => {});
    await act(async () =>
        root.render(
            <div className="cut-aux-lane">
                <CutTimedBlock
                    start={1000}
                    length={2000}
                    duration={6000}
                    maxStart={5000}
                    anchors={[]}
                    className="cut-caption-block"
                    label="编辑字幕"
                    disabled={false}
                    onOpen={onOpen}
                    onMove={onMove}
                    onResize={onResize}
                    resizeMinStart={500}
                    resizeMaxEnd={5500}
                >
                    对白
                </CutTimedBlock>
            </div>,
        ),
    );
    const block = host.querySelector("button")!;
    const cell = block.parentElement!;
    const lane = cell.parentElement!;
    bounds(lane, 50, 600);
    bounds(cell, 50, 600);
    bounds(block, 100, 200);
    const left = lane.querySelector<HTMLElement>('[aria-label^="裁切入点"]')!;
    const right = lane.querySelector<HTMLElement>('[aria-label^="裁切出点"]')!;
    expect(left.getAttribute("role")).toBe("slider");
    expect(right.getAttribute("role")).toBe("slider");
    await pointer(left, "pointerdown", 100);
    await pointer(left, "pointermove", 220);
    expect(Number.parseFloat(cell.style.left)).toBeCloseTo(2200 / 60, 2);
    expect(left.querySelector("output")).not.toBeNull();
    expect(onResize).not.toHaveBeenCalled();
    await pointer(left, "pointerup", 220);
    expect(onResize.mock.calls).toEqual([[2200, 3000]]);
    expect(onMove).not.toHaveBeenCalled();
    await pointer(right, "pointerdown", 350);
    await pointer(right, "pointermove", 600);
    await pointer(right, "pointerup", 600);
    expect(onResize.mock.calls.at(-1)).toEqual([1000, 5500]);
    await act(async () => left.dispatchEvent(new dom.KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }) as unknown as Event));
    expect(onResize.mock.calls.at(-1)).toEqual([1000 + Math.round(1000 / CUT_FPS), 3000]);
    expect(onMove).not.toHaveBeenCalled();
});

test("副轨跨轨道拖动一次提交目标轨道与目标时间，而不是丢掉水平移动", async () => {
    const onMove = mock((_time: number) => {});
    const onDrop = mock((_time: number, _track: number) => {});
    const onOpen = mock(() => {});
    await act(async () =>
        root.render(
            <div className="cut-tracks">
                <div className="cut-aux-lane" data-cut-track-kind="caption" data-cut-track-index={1}>
                    <CutTimedBlock
                        start={1000}
                        length={1000}
                        duration={6000}
                        maxStart={5000}
                        anchors={[]}
                        className="cut-caption-block"
                        label="编辑字幕"
                        selected={false}
                        track={1}
                        trackKind="caption"
                        disabled={false}
                        onOpen={onOpen}
                        onMove={onMove}
                        onDrop={onDrop}
                    >
                        对白
                    </CutTimedBlock>
                </div>
                <div className="cut-aux-lane" data-cut-track-kind="caption" data-cut-track-index={0} />
            </div>,
        ),
    );
    const lanes = host.querySelectorAll<HTMLElement>(".cut-aux-lane");
    boundsAt(lanes[0], 50, 0, 600, 40);
    boundsAt(lanes[1], 50, 50, 600, 40);
    const block = lanes[0].querySelector("button")!;
    boundsAt(block.parentElement!, 50, 0, 600, 40);
    await pointer(block, "pointerdown", 200, 20);
    await pointer(block, "pointermove", 260, 70);
    expect(onDrop).not.toHaveBeenCalled();
    await pointer(block, "pointerup", 260, 70);
    expect(onDrop.mock.calls).toEqual([[1600, 0]]);
    expect(onMove).not.toHaveBeenCalled();
});
