import { BookOpen, Cable, Clapperboard, FileText, Film, ListChecks, ShieldCheck } from "lucide-react";

export function ProductionCapabilityMap() {
    return (
        <section className="production-section" aria-labelledby="production-capability-title">
            <h3 id="production-capability-title">连接后，你的 Agent 能做什么？</h3>
            <ol className="production-capability-flow" aria-label="从安装到成片的流程">
                <li>
                    <Cable aria-hidden />
                    <strong>添加 MCP + 安装 Skill</strong>
                    <span>连接工具，学习生产流程</span>
                </li>
                <li>
                    <ShieldCheck aria-hidden />
                    <strong>浏览器登录授权</strong>
                    <span>选择个人／团队空间、权限与额度</span>
                </li>
                <li>
                    <Clapperboard aria-hidden />
                    <strong>编辑画布、预检与生成</strong>
                    <span>文本／图片／视频／音频沿用平台任务</span>
                </li>
                <li>
                    <Film aria-hidden />
                    <strong>查看进度与下载成片</strong>
                    <span>需要时审阅、暂停或重试</span>
                </li>
            </ol>
            <div className="production-capability-grid">
                <article>
                    <FileText aria-hidden />
                    <strong>MCP：画布创作＋10 项短剧生产</strong>
                    <p>个人与团队画布的创建、节点与连线、分镜和看板、素材绑定、生成任务与下载；另提供个人短剧的预检、开工、审阅和自动成片。</p>
                </article>
                <article>
                    <BookOpen aria-hidden />
                    <strong>配套 Skill：pixelshort-production</strong>
                    <p>包含空间选择、画布操作、生产流程、预算与恢复规则，以及 Python 客户端。支持浏览器登录、REST 调用、下载和安装更新。</p>
                </article>
                <article>
                    <ListChecks aria-hidden />
                    <strong>安装验收</strong>
                    <p>确认 Skill 已安装、客户端已配置、授权已完成，并通过真实 MCP 握手和能力查询。安装本身不会开工。</p>
                </article>
            </div>
        </section>
    );
}
