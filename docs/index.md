# 影策 · 文档权威层级与 AI 索引

本索引用于**防止不同 AI 模型与协作者在接手时因文档杂乱而失真**。查阅时严格按 **Tier 0 → Tier 1 → Tier 2 → Tier 3** 优先级采信，低层级文档绝不能覆盖高层级事实。

---

## Tier 0：终极真相（代码与自动化守卫）

- 实际代码与配置（`backend/`、`web/`、`yingce-agent/`、`docker-compose*.yml`）
- 后端分层静态守卫：`backend/internal/architecture_test.go`（`TestArchitectureLayering`）
- 推送前统一验证脚本：`scripts/verify-before-push.mjs`

---

## Tier 1：唯一权威规范（SSOT，接手必读）

| 文档 | 职责 |
| --- | --- |
| [AGENTS.md](../AGENTS.md) | AI 协作总纲、红线、部署边界与工作流入口 |
| [系统架构与分层规范](content/docs/backend/architecture.mdx) | 全栈拓扑、前后端分层铁律、核心横切契约与演进边界 |
| [工程与代码规范](content/docs/backend/coding-standards.mdx) | Go / TypeScript / SQL / 安全 / 测试规范、术语表与 AI 反模式清单 |
| [UI 设计系统规范](ui-design-system.md) | 视觉原则、三层 Token、动效与空态交互合同 |

---

## Tier 2：现行专题与事实文档（按需查阅）

### 后端与基础设施
- [本地开发](content/docs/backend/local-development.mdx)：宿主机启动、Compose 公网地址、SMTP 日志与本地转写
- [Agent 本地开发](AGENT_LOCAL_DEVELOPMENT.md)：Pi Agent 嵌入模式与独立 `yingce-agent` 联调
- [HTTP API 合同](content/docs/backend/http-api.mdx)：接口清单、信封格式、错误码与 SSE 约定
- [后端数据库](content/docs/backend/backend-database.mdx)：数据表结构、字段约束与迁移链
- [代码功能地图](content/docs/backend/code-map.mdx)：按业务模块快速定位前后端入口
- [短剧自动生产与外部 Agent 接入](content/docs/backend/production-automation.mdx) · [相对深度视频](content/docs/backend/video-depth.mdx)
- [协议插件与声明式适配](content/docs/backend/protocol-plugins.mdx) · [请求协议](content/docs/backend/request-protocols.mdx) · [官方视频协议](content/docs/backend/official-video-protocols.mdx)
- [渠道、模板与批量配置](content/docs/backend/channel-configuration.mdx) · [视频 Token 计费](content/docs/backend/video-token-billing.mdx) · [图片用量计费](content/docs/backend/image-usage-billing.mdx)
- [画布数据结构](content/docs/backend/canvas-data-structure.mdx) · [画布操作同步](content/docs/backend/canvas-operations-sync.mdx) · [任务稳定性](content/docs/backend/task-runtime-stability.mdx)
- [Agent MCP](content/docs/backend/agent-mcp.mdx) · [Agent Prompt 策略](content/docs/backend/agent-prompt-policy.mdx) · [画布 Agent 外观](content/docs/backend/canvas-agent-appearance.mdx)
- [电商 Agent 与知识库](content/docs/backend/ecommerce-agent.mdx) · [微信登录](content/docs/backend/wechat-login.mdx) · [技能策展](content/docs/backend/skill-curation.mdx)
- [AI 审美批改画布插件](content/docs/plugins/ai-art-critique.mdx) · [插件系统](content/docs/plugins/plugin-system.mdx) · [支付插件运行时](content/docs/plugins/payment-plugin-runtime.mdx)

### 部署、总览与进度
- [Docker 部署](content/docs/overview/docker.mdx)：默认服务器官方 Release + `docker-compose.deploy.yml` + Host Updater 方案
- [仅浏览器 Agent 部署](content/docs/overview/browser-agent-deployment.mdx)：停用 Node Agent 容器、受管安装与更新、浏览器运行边界。
- [在线更新与安全回退](content/docs/backend/system-update.mdx)：受管部署条件、备份、迁移与回退
- [平台引导 Skill 与外部 MCP 向导](content/docs/backend/agent-guide-skills.mdx)：内置小影默认可读的平台向导、短剧标准流程、导演台入口及外部生产 MCP prompts/resources。
- [功能清单](content/docs/overview/features.mdx) · [工作台](content/docs/overview/workbench.mdx) · [快速开始](content/docs/overview/quick-start.mdx) · [本地连接与 CLI / Agent 接入](content/docs/overview/bridge-cli.mdx)
- [待办](content/docs/progress/todo.mdx) · [待测试](content/docs/progress/pending-test.mdx)（长日志按需检索，不整篇载入上下文）

---

