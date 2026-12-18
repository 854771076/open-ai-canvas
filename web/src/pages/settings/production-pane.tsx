import { useRef, useState } from "react";
import { Alert, App, Button, Input, InputNumber, Popconfirm, Skeleton } from "antd";
import { ArrowUpRight, BookOpen, Cable, ChevronDown, Copy, KeyRound, Plus, RefreshCw, ShieldCheck, Workflow } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { useUserStore } from "@/stores/use-user-store";
import { AppDrawer } from "@/components/ui/product/app-drawer";
import { StatusBadge, type StatusBadgeProps } from "@/components/ui/base/badges/status-badge";
import { controlProduction, createProductionToken, getProductionSetup, listProductionRuns, listProductionTokens, revokeProductionToken, type ProductionCredential, type ProductionLimits, type ClientMCPAccess } from "@/services/api/production";
import { ClientMCPAccessFields, accessWithLimits } from "./client-mcp-access";
import { ProductionInstallPrompt } from "./production-install-prompt";
import { ProductionGuide } from "./production-guide";
import { ProductionConsent } from "./production-consent";
import { ProductionMediaSource } from "./production-media-source";
import { ProductionCapabilityMap } from "./production-capability-map";
import { productionReasonLabel, productionStageLabel, productionStatusLabel } from "@/lib/drama/production-labels";
import "./production-pane.css";

const runTones: Record<string, StatusBadgeProps["tone"]> = { completed: "success", running: "loading", queued: "loading", blocked: "warning", waiting_review: "warning", paused: "neutral", failed: "error" };

export function ProductionPane() {
    const userId = useUserStore((state) => state.user?.id);
    const [search] = useSearchParams();
    // 账号切换时销毁一次性凭据及请求状态，凭据不进入任何持久缓存。
    if (!userId) return <Alert type="info" title="请先登录后配置生产接入" />;
    const source = search.get("mediaSource");
    if (source) return <ProductionMediaSource key={`${userId}:${source}`} userId={userId} confirmationId={source} />;
    return search.get("authorize") === "1" ? <ProductionConsent key={`${userId}:${search.toString()}`} userId={userId} /> : <ProductionAccountPane key={userId} userId={userId} />;
}

