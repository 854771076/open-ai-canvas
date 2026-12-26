---
name: pixelshort-production
description: 使用指定 PixelShort 站点的生产 MCP 或 REST 提交故事、预览有限授权、启动短剧后台生产、恢复运行及下载成片。
---

# PixelShort 生产接入

本 Skill 对应安装清单的站点；从安装目录 `.managed.json` 的 `site` 读取真实站点，不猜测地址。需要 Python 3.9 以上，只使用标准库。安装与更新目前支持 POSIX 宿主的原子符号链接切换；其他宿主须安全导入已校验包。

先使用宿主已配置的同站点生产 MCP：真实握手、tools/list，然后调用 `production_capabilities`。MCP 不可用时，运行 `scripts/pixelshort_production.py --site <站点> status` 验证 REST。不能把写好配置或 HTTP 健康检查报告成 MCP 已连接。

## 平台向导与能力边界

本包随附与影策内置小影同源的三份平台向导，安装后可直接读取：

- [短剧标准制作流程](guides/yingce-drama-production-guide/SKILL.md)：选择后台自动成片、互动画布制作或已有作品精修，按阶段门槛和交付口径执行。
- [平台创作向导](guides/yingce-platform-guide/SKILL.md)：核对画布、短剧制作台、导演台与外部 MCP 的适用场景。
- [导演台使用指南](guides/yingce-director-guide/SKILL.md)：仅供理解导演台工作流和能力边界。当前生产 MCP 不开放导演台或画布编辑工具；外部 Agent 不得声称能通过本 MCP 调用 `previs_*` 或 `canvas_*`，需要导演台操作时请引导用户使用影策导演台或内置小影。

同站点生产 MCP 的 `prompts/list` 提供 `pixelshort-short-drama-production`、`pixelshort-platform-guide`、`pixelshort-director-desk`，`resources/list` 提供 `pixelshort://guides/short-drama-production`、`pixelshort://guides/platform`、`pixelshort://guides/director-desk`。宿主未展示这些入口时，以安装包内的 `guides/` 文件为准；它们与本包一样只是说明，不授予额外工具或权限。

当前认证仅支持有限生产 Bearer Token，生产 MCP OAuth 尚未提供。用户通过隐藏输入 `token` 子命令、宿主秘密管理或 `PIXELSHORT_PRODUCTION_TOKEN` 配置。不得要求用户把 Token 发到聊天；不得将其写到命令参数、URL、Skill、Git 或输出中。安装只授权接入及只读验证，不能启动收费生成或自动批准审阅。

执行生产任务前先读短剧标准制作流程向导，再读取 [生产合同](references/production.md)。标准流程是能力发现 → 输入创建 → 预览 → 站点同源页面建立有限授权 → 带 previewId、原摘要和稳定幂等键启动 → 增量事件轮询 → 必要审阅或阻塞处理 → 产物查询及下载。模型 ID 和限制必须来自实际能力，不能照示例虚构。当前能力 `amend=false`，尚未提供修订工具；不能声称可直接修改运行。

当前 REST 客户端只支持同源直接返回的媒体，拒绝所有重定向。使用云存储签名跳转的部署须通过站点页面下载；不能将此限制误报为成片生成失败或已完成 CLI 下载。

`waiting_review` 和 `blocked` 都不是完成。按服务端允许动作处理，不扩大预算、模型、选章、权限或次数。超时与结果未知时先查询原运行和调用记录，保留原幂等键，禁止换键重新开工。运行在服务端持久化，MCP 或 Agent 会话结束不会取消生产。

客户端将恢复记录保存在 Skill 外按站点、主体 profile 和 Token 指纹隔离的目录。用 `recovery` 查看原请求键、运行 ID 和游标；凭据轮换后不会自动混用旧主体记录，需要由用户确认所属账号再迁移。更新保留此目录。卸载或本地 `logout` 不等于服务端撤销 Token，须到站点生产接入页撤销。

用 `version` 查询版本，`update --target <原安装路径>` 更新。不要手改受管文件；安装器会拒绝覆盖本地修改并保留原版本。更新只清理旧受管文件，用户新增文件保留，冲突时拒绝。客户端不会自动更改宿主 MCP 配置，宿主不支持自动注册时报告准确的手工步骤。
