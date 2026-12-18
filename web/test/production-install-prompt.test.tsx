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
const { ProductionConsent } = await import("../src/pages/settings/production-consent");
const { ProductionMediaSource } = await import("../src/pages/settings/production-media-source");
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

test("外部媒体来源必须明确选择，确认后只返回 Agent 继续报价", async () => {
    const consent = {
        sourceConfirmationId: "source-1",
        status: "pending",
        clientName: "测试客户端",
        workspaceId: "personal",
        canvasId: "canvas-1",
        mode: "video",
        prompt: "独立车站镜头",
        choices: [
            { nodeId: "", label: "独立新建" },
            { nodeId: "old", label: "已有版本" },
        ],
        selectedNodeId: "",
        expiresAt: "2030-01-01T00:00:00Z",
    };
    const get = spyOn(http, "get").mockResolvedValue(consent);
    const calls: Array<{ url: string; body: unknown }> = [];
    const post = spyOn(http, "post").mockImplementation((async (url: string, body: unknown) => {
        calls.push({ url, body });
        return { ...consent, status: "approved" };
    }) as typeof http.post);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <ProductionMediaSource userId="test-user" confirmationId="source-1" />
                </QueryClientProvider>,
            ),
        );
        await act(async () => void (await Bun.sleep(20)));
        const confirm = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("确认来源"))!;
        expect(confirm.disabled).toBe(true);
        expect(calls).toHaveLength(0);
        const independent = host.querySelector<HTMLInputElement>('input[type="radio"][value=""]')!;
        await act(async () => {
            independent.click();
        });
        expect(confirm.disabled).toBe(false);
        await act(async () => {
            confirm.click();
            await Bun.sleep(20);
        });
        expect(calls).toEqual([{ url: "/production/media-source-confirmations/source-1", body: { approve: true, nodeId: "" } }]);
        expect(host.textContent).toContain("来源已确认，回到 Agent 继续预检报价");
        expect(host.textContent).toContain("不会报价、扣费或提交生成任务");
        expect(host.querySelector('input[type="radio"]')).toBeNull();
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
        get.mockRestore();
        post.mockRestore();
    }
});

test("只读画布授权无需积分预算，团队空间需要显式选择", async () => {
    const get = spyOn(http, "get").mockResolvedValue({
        clientName: "只读助手",
        clientId: "reader",
        redirectUri: "http://127.0.0.1/callback",
        resource: "https://production.example.com/api/production/mcp",
        scope: "canvas:read",
        scopeOptions: ["canvas:read"],
        teams: [{ id: "team-a", name: "团队甲" }],
    });
    const calls: Array<Record<string, unknown>> = [];
    const post = spyOn(http, "post").mockImplementation((async (_url: string, body: Record<string, unknown>) => {
        calls.push(body);
        throw new Error("测试完成");
    }) as typeof http.post);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter initialEntries={["/settings?scope=canvas%3Aread&client_id=reader"]}>
                        <ProductionConsent userId="reader-user" />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => void (await Bun.sleep(20)));
        const approve = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("同意授权并连接"))!;
        expect(approve.disabled).toBe(false);
        expect(host.querySelector('input[placeholder="填写允许此 Agent 使用的积分"]')).toBeNull();
        await act(async () => {
            approve.click();
            await Bun.sleep(20);
        });
        expect(calls[0]).toMatchObject({ scopes: ["canvas:read"], workspaces: [{ workspaceId: "personal", read: true, write: false, generate: false, budgetMicrocredits: 0, maxTasks: 0, maxVideoSeconds: 0 }], days: 30 });
        expect(JSON.stringify(calls[0])).not.toContain("team-a");
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
        get.mockRestore();
        post.mockRestore();
    }
});

