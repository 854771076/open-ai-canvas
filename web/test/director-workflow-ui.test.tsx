import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import type { PrevisViewportHandle } from "../src/components/canvas/previs/previs-viewport";

const dom = new Window({ url: "http://localhost/" });
const originals = new Map<string, PropertyDescriptor | undefined>();
const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    ResizeObserver: dom.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: (fn: FrameRequestCallback) => {
        frames.set(++nextFrame, fn);
        return nextFrame;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
})) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PrevisSequencer } = await import("../src/components/canvas/previs/previs-sequencer");
const { PrevisCameraMonitor } = await import("../src/components/canvas/previs/previs-camera-monitor");
const { createPrevisScene, createPrevisActor, createPrevisCamera } = await import("../src/lib/canvas/previs/previs-scene");

afterAll(() => {
    dom.happyDOM.abort();
    for (const [key, value] of originals) {
        if (value) Object.defineProperty(globalThis, key, value);
        else Reflect.deleteProperty(globalThis, key);
    }
});

test("真实时间轴逐帧、起止边界与选中对象轨道筛选", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const scene = createPrevisScene("验收");
    const actor = createPrevisActor("演员甲");
    const other = createPrevisActor("演员乙");
    actor.motions = [{ id: "wave-1", motion: "wave", start: 1, duration: 2 }];
    scene.objects = [actor, other];
    const shot = { ...scene.shots[0], fps: 24, duration: 5 };
    let time = 0;
    const render = () =>
        root.render(
            <PrevisSequencer
                scene={scene}
                shot={shot}
                camera={scene.cameras[0]}
                objects={scene.objects}
                selectedObjectId={actor.id}
                selectedBone={null}
                playhead={time}
                playing={false}
                autoKey={false}
                height={300}
                visible
                onPlayToggle={() => {}}
                onPlayheadChange={(value) => {
                    time = value;
                    render();
                }}
                onAutoKeyChange={() => {}}
                onHeightChange={() => {}}
                onVisibilityChange={() => {}}
                onSelectObject={() => {}}
                onSelectBone={() => {}}
                onRecordKeyframe={() => {}}
                onAddShot={() => {}}
                onDeleteKeyframe={() => {}}
                onSetKeyframeEasing={() => {}}
                onDeleteCameraMove={() => {}}
                onDeletePath={() => {}}
                onSelectShot={() => {}}
                onDeleteMotion={(objectId, motionId) => {
                    expect(objectId).toBe(actor.id);
                    actor.motions = actor.motions?.filter((motion) => motion.id !== motionId);
                    render();
                }}
            />,
        );
    try {
        await act(async () => render());
        const click = async (label: string) =>
            act(async () => {
                (host.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).click();
            });
        await click("上一帧");
        expect(time).toBe(0);
        await click("下一帧");
        expect(time).toBeCloseTo(1 / 24, 8);
        const timeline = host.querySelector('[aria-label="动画时间轴"]')!;
        await act(async () => {
            timeline.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "End", bubbles: true }));
        });
        expect(time).toBe(5);
        await click("下一帧");
        expect(time).toBe(5);
        await click("回到镜头起点");
        expect(time).toBe(0);
        const scope = host.querySelector('[aria-label="轨道范围"]') as HTMLSelectElement;
        await act(async () => {
            scope.value = "selected";
            scope.dispatchEvent(new dom.Event("change", { bubbles: true }));
        });
        expect(host.textContent).toContain("演员甲");
        expect(host.textContent).not.toContain("演员乙");
        const clip = host.querySelector('[aria-label^="选择片段："]') as HTMLButtonElement;
        expect(clip).not.toBeNull();
        await act(async () => clip.click());
        expect(time).toBe(1);
        await act(async () => {
            clip.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
        });
        expect(actor.motions).toHaveLength(0);
        expect(scene.objects).toHaveLength(2);
        expect(document.activeElement).toBe(timeline);
        const emptyDelete = new dom.KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true });
        await act(async () => {
            timeline.dispatchEvent(emptyDelete);
        });
        expect(emptyDelete.defaultPrevented).toBe(true);
        expect(scene.objects).toHaveLength(2);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});

test("机位监看独立选机位，折叠和卸载释放捕捉资源", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const cameras = [createPrevisCamera("机位一"), createPrevisCamera("机位二")];
    let created = 0,
        disposed = 0;
    const rendered: string[] = [];
    const createSurface = () => {
        created++;
        const canvas = document.createElement("canvas");
        return {
            canvas,
            render: (_mode: string, _time?: number, id?: string) => {
                rendered.push(id!);
                return canvas;
            },
            dispose: () => {
                disposed++;
            },
        } as ReturnType<PrevisViewportHandle["createShotSurface"]>;
    };
    const flush = async () =>
        act(async () => {
            const pending = [...frames.values()];
            frames.clear();
            pending.forEach((callback) => callback(200));
        });
    try {
        await act(async () => root.render(<PrevisCameraMonitor sceneId="scene" cameras={cameras} activeCameraId={cameras[0].id} renderMode="beauty" createSurface={createSurface} onClose={() => {}} />));
        await flush();
        expect(rendered.at(-1)).toBe(cameras[0].id);
        const select = host.querySelector('[aria-label="监看机位"]') as HTMLSelectElement;
        await act(async () => {
            select.value = cameras[1].id;
            select.dispatchEvent(new dom.Event("change", { bubbles: true }));
        });
        await flush();
        expect(rendered.at(-1)).toBe(cameras[1].id);
        expect(disposed).toBe(1);
        await act(async () => {
            (host.querySelector('[aria-label="折叠监看"]') as HTMLButtonElement).click();
        });
        expect(disposed).toBe(created);
        expect(host.querySelector("canvas")).toBeNull();
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
    expect(disposed).toBe(created);
    expect(frames.size).toBe(0);
});
