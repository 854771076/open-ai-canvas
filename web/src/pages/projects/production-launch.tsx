import { useRef, useState } from "react";
import { Alert, App, Button, InputNumber } from "antd";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { previewProduction, startProduction, type ProductionPreview, type ProductionStartReceipt } from "@/services/api/production";
import type { CreateDramaInput } from "@/services/api/drama";
import { useUserStore } from "@/stores/use-user-store";
import { clearProductionStartReceipt, readProductionStartReceipt, saveProductionStartReceipt } from "@/lib/drama/production-start-recovery";

export function ProductionLaunch({ disabled, getRequest, destinationCanvasId, draftProjectId }: { disabled: boolean; getRequest: () => CreateDramaInput; destinationCanvasId?: string; draftProjectId?: string }) {
    const userId = useUserStore((state) => state.user?.id);
    return userId ? <ProductionAccountLaunch key={userId} userId={userId} disabled={disabled} getRequest={getRequest} destinationCanvasId={destinationCanvasId} draftProjectId={draftProjectId} /> : <Alert type="warning" title="请先登录后启动生产" />;
}

export function ProductionStartRecovery() {
    const userId = useUserStore((state) => state.user?.id);
    return userId ? <ProductionAccountLaunch key={userId} userId={userId} disabled recoveryOnly /> : null;
}

function ProductionAccountLaunch({
    userId,
    disabled,
    getRequest,
    destinationCanvasId,
    draftProjectId,
    recoveryOnly = false,
}: {
    userId: string;
    disabled: boolean;
    getRequest?: () => CreateDramaInput;
    destinationCanvasId?: string;
    draftProjectId?: string;
    recoveryOnly?: boolean;
}) {
    const { message } = App.useApp();
    const navigate = useNavigate();
    const [maxTasks, setMaxTasks] = useState<number | null>(100);
    const [maxVideoSeconds, setMaxVideoSeconds] = useState<number | null>(600);
    const [prepared, setPrepared] = useState<ProductionPreview>();
    const [pending, setPending] = useState(() => readProductionStartReceipt(userId));
    const key = useRef("");
    const preview = useMutation({
        mutationFn: previewProduction,
        onSuccess: (result) => {
            setPrepared(result);
            key.current = crypto.randomUUID();
        },
        onError: (err) => message.error(err.message),
    });
    // 启动响应丢失后保留同一份预览与请求键，用户重试时核对原运行，不重新创建收费生产。
    const start = useMutation({
        mutationFn: startProduction,
        onSuccess: (run) => {
            try {
                clearProductionStartReceipt(userId);
            } catch {
                /* 已取得运行身份后仍进入项目，避免把清理失败误报为启动失败。 */
            }
            setPending(undefined);
            navigate(`/projects/${encodeURIComponent(run.projectId)}`);
        },
        onError: (err) => message.error(err.message),
    });
    const submit = (receipt: ProductionStartReceipt) => {
        try {
            saveProductionStartReceipt(userId, receipt);
        } catch {
            message.error("浏览器无法保存启动核对信息，请允许本站会话存储后再开工");
            return;
        }
        setPending(receipt);
        start.mutate(receipt);
    };
    const valid = [maxTasks, maxVideoSeconds].every((value) => value !== null && Number.isSafeInteger(value) && value > 0);
    if (recoveryOnly && !pending) return null;
    return (
        <div className="space-y-3" aria-label="自动成片生产">
            <p className="text-sm">后台自动成片：预检通过后授权开工，关闭浏览器后继续生产。需设置大于零的积分预算。</p>
            {!recoveryOnly && (
                <>
                    <label className="block">
                        任务上限
                        <InputNumber className="!w-full" min={1} precision={0} value={maxTasks} disabled={Boolean(prepared || pending)} onChange={setMaxTasks} />
                    </label>
                    <label className="block">
                        视频累计秒数上限
                        <InputNumber className="!w-full" min={1} precision={0} value={maxVideoSeconds} disabled={Boolean(prepared || pending)} onChange={setMaxVideoSeconds} />
                    </label>
                </>
            )}
            {pending ? (
                <>
                    <Alert type="warning" title="有一次启动结果待确认" description="使用已保存的预览与原请求键核对运行，不会提交新的正文或扩大授权。" />
                    <Button type="primary" block loading={start.isPending} onClick={() => submit(pending)}>
                        核对并重试原启动
                    </Button>
                </>
            ) : !prepared ? (
                <Button
                    block
                    disabled={disabled || !valid}
                    loading={preview.isPending}
                    onClick={() => {
                        if (!getRequest) return;
                        const request = getRequest();
                        if (!Number.isSafeInteger(request.budgetMicrocredits) || request.budgetMicrocredits <= 0) {
                            message.error("请先设置大于零的有限积分预算");
                            return;
                        }
                        preview.mutate({
                            request: { ...request, start: true, settings: { ...request.settings, automaticFinal: true, mediaMode: "auto", reviewMode: "auto" } },
                            limits: { budgetMicrocredits: request.budgetMicrocredits, maxTasks: maxTasks!, maxVideoSeconds: maxVideoSeconds! },
                            destinationCanvasId,
                            draftProjectId,
                        });
                    }}
                >
                    预检一键生产
                </Button>
            ) : (
                <>
                    <Alert
                        type={prepared.readyToStart ? "info" : "warning"}
                        title={prepared.readyToStart ? "预检通过，请确认本次有限生产授权" : prepared.reason || "当前配置尚不能启动生产"}
                        description={`${prepared.request.name}；${prepared.limits.budgetMicrocredits / 1000000} 积分 / ${prepared.limits.maxTasks} 个任务 / ${prepared.limits.maxVideoSeconds} 秒视频。按服务端预检快照生产，后续修改表单需重新预检。`}
                    />
                    {prepared.estimate && (
                        <p className="text-sm">
                            预估用量：{prepared.estimate.episodes} 集、{prepared.estimate.images} 张参考图、{prepared.estimate.videos} 段视频，约 {prepared.estimate.durationMinutes} 分钟。
                            {prepared.estimate.priced ? `预计 ${prepared.estimate.minMicrocredits / 1000000}–${prepared.estimate.maxMicrocredits / 1000000} 积分。` : "部分模型尚无报价，暂不能给出完整费用估计。"}
                            费用估计会随实际制作变化，上方授权上限是本次生产的硬边界。{prepared.estimate.note}
                        </p>
                    )}
                    <Button type="primary" block disabled={!prepared.readyToStart} loading={start.isPending} onClick={() => submit({ previewId: prepared.previewId, digest: prepared.digest, idempotencyKey: key.current })}>
                        {start.isError ? "核对并重试原启动" : "授权并开始自动成片"}
                    </Button>
                    {!start.isError && (
                        <Button block disabled={start.isPending} onClick={() => setPrepared(undefined)}>
                            返回修改并重新预检
                        </Button>
                    )}
                    {start.isError && <p className="text-sm">启动结果未确认，请使用原请求重试，或到 Agent 生产接入页核对运行。</p>}
                </>
            )}
        </div>
    );
}
