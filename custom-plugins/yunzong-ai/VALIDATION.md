# 云踪AI 插件验收

版本：1.1.3。安装包与源码可重复生成，ZIP 时间戳固定；不包含凭据。

## 已验证

- `go test ./internal/protocol -count=1`：协议包全套通过。
- `go test ./internal/app -run TestYunzongAIKrea -count=1 -v`：Linux、CGO、SQLite 隔离环境通过后台测试调用与能力参数专项。
- 创建请求通过实际网关任务插件的 APIMart / RunningHub 解码合同验证。
- 真实后台模型测试通过 DeepSeek v4 Flash、GPT Image 2、Seedance 2.0 Fast、Suno、RunningHub H3、Krea2。
- RunningHub H3 额外通过 multipart 参考图上传、任务完成与媒体下载；测试使用临时网关凭据，结束后撤销。
- Krea2 网关直接生成及画布后台完整调用均通过。旧版本缺少 size 显式映射，在请求发出前被宿主拒绝；新版本显式省略 size，使用 aspect_ratio 和 resolution。
- 模型能力、售价及独立成本已逐档回读核对。GPT Image 的 4K、支持型号的多张输出，以及 Seedance 1.0 的 aspect_ratio 请求通过真实调用验证。
- 增配 GPT-6 Luna 后，用户模型目录返回 26 个可用模型，网关专用 Key 同步放行；Luna 真实调用通过。APIMart 的两款 H3 保持停用。
- 手机端已复现默认进入当前型号、隐藏型号导航造成的单型号假象；改为打开完整目录，并对过期目录刷新、失败保留缓存与账号隔离执行回归。

## 验证边界

代表型号成功不能替代全部型号、参数组合及浏览器交互验收。尚待用户检查登录画布、参考素材、不同分辨率与时长，以及 Agent 工具调用。管理员测试不创建用户计费订单，不能替代用户扣费验收。Token 图片、RunningHub 工作流和音乐成本含估算；Luna 独立成本暂按网关较高上下文档估算，售价按上下文规则分档，不代表上游实时成本或利润保证。

Windows 缺少 CGO/SQLite 时不将服务专项失败计为通过；上述服务专项在独立 Linux 容器验证。发布前按仓库推送检查流程执行完整的相关验证，并保留日志。