test("生产浏览器授权必须填写额度，确认和拒绝使用真实 API 且只提交 OAuth 白名单参数", async () => {
    const get = spyOn(http, "get").mockResolvedValue({ clientName: "测试客户端", clientId: "test-client", redirectUri: "http://127.0.0.1/callback", resource: "https://production.example.com/api/production/mcp", scope: "production" });
    const requests: Array<Record<string, unknown>> = [];
    const post = spyOn(http, "post").mockImplementation((async (_url: string, body: Record<string, unknown>) => {
        requests.push(body);
        throw new Error("测试返回：请重新连接");
    }) as typeof http.post);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const query = "section=production&authorize=1&client_id=test-client&redirect_uri=http%3A%2F%2F127.0.0.1%2Fcallback&response_type=code&state=test-state&code_challenge=challenge&code_challenge_method=S256&maxTasks=9999";
    const button = (label: string) => Array.from(host.querySelectorAll("button")).find((entry) => entry.textContent?.includes(label))!;
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter initialEntries={[`/settings?${query}`]}>
                        <ProductionConsent userId="consent-user" />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => void (await Bun.sleep(20)));
        expect(host.textContent).toContain("测试客户端");
        expect(button("同意授权并连接").disabled).toBe(true);
        await act(async () => {
            button("拒绝并返回客户端").click();
            await Bun.sleep(20);
        });
        expect(requests).toHaveLength(1);
        expect(requests[0]).toMatchObject({ client_id: "test-client", state: "test-state", approve: false });
        expect(requests[0]).not.toHaveProperty("section");
        expect(requests[0]).not.toHaveProperty("maxTasks");
        expect(requests[0]).not.toHaveProperty("budgetMicrocredits");
        const input = host.querySelector<HTMLInputElement>('input[placeholder="填写允许此 Agent 使用的积分"]')!;
        const increase = input.closest(".ant-input-number")!.querySelector<HTMLElement>('[aria-label="Increase Value"]')!;
        await act(async () => {
            increase.dispatchEvent(new dom.MouseEvent("mousedown", { bubbles: true }));
            increase.dispatchEvent(new dom.MouseEvent("mouseup", { bubbles: true }));
        });
        expect(button("同意授权并连接").disabled).toBe(false);
        await act(async () => {
            button("同意授权并连接").click();
            await Bun.sleep(20);
        });
        expect(requests).toHaveLength(2);
        expect(requests[1]).toMatchObject({ approve: true, budgetMicrocredits: 1000000, maxTasks: 100, maxVideoSeconds: 600, days: 30 });
        expect(host.textContent).toContain("测试返回：请重新连接");
        expect(host.querySelector("textarea")).toBeNull();
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
        get.mockRestore();
        post.mockRestore();
    }
});

