import { BookOpen, Download, KeyRound, PlugZap } from "lucide-react";
import { AppDrawer } from "@/components/ui/product/app-drawer";
import type { ProductionSetup } from "@/services/api/production";

const toolGroups = [
    { title: "准备生产", tools: "production_capabilities · production_input_create · production_preview", description: "查询本站模型与能力，提交正文，再预检配置和费用。" },
    { title: "启动与跟进", tools: "production_start · production_get · production_list · production_events", description: "按确认的有限授权启动，查询运行与进度；响应丢失时复用原幂等键。" },
    { title: "处理与交付", tools: "production_control · production_review · production_artifacts", description: "按服务端允许的动作暂停、恢复或审阅，完成后获取成片。" },
];

export function ProductionGuide({ open, onClose, setup }: { open: boolean; onClose: () => void; setup?: ProductionSetup }) {
    return (
        <AppDrawer open={open} onClose={onClose} title="Agent 生产接入文档" size={600}>
            <div className="production-guide">
                <p className="production-muted">连接一次，由服务端持续生产。页面、MCP 和 Skill 共用同一套权限、预算与任务记录。</p>
                <section>
                    <h3>三步开始</h3>
                    <ol className="production-guide-steps">
                        <li>
                            <PlugZap aria-hidden />
                            <div>
                                <strong>安装与连接</strong>
                                <p>复制本站安装提示词交给外部 Agent。它会校验后端托管的 Skill 包，并按实际宿主配置 MCP；不支持自动注册时会给出手工步骤。</p>
                            </div>
                        </li>
                        <li>
                            <KeyRound aria-hidden />
                            <div>
                                <strong>浏览器授权</strong>
                                <p>让 Agent 发起客户端登录，在浏览器登录本站，确认累计积分、任务数、视频秒数与有效期。凭据自动回传，无需复制 Token。</p>
                            </div>
                        </li>
                        <li>
                            <Download aria-hidden />
                            <div>
                                <strong>提交、预检与下载</strong>
                                <p>Agent 提交素材、展示预检结果，按授权启动。后台持续运行，完成后通过页面、MCP 或 Skill 获取成片。</p>
                            </div>
                        </li>
                    </ol>
                </section>
                <section>
                    <h3>本站接入地址</h3>
                    <dl className="production-guide-addresses">
                        <div>
                            <dt>MCP · Streamable HTTP</dt>
                            <dd>
                                <code>{setup?.mcpUrl || "请先读取本站接入配置"}</code>
                            </dd>
                        </div>
                        <div>
                            <dt>认证方式</dt>
                            <dd>优先浏览器 OAuth + PKCE。客户端不支持时，返回本页「有限生产授权 → 创建生产 Token」使用手动方式。添加地址后仍需执行客户端登录；到期后重新授权。</dd>
                        </div>
                        {setup?.skillUrl && (
                            <div>
                                <dt>Skill 发布清单</dt>
                                <dd>
                                    <a href={setup.skillUrl} target="_blank" rel="noreferrer">
                                        查看版本、API 兼容范围与 SHA256
                                    </a>
                                </dd>
                            </div>
                        )}
                        {setup?.installerUrl && (
                            <div>
                                <dt>安装客户端</dt>
                                <dd>
                                    <a href={setup.installerUrl} target="_blank" rel="noreferrer">
                                        查看后端托管的 install.py
                                    </a>
                                </dd>
                            </div>
                        )}
                    </dl>
                </section>
                <section>
                    <h3>配套 Skill 与 MCP 有什么区别？</h3>
                    <p>MCP 提供 10 个可直接调用的生产工具；pixelshort-production Skill 提供操作流程、预算和恢复规则，以及 Python 标准库客户端，两者一起安装。</p>
                    <p>配套客户端支持 login、status、故事提交、预检、启动、进度与事件查询、控制、审阅、产物下载，以及 version/update。MCP 与脚本各自保存凭据；优先使用 MCP，需要 REST 时再单独运行脚本 login。</p>
                    <p>MCP 是远程服务连接，下载的是配套 Skill 包，不需要在本机运行生产服务器。</p>
                </section>
                <section>
                    <h3>可调用的 10 个工具</h3>
                    <p className="production-muted">精确参数以本站 MCP 的 tools/list 为准。</p>
                    {toolGroups.map((group) => (
                        <div className="production-guide-tool" key={group.title}>
                            <strong>{group.title}</strong>
                            <code>{group.tools}</code>
                            <p>{group.description}</p>
                        </div>
                    ))}
                </section>
                <section className="production-guide-note">
                    <BookOpen aria-hidden />
                    <div>
                        <h3>预算与恢复</h3>
                        <p>安装和只读验证不等于授权收费。每次模型提交都会检查剩余额度；授权消耗按提交报价累计，实际实收与冻结单独展示。</p>
                        <p>关闭浏览器或 Agent 不会取消服务端运行。结果未知时先查询原任务；暂停、取消也不保证停止供应商已经受理的请求。不能在运行中扩大原授权。</p>
                        <p>Skill 凭据和恢复记录保存在安装目录之外；更新 Skill 不会撤销服务端 Token，停用时须在本页撤销授权。</p>
                    </div>
                </section>
            </div>
        </AppDrawer>
    );
}
