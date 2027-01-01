package builtin

import "embed"

// FS contains the built-in skill packages shipped with the backend.
//
// The Markdown packages live outside internal Go packages so they are easy to
// review and maintain as product content while remaining embedded in binaries.
//
//go:embed all:yingce-live-comic-director
//go:embed all:yingce-live-video-prompts all:yingce-video-remix all:yingce-ugc-director
//go:embed all:yingce-tikhub-guide
//go:embed all:影策短剧制作工作流 all:yingce-platform-guide all:yingce-drama-production-guide all:yingce-director-guide all:yingce-canvas-cut-guide all:yingce-mcp-usage-guide all:curated
var FS embed.FS
