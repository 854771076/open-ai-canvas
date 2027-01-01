---
name: pixelshort-production
description: 使用指定 PixelShort 站点的生产 MCP 或 REST 提交故事、预览有限授权、启动短剧后台生产、恢复运行及下载成片。
---

# PixelShort 生产接入

`canvas_media_preview` 返回 `requiresSourceConfirmation=true` 时尚未报价，更没有提交任务。所有单次操作留在 Agent 对话内，不打开浏览器审批。根据用户已有明确指令选择已有版本或独立创作；有歧义才在对话中列出 `choices` 询问用户，不得虚构用户选择。保持原 `arguments` 不变，追加 `sourceConfirmationId` 和 `sourceDecision: {approve: true, nodeId: "候选节点 ID"}` 再次预检；独立创作的 `nodeId` 为 `""`，拒绝用 `{approve: false}` 并停止。参数或画布变化时重新预检。只有收到 `previewId/digest` 才能进入后续收费启动。安装连接时的 OAuth 账号与额度授权仍通过浏览器完成，无需为单次操作重新授权。

本 Skill 对应安装清单的站点；从安装目录 `.managed.json` 的 `site` 读取真实站点，不猜测地址。需要 Python 3.9 以上，只使用标准库。安装与更新目前支持 POSIX 宿主的原子符号链接切换；其他宿主须安全导入已校验包。

先使用宿主已配置的同站点 MCP：真实握手、tools/list，再调用 `client_capabilities` 与 `client_workspaces`。有 production 权限时再调用 `production_capabilities`。MCP 不可用时，运行 `scripts/pixelshort_production.py --site <站点> status` 验证 REST。不能把写好配置或 HTTP 健康检查报告成 MCP 已连接。

## 平台向导与能力边界

本包随附与{{siteName}}内置小影同源的四份平台向导，安装后可直接读取：

- [短剧标准制作流程](guides/yingce-drama-production-guide/SKILL.md)：选择后台自动成片、互动画布制作或已有作品精修，按阶段门槛和交付口径执行。
- [TikHub 短视频搜索与导入](guides/yingce-tikhub-guide/SKILL.md)：站内个人会话的查询、授权导入和计费规则。
- [平台创作向导](guides/yingce-platform-guide/SKILL.md)：核对画布、短剧制作台、导演台与外部 MCP 的适用场景。
- [导演台使用指南](guides/yingce-director-guide/SKILL.md)：仅供理解导演台工作流和能力边界。当前生产 MCP 不开放导演台或画布编辑工具；外部 Agent 不得声称能通过本 MCP 调用 `previs_*` 或 `canvas_*`，需要导演台操作时请引导用户使用{{siteName}}导演台或内置小影。

同站点生产 MCP 的 `prompts/list` 提供 `pixelshort-short-drama-production`、`pixelshort-platform-guide`、`pixelshort-director-desk`，`resources/list` 提供 `pixelshort://guides/short-drama-production`、`pixelshort://guides/platform`、`pixelshort://guides/director-desk`。宿主未展示这些入口时，以安装包内的 `guides/` 文件为准；它们与本包一样只是说明，不授予额外工具或权限。

当前认证仅支持有限生产 Bearer Token，生产 MCP OAuth 尚未提供。用户通过隐藏输入 `token` 子命令、宿主秘密管理或 `PIXELSHORT_PRODUCTION_TOKEN` 配置。不得要求用户把 Token 发到聊天；不得将其写到命令参数、URL、Skill、Git 或输出中。安装只授权接入及只读验证，不能启动收费生成或自动批准审阅。

