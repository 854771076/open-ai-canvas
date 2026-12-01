import { useRef, useState } from "react";
import { Alert, App, Button, Input, InputNumber, Popconfirm, Spin } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { useUserStore } from "@/stores/use-user-store";
import { controlProduction, createProductionToken, getProductionSetup, listProductionRuns, listProductionTokens, revokeProductionToken, type ProductionLimits } from "@/services/api/production";
import { ProductionInstallPrompt } from "./production-install-prompt";
import { productionReasonLabel, productionStageLabel, productionStatusLabel } from "@/lib/drama/production-labels";

export function ProductionPane() {
    const userId = useUserStore((state) => state.user?.id);
    // 账号切换时销毁一次性凭据及请求状态，凭据不进入任何持久缓存。
    return userId ? <ProductionAccountPane key={userId} userId={userId} /> : <Alert type="info" title="请先登录后配置生产接入" />;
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
    const valid = name.trim() && days && credits && maxTasks && maxVideoSeconds && [days, credits * 1000000, maxTasks, maxVideoSeconds].every((value) => Number.isSafeInteger(value) && value > 0);
    return (
        <div className="space-y-6">
            <div className="settings-pane-header">
                <div>
                    <h2>Agent 生产接入</h2>
                    <p>连接本站生产 MCP 与 Skill；安装连接后，按有限授权启动短剧生产。</p>
                </div>
            </div>
            <section className="settings-section space-y-3">
                {setup.isPending ? (
                    <Spin />
                ) : setup.isError ? (
                    <Alert type="error" title={setup.error.message} action={<Button onClick={() => void setup.refetch()}>重试</Button>} />
                ) : (
                    <>
                        {!setup.data.enabled && <Alert type="warning" title={setup.data.reason || "本站暂未开放自动生产"} />}
                        <p className="break-all text-sm">
                            站点：{setup.data.site}
                            <br />
                            MCP：{setup.data.mcpUrl}
                            <br />
                            认证：{setup.data.authMethods.join("、")}
                        </p>
                        <ProductionInstallPrompt prompt={setup.data.installPrompt} />
                        <p className="text-sm text-muted-foreground">安装只授权接入配置与只读验证。请在宿主的安全凭据配置中填写 Token，不要将 Token 发到聊天。</p>
                    </>
                )}
            </section>
            <section className="settings-section space-y-3">
                <h3>有限生产授权</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                    <label>
                        授权名称
                        <Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
                    </label>
                    <label>
                        有效天数
                        <InputNumber className="!w-full" min={1} max={365} precision={0} value={days} onChange={setDays} />
                    </label>
                    <label>
                        累计积分上限
                        <InputNumber className="!w-full" min={1} precision={0} value={credits} onChange={setCredits} />
                    </label>
                    <label>
                        累计任务上限
                        <InputNumber className="!w-full" min={1} precision={0} value={maxTasks} onChange={setMaxTasks} />
                    </label>
                    <label>
                        累计视频秒数上限
                        <InputNumber className="!w-full" min={1} precision={0} value={maxVideoSeconds} onChange={setMaxVideoSeconds} />
                    </label>
                </div>
                <Button
                    loading={create.isPending}
                    disabled={!valid || !setup.data?.enabled || Boolean(token)}
                    onClick={() => create.mutate({ name: name.trim(), days: days!, budgetMicrocredits: credits! * 1000000, maxTasks: maxTasks!, maxVideoSeconds: maxVideoSeconds! })}
                >
                    创建生产 Token
                </Button>
                {token && (
                    <div className="space-y-2">
                        <Alert type="warning" title="Token 仅展示这一次，请保存在宿主安全凭据配置中" />
                        <Input.TextArea readOnly value={token} aria-label="一次性生产 Token" />
                        <Button onClick={() => setToken("")}>已安全保存，关闭显示</Button>
                    </div>
                )}
                {tokens.isError && <Alert type="error" title={tokens.error.message} action={<Button onClick={() => void tokens.refetch()}>重试</Button>} />}
                {tokens.isPending ? (
                    <Spin />
                ) : tokens.data?.items.length === 0 ? (
                    <p>尚无生产授权。</p>
                ) : (
                    tokens.data?.items.map((item) => (
                        <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3">
                            <div>
                                <b>{item.name}</b>
                                <p className="text-sm text-muted-foreground">
                                    到期：{item.expiresAt} · {formatLimits(item)}
                                    {item.revokedAt ? " · 已撤销" : ""}
                                </p>
                            </div>
                            <Popconfirm title="撤销后此 Token 无法继续生产，是否撤销？" onConfirm={() => revoke.mutateAsync(item.id)}>
                                <Button danger disabled={Boolean(item.revokedAt)} loading={revoke.isPending && revoke.variables === item.id}>
                                    撤销授权
                                </Button>
                            </Popconfirm>
                        </div>
                    ))
                )}
            </section>
            <section className="settings-section space-y-3">
                <div className="flex items-center justify-between">
                    <h3>后台生产运行</h3>
                    <Button onClick={() => void runs.refetch()} loading={runs.isFetching}>
                        刷新
                    </Button>
                </div>
                <Link to="/projects/new?production=1">创建自动成片任务</Link>
                {runs.isError && <Alert type="error" title={runs.error.message} />}
                {runs.isPending ? (
                    <Spin />
                ) : runs.data?.items.length === 0 ? (
                    <p>暂无后台生产运行。</p>
                ) : (
                    runs.data?.items.map((run) => (
                        <article key={run.runId} className="space-y-2 border-b border-border py-3">
                            <Link to={`/projects/${encodeURIComponent(run.projectId)}`}>{run.name || run.runId}</Link>
                            <p>
                                {productionStatusLabel(run.status)} · {productionStageLabel(run.stage)} · 任务 {run.tasksUsed}/{run.maxTasks} · 视频 {run.videoSecondsUsed}/{run.maxVideoSeconds} 秒
                            </p>
                            <p className="text-sm text-muted-foreground">
                                {formatLimits(run)}
                                {` · 已承诺 ${run.committedMicrocredits / 1000000} 积分 · 实收 ${(run.chargedMicrocredits || 0) / 1000000} 积分 · 冻结 ${(run.heldMicrocredits || 0) / 1000000} 积分`}
                                {run.reason ? ` · ${productionReasonLabel(run.reason)}` : ""}
                            </p>
                            <div className="flex flex-wrap gap-2">
                                {(["pause", "resume", "retry", "cancel"] as const).map((action) => {
                                    const allowed = run.allowedActions.includes(action);
                                    const label = { pause: "暂停", resume: "恢复", retry: "重试", cancel: "取消" }[action];
                                    return (
                                        allowed && (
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
                                                <Button size="small" danger={action === "cancel"} loading={control.isPending && control.variables?.runId === run.runId}>
                                                    {label}
                                                </Button>
                                            </Popconfirm>
                                        )
                                    );
                                })}
                            </div>
                            {run.allowedActions.includes("review") && <Link to={`/projects/${encodeURIComponent(run.projectId)}`}>打开制作台审阅</Link>}
                        </article>
                    ))
                )}
            </section>
        </div>
    );
}

function formatLimits(limits: ProductionLimits) {
    return `${limits.budgetMicrocredits / 1000000} 积分 / ${limits.maxTasks} 个任务 / ${limits.maxVideoSeconds} 秒视频`;
}
