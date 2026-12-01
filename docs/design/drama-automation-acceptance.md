# 短剧自动生产本地验收记录

范围：有限授权 → 后台短剧生产 → 服务恢复 → 服务端合成 → 下载与个人画布回填，以及普通用户 MCP、托管 Skill 和安装提示词。按用户要求使用受控模型结果，不调用付费模型，不部署。

## 已实现与验证

| 边界 | 证据与结果 |
| --- | --- |
| 生产主链 | `TestProductionEndToEndResumesAndDownloadsTwoRealFinals` 通过，受控上游、真实 FFmpeg/FFprobe，两集 1920×1080 有效 MP4，含音轨、有效实际时长及真实下载 |
| 恢复及去重 | 使用持久仓库和同一数据目录重新创建 Service，原启动键找回同一运行；每集仅一条合成任务；画布回填重放不新增节点且保留原稿 |
| 费用准入 | 超过剩余授权的下一次报价在事务内拒绝，不留下任务或预扣；成功任务、预留和生产消耗同步提交。该项独立于主链替身测试，后者不证明真实收费供应商准入 |
| 控制与审阅 | 暂停不能被 RunWhilePaused 或旧入口绕过；控制及审阅稳定键重放；旧集版本拒绝、同键改决定拒绝、生产 Token 不能审阅另一委托的运行 |
| 渲染边界 | 来源不可用、音轨缺失、晚到旧版本、失败不自动无限重试、取消作业不留下孤立合成任务 |
| MCP | 最新本地后端真实 SDK Streamable HTTP 握手、tools/list 10 个工具及能力调用；接口专项另覆盖普通用户身份、非法输入和撤销 |
| Skill | 最新本地后端发布包 SHA256 校验、受管目录安装/原子更新、REST status；Python 11 项覆盖越界包、重定向、恢复键、并发、更新中断与用户文件冲突 |
| 页面 | 本人 Token 创建、隐藏、撤销；安装提示词及复制失败保留文本；明暗主题和窄屏；画布文本保存后进入自动成片创建页；无模型配置时不提交生成 |

命令与结果：

- Web `bun run test`：4152 pass，0 fail；`bun run typecheck`、`bun run lint`、`bun run build` 通过；最后组件及选区专项 4 pass、32 次断言。
- Backend `go test -p 2 ./internal/app ./internal/handler ./internal/database ./internal/repository -run 'Production|Drama|Timeline|Migration|Schema|CloudAgent(Runtime|Live)' -count=1`：四包通过。之后生产专项 app/handler 通过；最终审阅隔离及控制专项通过。
- Python `python3 -m unittest discover -s backend/internal/app/production_skill/scripts -p 'test_*.py'`：11 项通过。
- 首次后端全量失败：5 项现有 Agent 用例因本地未安装 undici，1 项新画布夹具漏 revision。补依赖并修正夹具后，失败项和相关专项均通过；后端最终全量未重新执行，不能记为全量通过。
- 测试 Token 已通过本人浏览器撤销，随后认证实测 HTTP 401，本地 Token 文件已移除；没有写入 Git 或产品文档。

## 审计

使用 OpenCodeReview 1.14.6 委托模式，固定比较基线 `70ff3e11`，目标为本次工作区差异。OCR 负责文件选择与规则发现，Codex 逐文件复核，未另行调用付费审计模型。范围同时包含 OCR 排除的测试、文档、环境示例和 Nginx 配置；不把排除视作跳过。

总计 72 个文件：49 个按 OCR 委托规则复核，23 个排除文件人工补审；原生 OCR 模型审计 0，人工复核总数 72，跳过 0，覆盖率 100%。本地实现未解决问题计数：Critical 0、High 0、Medium 0、Low 0；这不包含下列明确未执行的发布与宿主整链验收，也不表示这些验收通过。

复核中修正：审阅缺少原子幂等回执与集版本校验、审阅委托隔离、并发控制重放、旧审阅入口暂停约束、画布版本夹具、前端测试事件类型隔离，以及 API/Skill 字段和文档同步。无未解决的本地实现 Critical/High/Medium 缺陷。最终清单和规则输出保存在本地忽略的验收缓存，原生 OCR 模型审计数为 0。

## 仍未通过的验收边界

本地自动化与分层联调通过，对外发布验收尚未通过：

- 实际 Agent 宿主重启加载 Skill/MCP 后，以单一会话走完整输入、预览、生产、断开恢复与下载。目前是实际安装、Codex 配置解析、真实 SDK 协议及服务主链的分层验证。
- 真实供应商和积分账单、艺术质量、生产 HTTPS 代理、PostgreSQL、多副本租约接管及长任务渲染压力。
- CLI 当前拒绝云存储签名重定向，云存储场景通过页面下载；生产 MCP OAuth、团队生产、Webhook 和 amend 不属于本期已开放能力。

生产开关仍默认关闭。上述结果不授权部署或真实付费生成。用户待确认事项同步保存在待测试文档。
