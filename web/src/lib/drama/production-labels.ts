export function productionStatusLabel(value: string) {
    return (
        ({ queued: "等待开始", running: "生产中", paused: "已暂停", blocked: "需要处理", waiting_review: "等待审阅", failed: "生产失败", completed: "成片已交付", cancelled: "已取消", canceled: "已取消" } as Record<string, string>)[value] ||
        "正在核对生产状态"
    );
}

export function productionStageLabel(value?: string) {
    return (
        (
            {
                queued: "等待调度",
                adaptation: "原文改编",
                adapt: "原文改编",
                planning: "规划分集",
                plan: "规划分集",
                bible: "提取设定",
                script: "编写剧本",
                assets: "生成参考素材",
                storyboard: "拆分分镜",
                prompts: "撰写提示词",
                review: "等待审阅",
                video: "生成剧情段视频",
                render: "合成成片",
                delivery: "回填交付",
                done: "制作完成",
                completed: "制作完成",
            } as Record<string, string>
        )[value || ""] || "后台处理中"
    );
}

export function productionReasonLabel(value?: string) {
    if (!value) return "";
    const known: Record<string, string> = {
        production_step_failed: "部分制作步骤失败，请检查后重试",
        production_budget_exhausted: "生产预算不足",
        production_task_limit: "已达到授权任务上限",
        production_video_limit: "已达到授权视频时长上限",
        production_credential_revoked: "生产授权已撤销",
        production_credential_expired: "生产授权已到期",
        production_authorization_expired: "原生产授权已失效，请在接入页核对",
        production_canvas_delivery_failed: "成片回填失败，请检查目标画布后重试",
        production_review_rejected: "审阅未通过，生产已暂停",
    };
    return known[value] || (/[\u4e00-\u9fff]/u.test(value) && !/[a-zA-Z_]/u.test(value) ? value : "生产暂时受阻，请打开制作台查看处理建议");
}