test("未验证的生产授权请求不能确认", async () => {
    const get = spyOn(http, "get").mockRejectedValue(new Error("回调地址未注册"));
    const post = spyOn(http, "post");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
        await act(async () =>
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter>
                        <ProductionConsent userId="consent-user" />
                    </MemoryRouter>
                </QueryClientProvider>,
            ),
        );
        await act(async () => void (await Bun.sleep(20)));
        expect(host.textContent).toContain("回调地址未注册");
        expect(host.querySelector("button")).toBeNull();
        expect(post).not.toHaveBeenCalled();
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
        get.mockRestore();
        post.mockRestore();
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

test("真实创建页保存自动成片草稿，并将原项目传给生产预检", async () => {
    const { default: DramaCreatePage } = await import("../src/pages/projects/create");
    const previous = useUserStore.getState();
    useUserStore.setState({ user: { id: "draft-owner", username: "owner", displayName: "owner", role: "user", status: "active" } });
    const choice = { channelId: "channel", modelKey: "model" };
    const settings = {
        automaticFinal: true,
        aspectRatio: "9:16",
        episodeMode: "chapter",
        chaptersPerEpisode: 1,
        episodeSeconds: 60,
        reviewMode: "auto",
        mediaMode: "auto",
        videoContinuity: "parallel",
        models: { text: choice, image: choice, video: choice },
        storyboard: { segmentMode: "fixed", segmentSeconds: 5, segmentMinSeconds: 3, segmentMaxSeconds: 10, pacing: "rapid", dialogue: "dense", transition: "auto", transitionMs: 150, performance: 5, cameraMotion: 3 },
    };
    const draft = { projectId: "original-draft", name: "原项目草稿", settings, sourceFormat: "novel", budgetMicrocredits: 10000000, selectedChapters: [0], chapterCount: 1, form: { sourceText: "第一章 重逢\n两人在车站重逢。" } };
    const get = spyOn(http, "get").mockImplementation((async (url: string) => {
        if (url.endsWith("/draft")) return draft;
        if (url.endsWith("/models")) return { defaults: settings.models, options: { text: [], image: [], video: [] } };
        if (url.endsWith("/asset-schemes")) return { schemes: [], scenePrompt: "", propPrompt: "" };
        return {};
    }) as typeof http.get);
    const saved: Array<{ start: boolean; settings: typeof settings }> = [];
    const put = spyOn(http, "put").mockImplementation((async (_url: string, input: unknown) => {
        saved.push(input as (typeof saved)[number]);
        return { project: { id: draft.projectId }, production: { status: "draft", settings }, episodes: [], jobCounts: { queued: 0, running: 0, failed: 0 }, inbox: [], inboxFailureCount: 0, inboxRetryCounts: { images: 0, videos: 0 }, inboxCount: 0 };
    }) as typeof http.put);
    const calls: Array<{ tool: string; arguments: { draftProjectId?: string } }> = [];
    const post = spyOn(http, "post").mockImplementation((async (url: string, input: unknown) => {
        if (url.endsWith("/estimate")) return { episodes: 1, shots: 2, images: 3, videos: 2, textCalls: 3, minMicrocredits: 1000000, maxMicrocredits: 2000000, sampleMicrocredits: 1000000, priced: true, note: "", durationMinutes: 1 };
        if (url.endsWith("/call")) calls.push(input as (typeof calls)[number]);
        return { previewId: "preview", digest: "digest", readyToStart: false, request: { name: draft.name }, limits: { budgetMicrocredits: 10000000, maxTasks: 100, maxVideoSeconds: 600 } };
    }) as typeof http.post);
    const success = mock(() => undefined);
    const error = mock(() => undefined);
    const context = spyOn(App, "useApp").mockReturnValue({ message: { success, error, warning: mock(() => undefined) } } as unknown as ReturnType<typeof App.useApp>);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const click = async (label: string) =>
        act(async () => {
            Array.from(host.querySelectorAll("button"))
                .find((b) => b.textContent?.includes(label))!
                .click();
            await new Promise((resolve) => setTimeout(resolve, 30));
        });
    client.setQueryData(["drama-models"], { defaults: settings.models, options: { text: [], image: [], video: [] } });
    client.setQueryData(["drama-asset-schemes"], { schemes: [], scenePrompt: "", propPrompt: "" });
    try {
        await act(async () => {
            root.render(
                <QueryClientProvider client={client}>
                    <MemoryRouter initialEntries={["/projects/new?draft=original-draft"]}>
                        <DramaCreatePage />
                    </MemoryRouter>
                </QueryClientProvider>,
            );
        });
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 60));
        });
        expect(host.querySelector<HTMLInputElement>("input[type=checkbox]")?.checked).toBe(true);
        expect(Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("保存为草稿"))!.disabled, host.textContent || "").toBe(false);
        await click("保存为草稿");
        expect(saved).toHaveLength(1);
        expect(saved[0].start).toBe(false);
        expect(saved[0].settings.automaticFinal).toBe(true);
        expect(success).toHaveBeenCalledWith("已保存为草稿，可在作品列表里继续编辑");
        expect(error).not.toHaveBeenCalled();
        await click("预检一键生产");
        expect(calls).toHaveLength(1);
        expect(calls[0].arguments.draftProjectId).toBe(draft.projectId);
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
        get.mockRestore();
        put.mockRestore();
        post.mockRestore();
        context.mockRestore();
        useUserStore.setState(previous);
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
        expect(host.querySelector("textarea")).toBeNull();
        expect(host.querySelector("[aria-expanded]")?.getAttribute("aria-expanded")).toBe("false");
        await act(async () => host.querySelector("button")!.click());
        expect(clipboard).toHaveBeenLastCalledWith(prompt);
        expect(success).toHaveBeenCalledTimes(1);
        clipboard.mockRejectedValueOnce(new Error("blocked"));
        await act(async () => host.querySelector("button")!.click());
        expect(warning).toHaveBeenCalledTimes(1);
        const text = host.querySelector("textarea")!;
        expect(text.value).toBe(prompt);
        expect(text.readOnly).toBe(true);
        expect(host.querySelector("[aria-expanded]")?.getAttribute("aria-expanded")).toBe("true");
        await act(async () => root.render(<ProductionInstallPrompt prompt="" />));
        expect(host.querySelector("button")!.disabled).toBe(true);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        context.mockRestore();
        clipboard.mockRestore();
    }
});

