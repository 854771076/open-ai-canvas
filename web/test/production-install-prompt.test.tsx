import { afterAll, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";

const dom = new Window({ url: "https://production.example.com/settings" });
const globals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    Event: dom.Event,
    CustomEvent: dom.CustomEvent,
    SVGElement: dom.SVGElement,
    ShadowRoot: dom.ShadowRoot,
    ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { App } = await import("antd");
const { ProductionInstallPrompt } = await import("../src/pages/settings/production-install-prompt");
const { ProductionLaunch } = await import("../src/pages/projects/production-launch");
const { ProductionPane } = await import("../src/pages/settings/production-pane");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { MemoryRouter, useLocation } = await import("react-router");
const { http } = await import("../src/services/api/request");
const { useUserStore } = await import("../src/stores/use-user-store");
const { readProductionStartReceipt, saveProductionStartReceipt } = await import("../src/lib/drama/production-start-recovery");
type CreateDramaInput = import("../src/services/api/drama").CreateDramaInput;

afterAll(() => {
    dom.happyDOM.abort();
    for (const [key, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

test("真实创建页刷新后不依赖正文或推荐配置即可核对原启动", async () => {
    const { default: DramaCreatePage } = await import("../src/pages/projects/create");
    const previous = useUserStore.getState();
    const owner = { id: "recovery-owner", username: "owner", displayName: "owner", role: "user" as const, status: "active" as const };
    useUserStore.setState({ user: owner });
    const receipt = { previewId: "original-preview", digest: "original-digest", idempotencyKey: "original-start-key" };
    saveProductionStartReceipt(owner.id, receipt);
    const get = spyOn(http, "get").mockRejectedValue(new Error("推荐配置不可用"));
    const calls: unknown[] = [];
    const post = spyOn(http, "post").mockImplementation((async (_url: string, body: unknown) => {
        calls.push(body);
        return { runId: "original-run", projectId: "original-project", status: "running", revision: 1 };
    }) as typeof http.post);
    const context = spyOn(App, "useApp").mockReturnValue({ message: { error: mock(() => undefined) } } as unknown as ReturnType<typeof App.useApp>);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Probe() {
        return <span data-location>{useLocation().pathname}</span>;
    }
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter initialEntries={["/projects/new?production=1"]}>
                        <DramaCreatePage />
                        <Probe />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        expect(host.textContent).toContain("有一次启动结果待确认");
        expect(host.querySelector("textarea")).toBeNull();
        await act(async () => {
            Array.from(host.querySelectorAll("button"))
                .find((b) => b.textContent?.includes("核对并重试原启动"))!
                .click();
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(calls).toEqual([{ tool: "production_start", arguments: receipt }]);
        expect(readProductionStartReceipt(owner.id)).toBeUndefined();
        expect(host.querySelector("[data-location]")?.textContent).toBe("/projects/original-project");
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
        get.mockRestore();
        post.mockRestore();
        context.mockRestore();
        useUserStore.setState(previous);
        dom.sessionStorage.clear();
    }
});

test("启动使用服务端预览身份，响应丢失后刷新复用原请求，按账号隔离且不存正文", async () => {
    const previous = useUserStore.getState();
    const owner = { id: "production-owner", username: "owner", displayName: "owner", role: "user" as const, status: "active" as const };
    useUserStore.setState({ user: owner });
    const request = { name: "测试生产", chapters: [{ title: "第一章", text: "不应持久化的正文" }], budgetMicrocredits: 10000000, settings: { models: { text: { apiKey: "不应持久化的密钥" } } } } as unknown as CreateDramaInput;
    const calls: Array<{ tool: string; arguments: Record<string, unknown> }> = [];
    let loseResponse = true;
    const post = spyOn(http, "post").mockImplementation((async (_url: string, body: unknown) => {
        const call = body as (typeof calls)[number];
        calls.push(call);
        if (call.tool === "production_preview")
            return {
                previewId: "server-preview",
                digest: "server-digest",
                readyToStart: true,
                request,
                limits: { budgetMicrocredits: 10000000, maxTasks: 100, maxVideoSeconds: 600 },
                estimate: { episodes: 2, images: 3, videos: 4, durationMinutes: 1, priced: true, minMicrocredits: 1000000, maxMicrocredits: 2000000 },
            };
        if (loseResponse) throw new Error("响应丢失");
        return { runId: "existing-run", projectId: "existing-project", status: "running", revision: 1 };
    }) as typeof http.post);
    const context = spyOn(App, "useApp").mockReturnValue({ message: { error: mock(() => undefined) } } as unknown as ReturnType<typeof App.useApp>);
    const host = document.createElement("div");
    document.body.append(host);
    let root = createRoot(host);
    let client = new QueryClient();
    function Probe() {
        return <span data-location>{useLocation().pathname}</span>;
    }
    const render = async () =>
        act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <ProductionLaunch disabled={false} getRequest={() => request} />
                        <Probe />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
    const click = async (label: string) =>
        act(async () => {
            Array.from(host.querySelectorAll("button"))
                .find((button) => button.textContent?.includes(label))!
                .click();
            await new Promise((resolve) => setTimeout(resolve, 10));
        });
    try {
        await render();
        await click("预检一键生产");
        expect(host.textContent).toContain("预计 1–2 积分");
        expect(host.textContent).toContain("授权上限是本次生产的硬边界");
        expect(readProductionStartReceipt(owner.id)).toBeUndefined();
        await click("授权并开始自动成片");
        const receipt = readProductionStartReceipt(owner.id)!;
        expect(receipt.previewId).toBe("server-preview");
        expect(Object.keys(receipt).sort()).toEqual(["digest", "idempotencyKey", "previewId"]);
        expect(calls[1].arguments).toEqual(receipt);
        expect(JSON.stringify(dom.sessionStorage)).not.toContain("不应持久化");
        await act(async () => root.unmount());
        client.clear();
        root = createRoot(host);
        client = new QueryClient();
        await render();
        expect(host.textContent).toContain("有一次启动结果待确认");
        await act(async () => useUserStore.setState({ user: { ...owner, id: "different-owner" } }));
        expect(host.textContent).not.toContain("有一次启动结果待确认");
        expect(readProductionStartReceipt("different-owner")).toBeUndefined();
        await act(async () => useUserStore.setState({ user: owner }));
        loseResponse = false;
        await click("核对并重试原启动");
        expect(calls[2].arguments).toEqual(receipt);
        expect(calls.filter((call) => call.tool === "production_preview")).toHaveLength(1);
        expect(readProductionStartReceipt(owner.id)).toBeUndefined();
        expect(host.querySelector("[data-location]")?.textContent).toBe("/projects/existing-project");
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
        post.mockRestore();
        context.mockRestore();
        useUserStore.setState(previous);
        dom.sessionStorage.clear();
    }
});

test("生产运行仅展示服务端允许的控制，状态与阻塞原因使用中文", async () => {
    const previous = useUserStore.getState();
    useUserStore.setState({ user: { id: "run-owner", username: "owner", displayName: "owner", role: "user", status: "active" } });
    const get = spyOn(http, "get").mockImplementation((async (url: string) =>
        url.endsWith("/setup") ? { site: "https://production.example.com", mcpUrl: "/mcp", installPrompt: "安装说明", authMethods: ["bearer"], enabled: true } : { items: [] }) as typeof http.get);
    const post = spyOn(http, "post").mockResolvedValue({
        items: [
            {
                runId: "run",
                projectId: "project",
                name: "验收短剧",
                status: "paused",
                stage: "render",
                reason: "production_step_failed",
                allowedActions: ["cancel"],
                budgetMicrocredits: 10000000,
                maxTasks: 100,
                maxVideoSeconds: 600,
                committedMicrocredits: 2000000,
                chargedMicrocredits: 1000000,
                heldMicrocredits: 1000000,
                tasksUsed: 2,
                videoSecondsUsed: 6,
            },
        ],
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient();
    try {
        await act(async () => {
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <ProductionPane />
                    </MemoryRouter>
                </QueryClientProvider>,
            );
            await new Promise((resolve) => setTimeout(resolve, 50));
        });
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 30));
        });
        const labels = Array.from(host.querySelectorAll("button")).map((button) => button.textContent?.replace(/\s/g, ""));
        expect(labels).toContain("取消");
        expect(labels).not.toContain("恢复");
        expect(labels).not.toContain("暂停");
        expect(labels).not.toContain("重试");
        expect(host.textContent).toContain("已暂停 · 合成成片");
        expect(host.textContent).toContain("部分制作步骤失败，请检查后重试");
        expect(host.textContent).not.toContain("production_step_failed");
        expect(host.textContent).toContain("实收 1 积分");
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
        get.mockRestore();
        post.mockRestore();
        useUserStore.setState(previous);
    }
});

test("安装提示词完整复制服务端内容，剪贴板失败后保留可手动复制的文本", async () => {
    const prompt = "服务端提供的完整安装说明\nhttps://production.example.com/api/production/mcp\n安装仅授权只读验证。";
    const warning = mock(() => undefined);
    const success = mock(() => undefined);
    const context = spyOn(App, "useApp").mockReturnValue({ message: { warning, success } } as unknown as ReturnType<typeof App.useApp>);
    const clipboard = spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () => root.render(<ProductionInstallPrompt prompt={prompt} />));
        const text = host.querySelector("textarea")!;
        expect(text.value).toBe(prompt);
        expect(text.readOnly).toBe(true);
        await act(async () => host.querySelector("button")!.click());
        expect(clipboard).toHaveBeenLastCalledWith(prompt);
        expect(success).toHaveBeenCalledTimes(1);
        clipboard.mockRejectedValueOnce(new Error("blocked"));
        await act(async () => host.querySelector("button")!.click());
        expect(warning).toHaveBeenCalledTimes(1);
        expect(text.value).toBe(prompt);
        await act(async () => root.render(<ProductionInstallPrompt prompt="" />));
        expect(host.querySelector("button")!.disabled).toBe(true);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        context.mockRestore();
        clipboard.mockRestore();
    }
});
