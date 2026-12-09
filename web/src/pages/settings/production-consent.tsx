import { useState } from "react";
import { Alert, Button, InputNumber, Skeleton } from "antd";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { ShieldCheck } from "lucide-react";
import { authorizeProduction, getProductionConsent, type ClientMCPAccess, type ClientMCPScope } from "@/services/api/production";
import { ClientMCPAccessFields, accessWithLimits } from "./client-mcp-access";

const oauthParams = ["client_id", "redirect_uri", "response_type", "resource", "scope", "state", "code_challenge", "code_challenge_method"];

export function ProductionConsent({ userId }: { userId: string }) {
    const [search] = useSearchParams();
    const params = Object.fromEntries(oauthParams.map((key) => [key, search.get(key) || ""]));
    const query = new URLSearchParams(params).toString();
    const [credits, setCredits] = useState<number | null>(null);
    const [tasks, setTasks] = useState<number | null>(100);
    const [seconds, setSeconds] = useState<number | null>(600);
    const [days, setDays] = useState<number | null>(30);
    const requested = (search.get("scope") || "production").split(/\s+/).filter(Boolean) as ClientMCPScope[];
    const [access, setAccess] = useState<ClientMCPAccess>({
        scopes: requested.includes("production") ? ["production"] : ["canvas:read"],
        workspaces: requested.includes("production") ? [] : [{ workspaceId: "personal", read: true, write: false, generate: false, budgetMicrocredits: 0, maxTasks: 0, maxVideoSeconds: 0 }],
    });
    const needsBudget = access.scopes.includes("production") || access.workspaces.some((space) => space.generate && access.scopes.includes("canvas:generate"));
    const limits = { budgetMicrocredits: (credits || 0) * 1000000, maxTasks: tasks || 0, maxVideoSeconds: seconds || 0 };
    const consent = useQuery({ queryKey: ["production-consent", userId, query], queryFn: ({ signal }) => getProductionConsent(query, signal), retry: false, gcTime: 0 });
    const authorize = useMutation({
        mutationFn: (approve: boolean) => authorizeProduction(params, approve, approve ? { ...(needsBudget ? limits : {}), days: days!, ...accessWithLimits(access, limits) } : undefined),
        onSuccess: ({ redirectUrl }) => window.location.assign(redirectUrl),
        gcTime: 0,
    });
    const budgetValid =
        credits !== null &&
        tasks !== null &&
        seconds !== null &&
        days !== null &&
        Number.isSafeInteger(credits * 1000000) &&
        credits > 0 &&
        credits <= 1000000 &&
        Number.isInteger(tasks) &&
        tasks >= 1 &&
        tasks <= 5000 &&
        Number.isInteger(seconds) &&
        seconds >= 0 &&
        seconds <= 36000 &&
        Number.isInteger(days) &&
        days >= 1 &&
        days <= 365;
    const valid = access.scopes.length > 0 && (!access.scopes.includes("canvas:read") || access.workspaces.length > 0) && days !== null && Number.isInteger(days) && days >= 1 && days <= 365 && (!needsBudget || budgetValid);
    return (
        <section className="production-connect production-consent" aria-labelledby="production-consent-title">
            <ShieldCheck aria-hidden />
            <h2 id="production-consent-title">授权连接 PixelShort</h2>
            {consent.isPending && <Skeleton active />}
            {consent.isError && <Alert type="error" title={consent.error.message} description="授权请求无法验证，请返回客户端重新发起登录。" />}
            {authorize.isError && <Alert type="error" title={authorize.error.message} />}
            {consent.data && (
                <>
                    <p>
                        <strong>{consent.data.clientName}</strong> 请求连接 PixelShort。请选择允许的能力、空间和有效期，确认后凭据将自动回传客户端。
                    </p>
                    <Alert type="info" title="授权不会立即扣费" description="连接后可提交故事、预检、启动及跟进后台生产、处理审阅和下载成片。后续任务受以下累计额度约束，可随时在「Agent 生产接入」撤销。" />
                    <div className="production-authorization-form">
                        <ClientMCPAccessFields requested={consent.data.scopeOptions || requested} teams={consent.data.teams || []} access={access} onChange={setAccess} />
                        {needsBudget && (
                            <>
                                <p className="production-muted">以下上限分别适用于个人短剧生产，以及每个允许生成的空间；各自累计，不跨空间借用。授权不会立即扣费。</p>
                                <label>
                                    累计积分上限
                                    <InputNumber className="!w-full" min={1} max={1000000} precision={0} value={credits} placeholder="填写允许此 Agent 使用的积分" onChange={setCredits} />
                                </label>
                                <div className="production-form-grid">
                                    <label>
                                        累计任务上限
                                        <InputNumber className="!w-full" min={1} max={5000} precision={0} value={tasks} onChange={setTasks} />
                                    </label>
                                    <label>
                                        累计视频秒数上限
                                        <InputNumber className="!w-full" min={0} max={36000} precision={0} value={seconds} onChange={setSeconds} />
                                    </label>
                                </div>
                            </>
                        )}
                        <label>
                            有效天数
                            <InputNumber className="!w-full" min={1} max={365} precision={0} value={days} onChange={setDays} />
                        </label>
                    </div>
                    <details>
                        <summary>查看客户端与回传地址</summary>
                        <p className="production-muted">客户端：{consent.data.clientId}</p>
                        <p className="production-muted">回传地址：{consent.data.redirectUri}</p>
                        <p className="production-muted">服务：{consent.data.resource}</p>
                    </details>
                    <div className="production-actions">
                        <Button type="primary" disabled={!valid || authorize.isPending} loading={authorize.isPending && authorize.variables === true} onClick={() => authorize.mutate(true)}>
                            同意授权并连接
                        </Button>
                        <Button disabled={authorize.isPending} onClick={() => authorize.mutate(false)}>
                            拒绝并返回客户端
                        </Button>
                    </div>
                    <p className="production-muted">无需复制 Token 或发送到聊天。到期后需重新登录并确认授权。</p>
                </>
            )}
        </section>
    );
}