test("接入页默认折叠失效授权，文档使用本站地址且打开文档不执行生产写入", async () => {
    const context = spyOn(App, "useApp").mockReturnValue({ message: { success: mock(() => undefined), warning: mock(() => undefined), error: mock(() => undefined) } } as unknown as ReturnType<typeof App.useApp>);
    const previous = useUserStore.getState();
    useUserStore.setState({ user: { id: "guide-owner", username: "owner", displayName: "owner", role: "user", status: "active" } });
    const limits = { budgetMicrocredits: 10000000, maxTasks: 10, maxVideoSeconds: 60 };
    const get = spyOn(http, "get").mockImplementation((async (url: string) =>
        url.endsWith("/setup")
            ? {
                  site: "https://production.example.com",
                  mcpUrl: "https://production.example.com/api/production/mcp",
                  skillUrl: "https://production.example.com/api/production/skill/latest",
                  installerUrl: "https://production.example.com/api/production/skill/install.py",
                  installPrompt: "服务端安装提示词",
                  authMethods: ["bearer"],
                  enabled: true,
              }
            : {
                  items: [
                      { ...limits, id: "active", name: "当前 Agent", expiresAt: "2099-01-01T00:00:00Z" },
                      { ...limits, id: "revoked", name: "已撤销的 Agent", expiresAt: "2099-01-01T00:00:00Z", revokedAt: "2026-01-01T00:00:00Z" },
                      { ...limits, id: "expired", name: "已过期的 Agent", expiresAt: "2000-01-01T00:00:00Z" },
                  ],
              }) as typeof http.get);
    const post = spyOn(http, "post").mockResolvedValue({ items: [] });
    const clipboard = spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
        const archive = host.querySelector("details.production-archive") as HTMLDetailsElement;
        expect(archive.open).toBe(false);
        expect(archive.querySelector("summary")?.textContent).toContain("已失效授权（2）");
        expect(host.querySelector(".production-count")?.textContent).toBe("1");
        expect(host.querySelector("textarea")).toBeNull();
        await act(async () => {
            (host.querySelector('[aria-label="复制 MCP 服务地址"]') as HTMLButtonElement).click();
        });
        expect(clipboard).toHaveBeenLastCalledWith("https://production.example.com/api/production/mcp");
        await act(async () => {
            Array.from(host.querySelectorAll("button"))
                .find((button) => button.textContent === "接入文档")!
                .click();
            await new Promise((resolve) => setTimeout(resolve, 30));
        });
        const dialog = document.querySelector('[role="dialog"]');
        expect(dialog?.textContent).toContain("Agent 生产接入文档");
        expect(dialog?.textContent).toContain("https://production.example.com/api/production/mcp");
        expect(dialog?.textContent).toContain("production_artifacts");
        expect(dialog?.querySelector('a[href="https://production.example.com/api/production/skill/latest"]')).not.toBeNull();
        expect(post.mock.calls.every(([, body]) => (body as { tool: string }).tool === "production_list")).toBe(true);
    } finally {
        await act(async () => root.unmount());
        client.clear();
        host.remove();
        get.mockRestore();
        post.mockRestore();
        clipboard.mockRestore();
        context.mockRestore();
        useUserStore.setState(previous);
    }
});
