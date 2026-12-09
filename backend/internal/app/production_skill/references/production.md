# 生产 API、示例与恢复

所有业务调用使用 `POST /api/production/call`，请求为 `{ "tool": "production_<名称>", "arguments": {} }`，响应必须是标准 `{ "code": 0, "data": ..., "msg": ... }` 信封。HTTP 200 不代表业务成功。媒体不内嵌，不能传远程输入 URL、本机路径或自报 userId 改变主体。REST 和 MCP 共用权限及有限授权。

工具及关键参数：

| 名称 | arguments |
| --- | --- |
| capabilities | `{}` |
| input_create | `{text,name?}`，UTF-8 TXT/Markdown |
| preview | `{request,inputId?,limits,destinationCanvasId?,draftProjectId?}`，草稿在原项目启动，预检后变更则需重新授权 |
| start | `{previewId,digest,idempotencyKey}`，引用已冻结预览，不重复提交 request/limits |
| get | `{runId}` |
| list | `{}`，当前无分页或筛选参数 |
| events | `{runId,after?}`，每次最多 100 条，不接受自定义 limit |
| control | `{runId,action,expectedRevision,idempotencyKey}` |
| review | `{runId,episodeId,revision,approved,idempotencyKey}`，approved 为显式布尔值 |
| artifacts | `{runId}`，当前无分页参数 |

当前能力返回 `amend=false`，工具目录没有 `production_amend`；客户端也不提供 amend 命令。运行需要调整时先检查允许动作并由用户选择当前站点支持的流程，不能假定已支持修订。

`request` 使用部署当前的 CreateDramaRequest：先读取真实 MCP schema 和 capabilities 再构造，不能猜测必填字段。`limits` 至少约束 `budgetMicrocredits`、`maxTasks`、`maxVideoSeconds`。服务端有效有限委托是收费准入依据，请求中的限制不构成授权。预览尚未 ready、授权不足或配置改变时先解决条件并重新预览；不能自行增加限额。

客户端命令（示例中的域名仅占位；实际使用安装清单站点）：

```sh
python3 scripts/pixelshort_production.py --site https://your-site.example status
python3 scripts/pixelshort_production.py --site https://your-site.example input --file story.md
python3 scripts/pixelshort_production.py --site https://your-site.example preview --json preview.json
python3 scripts/pixelshort_production.py --site https://your-site.example start --json start.json
python3 scripts/pixelshort_production.py --site https://your-site.example get --json run.json
python3 scripts/pixelshort_production.py --site https://your-site.example events --json run.json
python3 scripts/pixelshort_production.py --site https://your-site.example artifacts --json run.json
python3 scripts/pixelshort_production.py --site https://your-site.example recovery
```

`run.json` 示例：`{"runId":"服务端返回的运行ID"}`；`start.json` 示例：`{"previewId":"预览响应的previewId","digest":"同一预览响应的digest"}`，客户端会补上并持久化稳定幂等键。上传正文取得 inputId 后，将该 ID 放在预览的 inputId 字段；制作设置仍通过 request 提交。参数也可通过 `--json -` 从标准输入读取；不在参数文件保存 Token。通用 `call` 仅允许上表已开放的生产工具，拒绝任意管理 API 或目录外工具。

start、control、review 在网络发送前生成并持久化请求摘要与键；同参数重试复用键，显式换键被拒绝。服务端将控制或审阅变更与幂等回执同事务提交；review 必须提供当前集 revision、显式 approved 及稳定幂等键。未知结果时先查询状态，再重放原请求，不得换键。同意图重开一条新运行需要用户明确新意图，不能通过清空恢复目录制造新执行。超时保留 unknown 状态，先 get/list 核对，不无限重试。服务器明确拒绝后按 reason 处理，暂停、取消和重试均依赖当前允许动作及修订。

事件按 after 游标有界轮询，每次最多返回 100 条，返回 nextCursor 后客户端保存；恢复时从 recovery 读取游标构造下一次请求。当前 list 和 artifacts 不支持自定义分页。游标过期或状态有疑问时先重取 get 快照，不能宣称存在当前部署尚未实现的自动补偿机制。`completed` 仍需 artifacts 中存在当前修订成片；部分成功不能当作全部交付。

`download --url <同源受权地址> --output <新文件>` 仅接受同站点 URL，所有重定向被拒绝，Bearer 不会发往其他域名。当前 CLI 仅能下载同源接口直接返回的媒体；现有云存储分发可能返回外域 HTTPS 签名重定向，这种部署的 CLI 下载尚不可用，应通过站点页面下载。不要改写资源存储或代理合同来迁就客户端，也不要把签名链接带到聊天或日志。默认单文件上限 512 MiB，可通过 `--max-bytes` 显式指定最高 2 GiB；客户端当前有界读取内存后再写出。下载不会覆盖已有文件。

`login` 优先发起浏览器 OAuth + PKCE，本机回环回调校验随机 state，凭据在独立目录以 0600 权限保存；临时访问凭据到期前自动刷新，不会扩大原有限授权或重置累计用量。`token` 供不支持 OAuth 的宿主隐藏输入手动凭据，创建入口是本站 `/settings?section=production` 的「有限生产授权 → 创建生产 Token」。`logout` 删除本地配置，环境变量由宿主清除，服务端授权须另行撤销。手动凭据的状态文件按 Token 指纹隔离，轮换后旧记录保留但不自动加载；OAuth 状态按稳定授权 ID 隔离，正常刷新不会丢失原运行记录，新授权不会自动读取旧授权记录。不同账号使用不同 `--profile`，不得将一方的输入、请求键或运行交给另一方。

安装先从已信任 HTTPS 站点读取 latest，再核对安装器、包大小与 SHA256、API 兼容范围、包根、条目数及解压体积。SHA256 只证明下载与同源清单一致，不提供独立签名信任。安装器在旁路目录验证后原子切换目标指针；原版本保持可恢复。安装结果明确 `connectionVerified=false`，随后须分别验证宿主 MCP 加载、Bearer 权限和 production_capabilities；安装不执行收费动作。
