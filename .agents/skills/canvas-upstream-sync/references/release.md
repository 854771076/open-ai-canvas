# 镜像 CI 与已有站点发布

## GitHub 镜像构建

`.github/workflows/publish-images.yml` 在 main 推送、v 标签及手动触发时构建 web、backend、yingce-agent。构建可并行运行，只有质量检查通过才能推广正式 SHA、版本和 latest 标签。保留服务端 Agent 镜像，即使当前站点仅启用浏览器 worker。

默认发布 GHCR；自定义镜像仓库通过仓库 Actions Variables 配置：

| Variable | 用途 |
| --- | --- |
| `CONTAINER_REGISTRY` | registry 主机名，不含协议；空值使用 ghcr.io |
| `CONTAINER_NAMESPACE` | 命名空间；空值使用小写 GitHub owner |

非 GHCR 仓库使用 Actions Secrets `CONTAINER_REGISTRY_USERNAME`、`CONTAINER_REGISTRY_PASSWORD`。通过安全 stdin 设置，不把密码放命令参数、仓库文件、文档或日志。开启 Actions 并检查 workflow 是否 active；若没有自动运行，检查推送凭据的事件触发限制，按需使用 workflow_dispatch。禁止将 PR 不可信代码与发布凭据一起运行。

若 dispatch 返回 `Actions has been disabled for this repository`，即使 permissions API 显示 enabled、workflow 显示 active，也要读取仓库 Actions 网页提示。GitHub 可能因 fork 的 Actions 使用规模暂停运行，需要已登录维护者在网页重新启用；重复调用 workflow enable 或权限 API 不能证明已解除。没有网页登录态时请求用户完成该步骤，然后重新触发并等待真实运行结果。

使用远端运行结果验收所有架构和正式 manifest，记录三类镜像的准确 digest；不可把 build job 上传成功当作质量检查或推广成功。

ACR 个人版可能拒绝 BuildKit 构建证明附件，报 `unknown manifest class for application/vnd.oci.empty.v1+json`。当前工作流仅对个人版域名关闭 provenance 上传，其他仓库保留默认行为；镜像本体仍按 digest 校验，不能通过忽略 push 错误或绕过质量检查来发布。

## 用户要求部署时

检查目标实际 compose、镜像 digest、数据库、卷、配置和更新器状态。保留既有部署拓扑，按仓库 AGENTS.md 选择发布方式；不要因同步代码而重建数据库、替换密钥或覆盖环境文件。

1. 备份数据库、配置和旧镜像引用，验证备份可恢复。源码构建使用确切 Git 提交的 LF 源文件；嵌入 Skill 的哈希可能受 CRLF 影响。
2. 先在恢复库演练迁移，再用固定 digest 更新服务。数据库迁移后不能假设旧镜像仍能直接回滚，恢复方案必须考虑 schema。
3. 浏览器 worker 与服务端 worker 可并存。部署用户明确要求的模式，核对环境变量及后台运行时设置；仅浏览器模式要检查服务端 worker 未启用、后端未意外拉起内嵌 Node。不要仅凭 YINGCE_AGENT_URL 为空作结论。
4. 核对 readiness、构建 SHA、静态资源、数据库/Redis、模型与插件目录、OIDC redirect、真实 MCP 握手和只读工具、Skill latest 和 ZIP 哈希大小。前端首次启动可能先复制资源，使用有界 readiness 轮询。
5. 仅报告实际完成的验收。登录回调、付费生成和移动端交互未测时明确说明；不以首页 200 替代这些检查。

若推送、迁移、镜像上传或恢复演练失败，保留现有线上服务，查明错误再继续，不无限重试或降级跳过校验。
