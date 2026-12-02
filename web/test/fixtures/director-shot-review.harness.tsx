import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { demoProject } from "../../director-desk/src/core/model.ts";

const dom = new Window({ url: "http://localhost/director-shots" });
for (const key of ["window", "document", "navigator", "HTMLElement", "SVGElement", "Element", "Node", "Event", "ShadowRoot", "MutationObserver", "ResizeObserver", "getComputedStyle"] as const) {
    const value = key === "window" ? dom : key === "getComputedStyle" ? dom.getComputedStyle.bind(dom) : dom[key];
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { useEditorStore } = await import("../../director-desk/src/state/editor-store.ts");
let project = demoProject();
const prepared: number[] = [];
const rendered: number[] = [];
const sizes: [number, number][] = [];
let prepare: (time: number) => Promise<void> = async (time) => {
    prepared.push(time);
};
const engine = {
    prepareOutput: (time: number) => prepare(time),
    renderOutput: (time: number, width: number, height: number) => {
        rendered.push(time);
        sizes.push([width, height]);
        return { toDataURL: () => `data:image/png;base64,${rendered.length}` };
    },
};
mock.module("@director/state/use-editor.ts", () => ({ useProject: () => project }));
mock.module("@director/state/editor-session.ts", () => ({ session: { engineOrNull: engine, renderLease: { borrow: async (fn: () => unknown) => await fn() } } }));
const { ShotList } = await import("../../director-desk/src/features/shots/shot-list.tsx");
const { PreviousShotOverlay } = await import("../../director-desk/src/features/stage/previous-shot-overlay.tsx");
let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;
const settle = async (milliseconds = 400) => {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, milliseconds));
    });
};
beforeEach(() => {
    project = demoProject();
    const cameras = project.entities.filter((entity) => entity.camera);
    project.cuts = [
        { time: 0, cameraId: cameras[0].id },
        { time: 3, cameraId: cameras[1].id },
    ];
    project.duration = 6;
    project.fps = 24;
    useEditorStore.setState({ time: 3, playing: false });
    prepared.length = rendered.length = sizes.length = 0;
    prepare = async (time) => {
        prepared.push(time);
    };
    container = dom.document.createElement("div") as unknown as HTMLDivElement;
    document.body.append(container);
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
});
afterAll(() => {
    mock.restore();
    dom.happyDOM.abort();
});

test("工程不变时点击刷新仍重新生成镜头缩略图", async () => {
    await act(async () => root.render(<ShotList />));
    await settle();
    expect(rendered).toHaveLength(2);
    await act(async () => (container.querySelector('[aria-label="刷新缩略图"]') as HTMLButtonElement).click());
    await settle();
    expect(rendered).toHaveLength(4);
    expect(container.querySelectorAll(".shot-card__thumb img")).toHaveLength(2);
});

test("上一镜参考采样切镜前一帧，并等待异步场景准备完成", async () => {
    project.aspect = "9:16";
    let release!: () => void;
    prepare = async (time) => {
        prepared.push(time);
        await new Promise<void>((resolve) => {
            release = resolve;
        });
    };
    await act(async () => root.render(<PreviousShotOverlay cameraId={project.cuts[1].cameraId} />));
    await settle(250);
    expect(prepared[0]).toBeCloseTo(3 - 1 / 24, 10);
    expect(rendered).toHaveLength(0);
    await act(async () => release());
    expect(rendered[0]).toBeCloseTo(3 - 1 / 24, 10);
    expect(container.querySelector("img")).not.toBeNull();
    expect(sizes[0][0] / sizes[0][1]).toBeCloseTo(9 / 16, 10);
    project = { ...project, aspect: "1:1" };
    await act(async () => root.render(<PreviousShotOverlay cameraId={project.cuts[1].cameraId} />));
    await settle(250);
    await act(async () => release());
    expect(sizes.at(-1)![0]).toBe(sizes.at(-1)![1]);
});
