---
name: canvas-upstream-sync
description: 将 Canvas fork rebase 到上游并保留独有功能，核对数据库迁移和发布历史；用于同步上游、处理重叠功能及同步后的验证与发布。
---

# Canvas 上游同步

先读取仓库根目录 `AGENTS.md`。仅在用户要求时推送、合入或部署；当前授权已包含的步骤继续执行。

## 确认基线

读取工作区状态、worktree、远端和线上构建 SHA，fetch origin/upstream。以实际包含全部自有功能的发布提交为基线，不能默认本地 main 最新；有未合入修复时先核对其内容。保留原工作区，在独立 worktree 建同步分支，并为原发布提交建立备份 ref。记录 origin/main 和 upstream/main 的准确 SHA。

以备份基线与 upstream/main 的 `git merge-base` 为边界，在同步分支运行：

```bash
git rebase --rebase-merges --onto upstream/main <merge-base>
```

## 处理重叠与冲突

- 上游可能 squash 或重写了本地功能。比较真实代码、调用方和测试，保留上游后续修复及 fork 扩展；不能按提交标题判断重复。rebase 中 ours 是新基底，不能整批选 ours/theirs。
- 只有内容已被覆盖的提交才可跳过。历史连接 merge 必须确认相对第一父提交的 tree diff 为空，才能按纯历史处理。
- 对照备份提交和生产配置逐项检查自有能力：后台 MCP/Skill 与 OAuth、梳妆台、浏览器 Agent 与客户端失败上报、插件和模型协议、移动端模型选择、视频任务观察与共享媒体、导演及生产自动化。按当前仓库补充清单，不以这份清单代替 diff。
- 保留上游异步回调的失效检查，检查媒体类型扩展和原有防护是否同时存在；去除重复文档和已被上游实现替代的重复代码。

## 数据与后台接口

核对代码迁移表与生产两个迁移账本的版本、名称、校验和。已发布版本不可改号或改内容；上游撞号的新增迁移追加到空闲版本，同步版本常量、顺序、文档及升级回归测试。

历史案例：fork 主账本 121–125 已发布，上游 discover 121 改追加为 126；自有账本 5 已用于浏览器失败日志，上游 membership 改追加为 6。这只是撞号案例，后续同步必须重新查账本。历史版本可能有缺口，不能用记录条数或 LIMIT 推断最高版本。

后台路由变化时重新生成操作目录，并人工审核新增操作的权限、风险与适配器，禁止为通过测试而降低危险操作等级：

```bash
cd backend
go run ./cmd/admin-assistant-catalog > internal/app/admin_assistant_catalog.json
```

在生产备份的隔离恢复库演练迁移，核对历史账本未变及新表/索引可用。不得将演练指向生产数据库。

## 验证和接续 main

审阅 `git diff <backup>..HEAD` 与 `git range-diff`，确认每项独有能力仍可达。提交后按 AGENTS.md 在隔离工作区运行默认范围 `bun scripts/verify-before-push.mjs`，记录总结及未覆盖项；最终验证必须针对将推送的干净提交。

已发布 main 不强推。若 rebase 改写了其祖先，只在确认同步分支的完整 tree 已包含应保留内容后，用历史连接 merge 接续最新 origin/main：

```bash
git merge -s ours --no-ff origin/main -m "chore(sync): 上游同步 - 接续已发布主线历史"
```

该命令不会合入 main 的文件；若 origin/main 在同步期间新增业务内容，必须先集成并验证这些内容。确认 origin/main 是最终提交的祖先后再快进合入、推送。观察真实远端 CI，不把本地检查通过当作发布成功。

部署或配置镜像 CI 时读取 [references/release.md](references/release.md)。交付记录基线、上游和最终 SHA、保留功能、迁移处理、验证缺口、CI 与部署结果；不记录凭据。