个人和团队画布工具共用 `{workspaceId,canvasId,arguments,idempotencyKey?}` 信封。workspaceId 必须为 `personal` 或已授权且仍有成员资格的团队 ID，不猜用户／成员身份。先发现模型、节点能力并读取最新快照，再通过专用画布工具修改；写入保留原幂等键，冲突先重读。`canvas_media_preview` 支持图片／视频／音频，`canvas_text_preview` 支持有输出上限的文本，两者只报价；`canvas_media_start` 只接收已冻结 previewId 与 digest，创建持久任务。通过 `canvas_task_get/events/cancel` 跟进，结果回写原空间。恢复原任务不等于再次生成；要新增收费请求必须重新预检并确认剩余额度。导演预演、绘图渲染等依赖浏览器的功能按能力返回交接，不伪造执行结果。

配套脚本可用 `call <真实工具名> --json <文件或->` 调用画布工具，参数文件使用相同信封；由客户端持久化稳定请求键与任务／空间身份。素材先按 `canvas_assets_list` 查找有权资源，使用 `canvas_resource_get` 查询受权文件和 `canvas_resource_attach` 绑定新节点，不能将个人私有资源硬塞到团队空间。画布授权与短剧生产权限分开，旧生产 Token 不自动获得画布权限。

优先通过生产 MCP 的浏览器 OAuth + PKCE 登录，由用户本人在本站确认累计积分、任务数、视频秒数和有效期，凭据自动回传宿主。浏览器打开由宿主登录操作触发，不是仅添加地址就保证自动弹窗。短期访问凭据可在原授权有效期内刷新，刷新不重置累计额度；刷新凭据重放会撤销授权。授权到期后重新登录。不要复用后台管理 MCP 的凭据。

配套 REST 客户端使用 `python3 scripts/pixelshort_production.py --site <站点> login` 单独浏览器授权，凭据安全保存在 Skill 目录外；MCP 的宿主登录不会自动同步给此脚本。仅当宿主不支持 OAuth 或用户选择手动方式时，引导打开 `<站点>/settings?section=production`，在「有限生产授权」点击「创建生产 Token」。随后通过隐藏输入 `token` 子命令、宿主秘密管理或 `PIXELSHORT_PRODUCTION_TOKEN` 配置。不得要求用户把 Token 发到聊天；不得将其写到命令参数、URL、Skill、Git 或输出中。安装只授权接入及只读验证，不能启动收费生成或自动批准审阅。
执行生产任务前先读短剧标准制作流程向导，再读取 [生产合同](references/production.md)。标准流程是能力发现 → 输入创建 → 预览 → 站点同源页面建立有限授权 → 带 previewId、原摘要和稳定幂等键启动 → 增量事件轮询 → 必要审阅或阻塞处理 → 产物查询及下载。模型 ID 和限制必须来自实际能力，不能照示例虚构。当前能力 `amend=false`，尚未提供修订工具；不能声称可直接修改运行。

当前 REST 客户端只支持同源直接返回的媒体，拒绝所有重定向。使用云存储签名跳转的部署须通过站点页面下载；不能将此限制误报为成片生成失败或已完成 CLI 下载。

`waiting_review` 和 `blocked` 都不是完成。按服务端允许动作处理，不扩大预算、模型、选章、权限或次数。超时与结果未知时先查询原运行和调用记录，保留原幂等键，禁止换键重新开工。运行在服务端持久化，MCP 或 Agent 会话结束不会取消生产。

客户端将恢复记录保存在 Skill 外按站点、主体 profile 及授权身份隔离的目录：手动凭据使用 Token 指纹，OAuth 使用稳定授权 ID，正常刷新保留原运行记录。用 `recovery` 查看原请求键、运行 ID 和游标；更换手动凭据或新建 OAuth 授权后不会自动混用旧主体记录，需要由用户确认所属账号再迁移。更新保留此目录。卸载或本地 `logout` 不等于服务端撤销 Token，须到站点生产接入页撤销。

用 `version` 查询版本，`update --target <原安装路径>` 更新。不要手改受管文件；安装器会拒绝覆盖本地修改并保留原版本。更新只清理旧受管文件，用户新增文件保留，冲突时拒绝。客户端不会自动更改宿主 MCP 配置，宿主不支持自动注册时报告准确的手工步骤。