## Tier 3：专项设计沉淀与架构决策（`docs/design/`、`docs/adr/`、`docs/plans/`）

> 以下文档记录特定子系统的设计合同或演进计划；引用前须核对当前代码实现，不得覆盖 Tier 0/1/2。

### 专项设计合同（`docs/design/`）
- [管理后台 UI 与布局规范](design/admin-ui-design-standard.md) · [管理后台 PC 视觉回归基线](design/admin-ui-visual-regression-baseline.md)
- [团队空间、积分划拨与素材共享](design/team-workspace-design.md)
- [资源访问与 OSS/CDN 分发架构重构](design/resource-delivery-architecture.md)
- [画布批量生成一致性治理](design/canvas-consistency-repair.mdx) · [画布节点可读性](design/canvas-node-visual-contrast.mdx) · [画布浮动控件](design/canvas-floating-controls.mdx)
- [站点及外观与皮肤主题设计合同](design/site-appearance-and-skins.mdx) · [UI 皮肤库架构设计](design/ui-skin-library.mdx) · [工作区外壳设计沉淀](design/workspace-shell-design.mdx)
- [用户诊断包设计](design/user-diagnostic-bundle.mdx) · [yingce-bridge 多设备本地执行架构](design/yingce-bridge-architecture.md)
- [客户端 MCP 个人／团队画布与测试环境联调规格](design/client-mcp-canvas-and-staging-spec.md)
- [手机端自适应审计与修复安排](design/mobile-responsive-audit.md)：页面与公共组件的现状、问题确认、分批修复与验收范围；附逐文件核查清单。
- [短剧自动化生产与外部 MCP 规格](design/drama-automation-mcp-spec.md)：有限生产授权、后台合成、外部 Agent 接入及后端托管 Skill。
- [Agent 视频观察与图片读取回归规格](design/agent-video-observation-spec.md)：服务端带时间戳抽帧、局部精读、现有视觉链路复用、权限与预算、图片回归及真实视频验收（首期已实现，待真实画布与供应商验收）。
- [画布与 Agent 共用业务工具规格](design/shared-canvas-agent-tools-spec.md)：一次注册投影画布入口与 Agent 合同，统一视频处理的准入、参数、审批、计费及重试（首批视频处理已本地实现，待真实验收）。
- [Agent 浏览器 Worker 与服务端共存](design/browser-agent-worker.md)：默认关闭的环境变量与后台开关、单步授权、断线续跑和失败日志自动上报；已实现并进行本地联调。
- [角色卡梳妆台功能规格](design/character-dressing-table-spec.md)：六类参考资产、个人分类入口、官方配置与姿势库复用、统一图片任务、命名保存角色形象及验收边界（核心已实现并完成本地主链路验收）。
- [短剧拆镜与段间连续性调研](design/short-drama-shot-continuity-research.md)：对照制作台、同类产品和公开 Skill，区分同镜续拍、同场换镜与换场，附真实样片回查方法（调研建议，未实施）。
- [短信渠道插件与登录注册策略](design/sms-channels-and-auth-policy.md)：阿里云/腾讯云官方 SDK 候选基线、多渠道与模板路由、发送记录、验证码安全、短信和邮箱登录注册组合及分阶段验收（核心代码已实施，待真实 OSS/CDN 链路验收）。
- [云端 Agent 架构优化方案](design/cloud-agent-architecture-optimization.md)：跨端生成合同、引用绑定、审批依赖、报价预算、运行存储与工作上下文的现状审查、分阶段方案和验收门槛（提案，未实施）。
- [yingce-bridge 断连、恢复与分布式执行可靠性](design/yingce-bridge-reliability.md)：Chubby/RIFL/Sagas/Ray/Beldi 论文与 Temporal/Kubernetes/KubeEdge 对照；启动授权、有限离线执行、账本核对、取消语义、结果交付与故障注入矩阵（研究与协议提案，未实施）。
- [影策品牌首页](design/story-creation-homepage.md)：六幕电影卷轴、公开入口、故事素材、工作台预览与响应式降级。
- [插件平台与市场演进调研](design/plugin-platform-and-marketplace-research.md)：插件机制代码审计、对外回应、外部 SDK 与隔离运行时、独立插件验收、受控目录到公开市场的分阶段方案（调研建议，未实施）。
- [多平台账号池最终指导方案](design/account-pool-design.mdx)：影策后端通用账号池框架、平台适配标准 `yingce.accountpool/v1`、独立适配服务、LibTV（官方 MCP）与即梦（官方 dreamina CLI）接入、页面内扫码添加账号、多档位调度、价格沿用渠道模型、部署约束、分期与 P0 验证清单（最终指导方案，未实施）。
- [管理后台信息架构与报表重设计](design/admin-console-redesign.md)：32 个入口的重复与分散、浮层承载主流程、报表口径缺陷的代码证据；5 组 19 入口、浮层规范、用户详情页、价格与倍率、积分账本、运营报表口径、后端缺口和分阶段计划（提案，未实施）。
- [AI 审美批改画布插件方案](design/ai-art-critique-solution.md)：云端视觉分析、并行 Reviewer、问题定位、AI 修改提示词与前端 SVG 标注的职责边界和交互设计。
- [LLM、Image、Video 主流请求协议全景与影策兼容性调查](design/model-request-protocol-landscape.md)：主流原生协议、聚合网关、图片/视频异步任务、参考素材 role、当前插件映射缺口与 MiniMax H3 专项审计。
- [世界引擎导演流程与人工工具改进规格](design/world-engine-director-ux-spec.md)：对照 Shotloom v3，收敛导航与输出、支持连续搭景、数字快捷键、时间导航、漫游、动态运镜示意与同屏监看，并分阶段改善表演和建模精修（首阶段已实施，本地导演流程通过，真实账号远端写回待验收）。
- [V3 导演台替换与世界能力迁移规格](design/director-desk-v3-world-integration-spec.md)：采用 V3 原生编辑器，迁入天气、光影、布景、建筑、花木、组件、模型及精修，并统一 Agent 与 skill 合同（迁移开发中，原生入口部分能力已验收，真实画布默认入口尚未切换）。

