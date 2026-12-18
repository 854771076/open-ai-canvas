# PixelShort V3 导演台

本目录迁入 Shotloom Director Desk 0.5.2 的原生编辑器，保留 MIT 许可。
来源版本与原始源码摘要记录在 `UPSTREAM.json`；后续修改直接在本目录维护。

`director-desk.html` 是产品内同源编辑器入口，与主应用共用 Vite 构建和依赖。
宿主通过现有消息协议提供当前画布工程、主题、资源、Agent 上下文与产物回写。
独立打开可检查基础交互，但不能替代真实画布集成验收。

类型检查：`bun run typecheck:director`。产品构建包含本入口，不另起开发服务器。
