import { useState } from "react";
import { Alert, Button, Radio, Skeleton } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GitBranch, ShieldCheck } from "lucide-react";
import { confirmClientMCPMediaSource, getClientMCPMediaSource } from "@/services/api/production";

export function ProductionMediaSource({ userId, confirmationId }: { userId: string; confirmationId: string }) {
    const [selected, setSelected] = useState<string>();
    const client = useQueryClient();
    const key = ["production-media-source", userId, confirmationId];
    const consent = useQuery({ queryKey: key, queryFn: ({ signal }) => getClientMCPMediaSource(confirmationId, signal), retry: false, gcTime: 0 });
    const decide = useMutation({ mutationFn: (approve: boolean) => confirmClientMCPMediaSource(confirmationId, approve, selected), onSuccess: (data) => client.setQueryData(key, data), gcTime: 0 });
    const data = consent.data;
    return (
        <section className="production-consent" aria-labelledby="mcp-source-title">
            <header className="mcp-consent-header">
                <span className="mcp-consent-eyebrow">PIXELSHORT · 生成来源</span>
                <h2 id="mcp-source-title">从哪一版开始创作？</h2>
                <p>选择已有版本，或明确独立新建。确认后回到 Agent 继续核对规格与费用。</p>
            </header>
            {consent.isPending && <Skeleton active />}
            {consent.isError && <Alert type="error" title={consent.error.message} description="请返回 Agent 重新预检；切换账号、画布变化或确认到期都需要重新确认。" />}
            {decide.isError && <Alert type="error" title={decide.error.message} />}
            {data && (
                <>
                    <div className="mcp-consent-client">
                        <GitBranch aria-hidden />
                        <div>
                            <span>正在请求选择来源</span>
                            <strong>{data.clientName}</strong>
                        </div>
                        <span className="mcp-consent-protocol">MCP</span>
                    </div>
                    <div className="mcp-source-request">
                        <strong>本次创作</strong>
                        <p>{data.prompt || "沿用画布提示词"}</p>
                        <small className="production-muted">
                            空间：{data.workspaceId === "personal" ? "个人空间" : "团队空间"} · 画布：{data.canvasId}
                        </small>
                        <p className="production-muted">确认有效至 {new Date(data.expiresAt).toLocaleString()}</p>
                    </div>
                    {data.status === "pending" ? (
                        <Radio.Group aria-label="生成版本来源" className="mcp-source-choices" value={selected} onChange={(event) => setSelected(event.target.value)} disabled={decide.isPending}>
                            {data.choices.map((choice) => (
                                <Radio key={choice.nodeId || "independent"} value={choice.nodeId}>
                                    {choice.label}
                                </Radio>
                            ))}
                        </Radio.Group>
                    ) : (
                        <Alert
                            type={data.status === "approved" ? "success" : "info"}
                            title={data.status === "approved" ? "来源已确认，回到 Agent 继续预检报价" : "已拒绝，Agent 不能继续本次请求"}
                            description={data.status === "approved" ? `已选择：${data.choices.find((choice) => choice.nodeId === data.selectedNodeId)?.label || data.selectedNodeId}` : "如果要改变创作意图，请让 Agent 重新预检。"}
                        />
                    )}
                    <footer className="mcp-consent-footer">
                        <p>
                            <ShieldCheck aria-hidden />
                            这里只确认来源，不会报价、扣费或提交生成任务。
                        </p>
                        {data.status === "pending" && (
                            <div className="mcp-consent-actions">
                                <Button disabled={decide.isPending} onClick={() => decide.mutate(false)}>
                                    拒绝本次请求
                                </Button>
                                <Button type="primary" disabled={selected === undefined || decide.isPending} loading={decide.isPending && decide.variables === true} onClick={() => decide.mutate(true)}>
                                    确认来源
                                </Button>
                            </div>
                        )}
                    </footer>
                </>
            )}
        </section>
    );
}