function ProductionAccountPane({ userId }: { userId: string }) {
    const { message } = App.useApp();
    const client = useQueryClient();
    const [name, setName] = useState("");
    const [days, setDays] = useState<number | null>(30);
    const [credits, setCredits] = useState<number | null>(null);
    const [maxTasks, setMaxTasks] = useState<number | null>(100);
    const [maxVideoSeconds, setMaxVideoSeconds] = useState<number | null>(600);
    const [token, setToken] = useState("");
    const [access, setAccess] = useState<ClientMCPAccess>({ scopes: ["production"], workspaces: [] });
    const [guideOpen, setGuideOpen] = useState(false);
    const [authorizationOpen, setAuthorizationOpen] = useState(false);
    const controlKeys = useRef(new Map<string, string>());
    const setup = useQuery({ queryKey: ["production-setup", userId], queryFn: ({ signal }) => getProductionSetup(signal), gcTime: 0 });
    const tokens = useQuery({ queryKey: ["production-tokens", userId], queryFn: ({ signal }) => listProductionTokens(signal), gcTime: 0 });
    const runs = useQuery({ queryKey: ["production-runs", userId], queryFn: ({ signal }) => listProductionRuns(signal), gcTime: 0, refetchInterval: 10000 });
    const error = (err: Error) => message.error(err.message);
    const refreshTokens = () => client.invalidateQueries({ queryKey: ["production-tokens", userId] });
    const create = useMutation({
        mutationFn: createProductionToken,
        gcTime: 0,
        onSuccess: (data) => {
            setToken(data.token);
            create.reset();
            void refreshTokens();
        },
        onError: error,
    });
    const revoke = useMutation({
        mutationFn: revokeProductionToken,
        onSuccess: () => {
            setToken("");
            void refreshTokens();
        },
        onError: error,
    });
    const control = useMutation({
        mutationFn: controlProduction,
        onSuccess: () => client.invalidateQueries({ queryKey: ["production-runs", userId] }),
        onError: (err) => {
            error(err);
            void runs.refetch();
        },
    });
    const needsBudget = access.scopes.includes("production") || access.workspaces.some((space) => space.generate && access.scopes.includes("canvas:generate"));
    const valid =
        name.trim() &&
        days &&
        access.scopes.length > 0 &&
        (!access.scopes.includes("canvas:read") || access.workspaces.length > 0) &&
        (!needsBudget || (credits && maxTasks && maxVideoSeconds !== null && [days, credits * 1000000, maxTasks].every((value) => Number.isSafeInteger(value) && value > 0) && Number.isSafeInteger(maxVideoSeconds) && maxVideoSeconds >= 0));
    const now = Date.now();
    const activeTokens = (tokens.data?.items || []).filter((item) => !item.revokedAt && new Date(item.expiresAt).getTime() > now);
    const inactiveTokens = (tokens.data?.items || []).filter((item) => !activeTokens.includes(item));
    const closeAuthorization = () => {
        setToken("");
        setAuthorizationOpen(false);
    };
    const renderCredential = (item: ProductionCredential) => (
        <div key={item.id} className="production-credential">
            <KeyRound size={17} aria-hidden />
            <div className="production-credential-copy">
                <strong>{item.name}</strong>
                <p>
                    {(item.scopes || ["production"]).includes("production") ? `短剧 ${formatLimits(item)}` : "画布访问"}
                    {item.workspaces?.map((space) => (
                        <span key={space.workspaceId}>
                            {" "}
                            · {space.workspaceId === "personal" ? "个人空间" : setup.data?.teams?.find((team) => team.id === space.workspaceId)?.name || "团队空间"}：{space.generate ? formatLimits(space) : space.write ? "可编辑" : "只读"}
                        </span>
                    ))}
                    <span className="production-separator">·</span>到期 {formatProductionDate(item.expiresAt)}
                </p>
            </div>
            {item.revokedAt ? (
                <StatusBadge label="已撤销" />
            ) : new Date(item.expiresAt).getTime() <= now ? (
                <StatusBadge label="已过期" />
            ) : (
                <Popconfirm title="撤销后此 Token 无法继续生产，是否撤销？" onConfirm={() => revoke.mutateAsync(item.id)}>
                    <Button danger loading={revoke.isPending && revoke.variables === item.id}>
                        撤销授权
                    </Button>
                </Popconfirm>
            )}
        </div>
    );
    const copyEndpoint = async () => {
        if (!setup.data?.mcpUrl) return;
        try {
            await navigator.clipboard.writeText(setup.data.mcpUrl);
            message.success("已复制 MCP 地址");
        } catch {
            message.warning("剪贴板不可用，请选中地址手动复制");
        }
    };
    return (
        <div className="production-pane">
            <header className="production-heading">
                <div>
                    <h2>Agent 与 MCP 接入</h2>
                    <p>连接个人和团队画布，委托 Agent 编辑、生成，或完成个人短剧生产。</p>
                </div>
                <Button icon={<BookOpen size={15} aria-hidden />} onClick={() => setGuideOpen(true)}>
                    接入文档
                </Button>
            </header>

            <section className="production-connect" aria-labelledby="production-connect-title">
                <div className="production-connect-heading">
                    <div className="production-icon">
                        <Cable aria-hidden />
                    </div>
                    <div className="production-connect-copy">
                        <h3 id="production-connect-title">连接你的 Agent</h3>
                        <p>复制安装提示词，交给 Codex、Claude Code 或其他 MCP 宿主。</p>
                    </div>
                    {setup.data && <StatusBadge tone={setup.data.enabled ? "success" : "warning"} label={setup.data.enabled ? "自动生产已开放" : "自动生产未开放"} />}
                </div>
                {setup.isPending ? (
                    <Skeleton active paragraph={{ rows: 2 }} title={false} />
                ) : setup.isError ? (
                    <Alert type="error" title={setup.error.message} action={<Button onClick={() => void setup.refetch()}>重试</Button>} />
                ) : (
                    <>
                        {!setup.data.enabled && <Alert type="warning" title={setup.data.reason || "本站暂未开放自动生产"} />}
                        <div className="production-endpoint">
                            <div>
                                <span>MCP 服务地址</span>
                                <code>{setup.data.mcpUrl}</code>
                            </div>
                            <Button icon={<Copy size={15} aria-hidden />} aria-label="复制 MCP 服务地址" onClick={() => void copyEndpoint()} />
                        </div>
                        <div className="production-connection-meta">
                            <span>Streamable HTTP</span>
                            <span>{setup.data.authMethods.map((method) => (method === "oauth" ? "浏览器授权" : method === "bearer" ? "手动 Token" : method)).join("、")}</span>
                            <span>个人与团队空间</span>
                        </div>
                        <ProductionInstallPrompt prompt={setup.data.installPrompt} />
                        <Alert type="info" title="优先使用浏览器授权，无需手动输入 Token" description="把安装提示词交给 Agent，完成添加后执行客户端的登录操作，在浏览器确认额度。客户端不支持 OAuth 时，再使用下方「创建生产 Token」。" />
                        <p className="production-security">
                            <ShieldCheck size={15} aria-hidden />
                            安装不会启动收费任务。浏览器授权时由你设置生产额度，之后可在下方管理和撤销。
                        </p>
                    </>
                )}
            </section>

            <ProductionCapabilityMap />

            <section className="production-section" aria-labelledby="production-authorization-title">
                <div className="production-section-heading">
                    <div>
                        <h3 id="production-authorization-title">
                            有限生产授权 <span className="production-count">{activeTokens.length}</span>
                        </h3>
                        <p>浏览器授权与手动 Token 都在这里管理，空间、读写和生成权限分别确认，随时撤销。</p>
                    </div>
                    <Button icon={<Plus size={15} aria-hidden />} disabled={!setup.data} onClick={() => setAuthorizationOpen(true)}>
                        创建生产 Token
                    </Button>
                </div>
                {tokens.isError && <Alert type="error" title={tokens.error.message} action={<Button onClick={() => void tokens.refetch()}>重试</Button>} />}
                {tokens.isPending ? (
                    <Skeleton active paragraph={{ rows: 1 }} title={false} />
                ) : !tokens.isError && activeTokens.length === 0 ? (
                    <div className="production-empty">
                        <KeyRound aria-hidden />
                        <div>
                            <strong>还没有有效授权</strong>
                            <p>让 Agent 发起浏览器授权即可连接。不支持浏览器授权时，点击「创建生产 Token」，将凭据保存在客户端安全配置中。</p>
                        </div>
                    </div>
                ) : (
                    <div className="production-credentials">{activeTokens.map(renderCredential)}</div>
                )}
                {inactiveTokens.length > 0 && (
                    <details className="production-archive">
                        <summary>
                            已失效授权（{inactiveTokens.length}）<ChevronDown size={15} aria-hidden />
                        </summary>
                        <div className="production-credentials">{inactiveTokens.map(renderCredential)}</div>
                    </details>
                )}
            </section>

            <section className="production-section" aria-labelledby="production-runs-title">
                <div className="production-section-heading">
                    <div>
                        <h3 id="production-runs-title">后台生产运行</h3>
                        <p>关掉浏览器后继续生产，回到这里查看进度和成片。</p>
                    </div>
                    <Button icon={<RefreshCw size={15} aria-hidden />} onClick={() => void runs.refetch()} loading={runs.isFetching}>
                        刷新
                    </Button>
                </div>
                {runs.isError && <Alert type="error" title={runs.error.message} />}
                {runs.isPending ? (
                    <Skeleton active paragraph={{ rows: 3 }} title={false} />
                ) : !runs.isError && runs.data?.items.length === 0 ? (
                    <div className="production-empty">
                        <Workflow aria-hidden />
                        <div>
                            <strong>准备好开始第一部短剧了吗？</strong>
                            <p>从短剧页面创建任务，或让已连接的 Agent 提交素材并预检。</p>
                            <Link to="/projects/new?production=1">
                                创建自动成片任务 <ArrowUpRight size={14} aria-hidden />
                            </Link>
                        </div>
                    </div>
                ) : (
                    <div className="production-runs">
                        {runs.data?.items.map((run) => (
                            <article key={run.runId} className="production-run">
                                <div className="production-run-heading">
                                    <div>
                                        <Link className="production-run-title" to={`/projects/${encodeURIComponent(run.projectId)}`}>
                                            {run.name || run.runId}
                                            <ArrowUpRight size={15} aria-hidden />
                                        </Link>
                                        {run.createdAt && <p className="production-muted">{formatProductionDate(run.createdAt)}</p>}
                                    </div>
                                    <StatusBadge tone={runTones[run.status] || "neutral"} label={`${productionStatusLabel(run.status)} · ${productionStageLabel(run.stage)}`} />
                                </div>
                                <div className="production-run-metrics">
                                    <div>
                                        <span>实际费用</span>
                                        <strong>实收 {formatCredits(run.chargedMicrocredits || 0)} 积分</strong>
                                    </div>
                                    <div>
                                        <span>生成任务</span>
                                        <strong>
                                            {run.tasksUsed}
                                            <small> / {run.maxTasks}</small>
                                        </strong>
                                    </div>
                                    <div>
                                        <span>视频授权用量</span>
                                        <strong>
                                            {run.videoSecondsUsed}
                                            <small> / {run.maxVideoSeconds} 秒</small>
                                        </strong>
                                    </div>
                                </div>
                                {run.reason && <p className="production-run-reason">{productionReasonLabel(run.reason)}</p>}
                                <div className="production-run-footer">
                                    <details className="production-billing">
                                        <summary>
                                            费用与授权明细
                                            <ChevronDown size={14} aria-hidden />
                                        </summary>
                                        <p>
                                            {formatLimits(run)} · 已承诺 {formatCredits(run.committedMicrocredits)} 积分 · 冻结 {formatCredits(run.heldMicrocredits || 0)} 积分
                                        </p>
                                    </details>
                                    <div className="production-actions">
                                        {(["pause", "resume", "retry", "cancel"] as const).map((action) => {
                                            if (!run.allowedActions.includes(action)) return null;
                                            const label = { pause: "暂停", resume: "恢复", retry: "重试", cancel: "取消" }[action];
                                            return (
                                                <Popconfirm
                                                    key={action}
                                                    title={`确认${label}此运行？已接受的任务和费用仍会保留。`}
                                                    onConfirm={() => {
                                                        const identity = `${run.runId}/${run.revision}/${action}`;
                                                        const idempotencyKey = controlKeys.current.get(identity) || crypto.randomUUID();
                                                        controlKeys.current.set(identity, idempotencyKey);
                                                        return control.mutateAsync({ runId: run.runId, action, expectedRevision: run.revision, idempotencyKey });
                                                    }}
                                                >
                                                    <Button danger={action === "cancel"} loading={control.isPending && control.variables?.runId === run.runId}>
                                                        {label}
                                                    </Button>
                                                </Popconfirm>
                                            );
                                        })}
                                        {run.allowedActions.includes("review") && <Link to={`/projects/${encodeURIComponent(run.projectId)}`}>打开制作台审阅</Link>}
                                    </div>
                                </div>
                            </article>
                        ))}
                        {runs.data && runs.data.items.length > 0 && (
                            <Link className="production-new-run" to="/projects/new?production=1">
                                <Plus size={15} aria-hidden />
                                创建自动成片任务
                            </Link>
                        )}
                    </div>
                )}
            </section>

            <ProductionGuide open={guideOpen} onClose={() => setGuideOpen(false)} setup={setup.data} />
            <AppDrawer open={authorizationOpen} onClose={closeAuthorization} title="新建有限生产授权" size={480} maskClosable={!create.isPending} closable={!create.isPending} keyboard={!create.isPending}>
                <div className="production-authorization-form">
                    {token ? (
                        <>
                            <Alert type="success" title="生产授权已创建" />
                            <p className="production-muted">Token 仅展示这一次，请保存在宿主安全凭据配置中。关闭后无法再次查看。</p>
                            <Input.TextArea readOnly value={token} aria-label="一次性生产 Token" autoSize={{ minRows: 3, maxRows: 5 }} />
                            <Button onClick={closeAuthorization}>已安全保存，关闭显示</Button>
                        </>
                    ) : (
                        <>
                            <p className="production-muted">授权限定累计用量，不会立即扣费。每个 Agent 使用独立 Token，便于管理和撤销。</p>
                            <ClientMCPAccessFields requested={setup.data?.scopeOptions || ["production"]} teams={setup.data?.teams || []} access={access} onChange={setAccess} />
                            <label>
                                授权名称
                                <Input value={name} placeholder="例如：Codex 短剧助手" maxLength={80} onChange={(event) => setName(event.target.value)} />
                            </label>
                            {needsBudget && (
                                <>
                                    <p className="production-muted">以下额度分别适用于短剧生产和每个允许生成的空间；各自累计，不跨空间借用。</p>
                                    <label>
                                        累计积分上限
                                        <InputNumber className="!w-full" min={1} precision={0} value={credits} placeholder="填写本次可用的积分额度" onChange={setCredits} />
                                    </label>
                                    <div className="production-form-grid">
                                        <label>
                                            累计任务上限
                                            <InputNumber className="!w-full" min={1} max={5000} precision={0} value={maxTasks} onChange={setMaxTasks} />
                                        </label>
                                        <label>
                                            累计视频秒数上限
                                            <InputNumber className="!w-full" min={1} max={36000} precision={0} value={maxVideoSeconds} onChange={setMaxVideoSeconds} />
                                        </label>
                                    </div>
                                </>
                            )}
                            <label>
                                有效天数
                                <InputNumber className="!w-full" min={1} max={365} precision={0} value={days} onChange={setDays} />
                            </label>
                            <p className="production-security">
                                <ShieldCheck size={16} aria-hidden />
                                不要将 Token 放进聊天、安装提示词或分享链接。
                            </p>
                            <div className="production-actions">
                                <Button
                                    type="primary"
                                    loading={create.isPending}
                                    disabled={!valid || !setup.data}
                                    onClick={() => {
                                        const limits = { budgetMicrocredits: (credits || 0) * 1000000, maxTasks: maxTasks || 0, maxVideoSeconds: maxVideoSeconds || 0 };
                                        create.mutate({ name: name.trim(), days: days!, ...(needsBudget ? limits : {}), ...accessWithLimits(access, limits) });
                                    }}
                                >
                                    创建生产 Token
                                </Button>
                                <Button disabled={create.isPending} onClick={closeAuthorization}>
                                    取消
                                </Button>
                            </div>
                        </>
                    )}
                </div>
            </AppDrawer>
        </div>
    );
}

function formatLimits(limits: ProductionLimits) {
    return `${formatCredits(limits.budgetMicrocredits)} 积分 / ${limits.maxTasks} 个任务 / ${limits.maxVideoSeconds} 秒视频`;
}

function formatCredits(microcredits: number) {
    return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 6 }).format(microcredits / 1000000);
}

function formatProductionDate(value: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "时间不可用" : new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
}