### 现行架构决策（`docs/adr/`）与自研组件计划（`docs/plans/`）
- [ADR-0008：自研 UI 组件层与 AntD 替换](adr/0008-ui-component-layer-antd-replacement.md)（实施计划见 [ui-kit-rollout-plan.mdx](plans/ui-kit-rollout-plan.mdx)，组件规范见 [ui-design-system.mdx](plans/ui-design-system.mdx)）
- [ADR-0009：媒体产出模型与选用模型分开记录](adr/0009-produced-model-separate-from-selection.md)
- [ADR-0055：图片参数合同](adr/0055-image-parameter-contract.md)
- **历史归档，停止实施**：[编辑器预设插件化实施规格](plans/editor-preset-plugin-implementation.md)：参考 open-vetta 万物皆可插件，把编辑器做成预设插件的分阶段实施计划（SDK v2、命令状态机、8 个 editor 预设插件（含 AI 助手）、后端转写/导出任务、权限执行校验、AI 对话式剪辑），含产品视图、接口草案与文件规划。
- **历史归档，停止实施**：[编辑器实施 Runbook](plans/editor-implementation-runbook.md)：分步执行计划——M0~M6 里程碑 + 原子步明细（每步改动文件/验证/完成标准）、依赖关系、验证命令速查、高风险步与回退。解决「一次性实施效果差」：每步可验证、可回退、看得见进度。

### 历史决策记录（`docs/adr/`）

ADR-0001～0007 的站内手工剪辑方案已随产品减负退场，保留为历史决策；不再据此新增剪辑能力。短剧自动合成和外部交付仍由当前业务实现负责。

- [ADR-0001：编辑器整合边界](adr/0001-editor-integration-boundary.md)：借鉴 Concat 架构形态但以 TS 时间线状态机为真相源，不移植 Rust 引擎；媒体重活放 Go 后端。
- [ADR-0002：编辑命令协议](adr/0002-edit-command-protocol.md)：时间线唯一修改入口为可序列化编辑命令，手势 echo、有界快照撤销、防抖保存。
- [ADR-0003：预览与导出分层](adr/0003-preview-export-layering.md)：交互近似预览 + 单一滤镜图计划驱动导出，禁止手写第二套滤镜串。
- [ADR-0004：自动字幕转写服务化](adr/0004-autocaption-transcription-service.md)：转写为 Go 后端异步任务，结果写回字幕轨道。
- [ADR-0005：编辑器预设插件架构](adr/0005-editor-preset-plugin-architecture.md)：参考 open-vetta「万物皆可插件」，编辑器全部 UI 与能力为预设插件贡献，插件 SDK 演进为 v2（UI 插槽 + 预设分发 + 权限执行校验）。
- [ADR-0006：语音滤镜与项目模板](adr/0006-voice-filters-and-templates.md)：补充评估 Concat 剩余两个缺口——语音滤镜走 Web Audio 预览近似 + ffmpeg 音频滤镜图导出，模板走项目快照服务化；均为预设插件且服从单一滤镜图计划。
- [ADR-0007：AI 编辑交互](adr/0007-ai-editing-interaction.md)：对话式剪辑作为预设插件——AI 输出受约束命令 JSON（schema 校验 fail-closed），与手势命令同队列同撤销栈；≤3 条直接执行、批量改动 diff 预览待确认。

### 本地协作文档（不随仓库分发）

- [beautifului 创作设计](beautifului-creation-design.md)：本地设计参考，未纳入版本控制。
