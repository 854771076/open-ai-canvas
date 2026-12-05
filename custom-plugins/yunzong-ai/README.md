# 云踪AI

通过 `https://api.yunzongai.com` 调用文本、图片、视频和音乐模型。此包不包含凭据。系统渠道的 Key 由后台加密保存，个人自定义渠道使用个人 Key。

| 请求协议 | 用途 | 创建接口 |
| --- | --- | --- |
| yunzong-ai-text | DeepSeek 文本及 Agent 工具调用 | POST /v1/chat/completions |
| yunzong-ai-image | GPT Image 2、2.5、2.6 基础型号 | POST /apimart/v1/images/generations |
| yunzong-ai-seedance | Seedance 2.0、2.5 | POST /apimart/v1/videos/generations |
| yunzong-ai-h3 | RunningHub MiniMax H3 | POST /v1/videos（multipart） |
| yunzong-ai-krea2 | RunningHub Krea2 | POST /v1/images/generations |
| yunzong-ai-suno | Suno 音乐 | POST /apimart/v1/music/generations |

媒体任务通过 GET /v1/tasks/{taskId} 查询，通过 GET /v1/tasks/{taskId}/artifacts 取得网关签名的素材地址，再由画布持久化。参考素材使用公网 URL；上游 Key 不会传给素材 CDN。

GPT Image 默认单张、1K；不支持 quality 的型号省略该字段。Krea2 默认 2K，支持最多三张参考图。Seedance 支持纯图片 URL、视频及音频参考。RunningHub H3 使用文件上传参考素材，总数最多四个，支持 16:9 / 9:16、480p / 720p / 1K / 2K、5–15 秒。Suno 默认 v6，可通过 providerOptions.yunzong-ai-suno 设置 version、title、style、custom、instrumental、auto_lyrics；custom 模式下 prompt 为歌词。

使用 `python custom-plugins/yunzong-ai/build.py` 生成确定性安装包，然后在后台插件管理上传。安装不会创建 API Key、渠道或修改价格；这些设置由管理员显式配置。网关须安装 APIMart 与 RunningHub 任务插件，并开启任务状态轮询。

2026-12-05 能力核对：GPT Image 按具体型号选择 15 种或 10 种比例，支持 1K / 2K / 4K；2.5 / 2.6 的 Flare、Sunburst 支持 xhigh / max，基础版和 2.5 Ext 不发送 quality。后台的单型号能力配置优先于此包通用表单。支持的型号开放每次 1–4 张，按实际图片用量计费；基础版、2 Ext、2.6 Ext 保持单张。暂不开放蒙版、SVG 或 GIF 参数。Krea2 保持自身七种比例和 1K / 2K，不继承 GPT Image 的选项。

Seedance 2.0 标准版、2.5 提供 4K，Fast / Mini / Flash 按各自文档限制分辨率；多模态参考数量和总时长须按型号配置。首尾帧、视频编辑和草稿模式需要专门参数，当前纯 URL 参考协议不将这些模式冒充为已实现。1.0 型号目前仅开放文生视频，避免把首尾帧素材当作普通参考图提交。RunningHub 使用当前安装的 ComfyUI 工作流，不能直接套用名称相近的 RH Enhanced 或 LoRA API 的能力和定价。

能力来源：APIMart 官方文档 `https://docs.apib.ai/llms.txt`、DeepSeek 官方文档 `https://api-docs.deepseek.com/quick_start/pricing/` 和 `https://api-docs.deepseek.com/guides/vision/`、RunningHub 官方文档 `https://www.runninghub.cn/runninghub-api-doc-cn/`。APIMart 的 Ext / Flare / Sunburst 为渠道公布的型号标识；本包不据此断言其与其他供应商同名模型完全一致。价格接口为 `https://api.apib.ai/api/pricing/model?model=模型标识`；成本、售价和估算口径由后台独立维护，不放入分发包。
