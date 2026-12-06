# 手机端逐文件核查清单

> 本清单是源码信号索引，不是浏览器验收记录。每行对应一个 TSX 文件，不等于一个独立组件；一个文件可能含多个组件。纯 TS hook、CSS 和全局样式的重点结论见 [审计报告](mobile-responsive-audit.md)。

本清单不逐行标记运行通过状态；两批真实路由布局检查、修复及未覆盖项见 [审计报告](mobile-responsive-audit.md)。其余条目继续待真实页面验收。信号只用来定位核查入口：媒体本身的宽高、画布世界坐标、已有横向滚动的表格、具备断点覆盖的桌面宽度都可能合理；“未命中”也不代表没有问题。断点列只检查本文件，不能推断外部 CSS 是否适配。

覆盖：672 个 TSX 文件。


## web/src/components/ai

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [ai-message-code-block.tsx](../../web/src/components/ai/ai-message-code-block.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [ai-message-markdown.tsx](../../web/src/components/ai/ai-message-markdown.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [generation-phase-steps.tsx](../../web/src/components/ai/generation-phase-steps.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [generation-tool-card.tsx](../../web/src/components/ai/generation-tool-card.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [message-reasoning.tsx](../../web/src/components/ai/message-reasoning.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [working-indicator.tsx](../../web/src/components/ai/working-indicator.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [asset-media-preview.tsx](../../web/src/components/asset-media-preview.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components/assets

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [asset-library-card.tsx](../../web/src/components/assets/asset-library-card.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [asset-library-picker-modal.tsx](../../web/src/components/assets/asset-library-picker-modal.tsx#L662) | 浮层 L662/710 | 未命中 |
| [asset-rich-cover.tsx](../../web/src/components/assets/asset-rich-cover.tsx#L59) | 尺寸 L59/80；裁剪/定位 L44 | 未命中 |
| [team-asset-share-modal.tsx](../../web/src/components/assets/team-asset-share-modal.tsx#L41) | 尺寸 L41；浮层 L34 | 未命中 |

## web/src/components

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [audio-settings-panel.tsx](../../web/src/components/audio-settings-panel.tsx#L34) | 尺寸 L34；手势 L52 | 未命中 |

## web/src/components/auth

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [auth-dialog-host.tsx](../../web/src/components/auth/auth-dialog-host.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [auth-dialog.tsx](../../web/src/components/auth/auth-dialog.tsx#L43) | 浮层 L43 | 未命中 |
| [auth-form-parts.tsx](../../web/src/components/auth/auth-form-parts.tsx#L106) | 浮层 L106 | 未命中 |
| [auth-login-form.tsx](../../web/src/components/auth/auth-login-form.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [auth-login-link.tsx](../../web/src/components/auth/auth-login-link.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [auth-panel.tsx](../../web/src/components/auth/auth-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [auth-recovery-form.tsx](../../web/src/components/auth/auth-recovery-form.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [auth-session-hydrator.tsx](../../web/src/components/auth/auth-session-hydrator.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [require-auth.tsx](../../web/src/components/auth/require-auth.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [require-feature.tsx](../../web/src/components/auth/require-feature.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [require-skill-admin.tsx](../../web/src/components/auth/require-skill-admin.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [turnstile-widget.tsx](../../web/src/components/auth/turnstile-widget.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [verification-fields.tsx](../../web/src/components/auth/verification-fields.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [wechat-registration-form.tsx](../../web/src/components/auth/wechat-registration-form.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components/brand

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [brand-logo.tsx](../../web/src/components/brand/brand-logo.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [cached-resource-image.tsx](../../web/src/components/cached-resource-image.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components/canvas

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [agent-activity-icons.tsx](../../web/src/components/canvas/agent-activity-icons.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [agent-avatar-video.tsx](../../web/src/components/canvas/agent-avatar-video.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [agent-page-trail.tsx](../../web/src/components/canvas/agent-page-trail.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [ai-art-critique-modal.tsx](../../web/src/components/canvas/art-critique/ai-art-critique-modal.tsx#L288) | 尺寸 L288/323/326；浮层 L276；裁剪/定位 L288/324/445（共 4 处） | 有 |
| [ai-art-critique-report.tsx](../../web/src/components/canvas/art-critique/ai-art-critique-report.tsx#L412) | 手势 L412；悬停显隐 L159；裁剪/定位 L39 | 未命中 |
| [asset-picker-modal.tsx](../../web/src/components/canvas/asset-picker-modal.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [batch-generation-settings-dialog.tsx](../../web/src/components/canvas/batch-generation-settings-dialog.tsx#L57) | 尺寸 L57；浮层 L51 | 未命中 |
| [canvas-active-task-panel.tsx](../../web/src/components/canvas/canvas-active-task-panel.tsx#L48) | 尺寸 L48/92/227；裁剪/定位 L54/147/170（共 4 处） | 未命中 |
| [canvas-agent-history.tsx](../../web/src/components/canvas/canvas-agent-history.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-agent-image-approval-settings.tsx](../../web/src/components/canvas/canvas-agent-image-approval-settings.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-agent-reply-options.tsx](../../web/src/components/canvas/canvas-agent-reply-options.tsx#L34) | 手势 L34 | 未命中 |
| [canvas-agent-skill-library-modal.tsx](../../web/src/components/canvas/canvas-agent-skill-library-modal.tsx#L162) | 浮层 L162 | 未命中 |
| [canvas-agent-video-approval-settings.tsx](../../web/src/components/canvas/canvas-agent-video-approval-settings.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-agent-welcome.tsx](../../web/src/components/canvas/canvas-agent-welcome.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-anchored-dropdown.tsx](../../web/src/components/canvas/canvas-anchored-dropdown.tsx#L19) | 浮层 L19 | 未命中 |
| [canvas-angle-scene.tsx](../../web/src/components/canvas/canvas-angle-scene.tsx#L139) | 手势 L139/164/186 | 未命中 |
| [canvas-appearance-controls.tsx](../../web/src/components/canvas/canvas-appearance-controls.tsx#L114) | 尺寸 L114；裁剪/定位 L77 | 未命中 |
| [canvas-asset-preview.tsx](../../web/src/components/canvas/canvas-asset-preview.tsx#L50) | 裁剪/定位 L50 | 未命中 |
| [canvas-asset-tray.tsx](../../web/src/components/canvas/canvas-asset-tray.tsx#L210) | 尺寸 L210/421；手势 L196/198/223（共 7 处）；悬停显隐 L222/271/339（共 4 处）；裁剪/定位 L210/392 | 未命中 |
| [canvas-asset-tree.tsx](../../web/src/components/canvas/canvas-asset-tree.tsx#L136) | 裁剪/定位 L136 | 未命中 |
| [canvas-asset-view.tsx](../../web/src/components/canvas/canvas-asset-view.tsx#L198) | 手势 L198；悬停显隐 L201；裁剪/定位 L201/324 | 有 |
| [canvas-audio-player.tsx](../../web/src/components/canvas/canvas-audio-player.tsx#L181) | 尺寸 L181/196/214（共 4 处）；手势 L182/245；裁剪/定位 L181 | 未命中 |
| [canvas-audio-settings-popover.tsx](../../web/src/components/canvas/canvas-audio-settings-popover.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-audio-stem-dialog.tsx](../../web/src/components/canvas/canvas-audio-stem-dialog.tsx#L29) | 尺寸 L29；浮层 L18；手势 L31 | 未命中 |
| [canvas-audio-stem-task.tsx](../../web/src/components/canvas/canvas-audio-stem-task.tsx#L40) | 手势 L40 | 未命中 |
| [canvas-batch-table-node.tsx](../../web/src/components/canvas/canvas-batch-table-node.tsx#L268) | 尺寸 L268/358；浮层 L339；手势 L231/257/268（共 14 处）；悬停显隐 L485/553；裁剪/定位 L229/231/289 | 未命中 |
| [canvas-camera-control-popover.tsx](../../web/src/components/canvas/canvas-camera-control-popover.tsx#L39) | 尺寸 L39；浮层 L39 | 未命中 |
| [canvas-character-library-modal.tsx](../../web/src/components/canvas/canvas-character-library-modal.tsx#L86) | 尺寸 L86；浮层 L86 | 未命中 |
| [canvas-character-reference-modal.tsx](../../web/src/components/canvas/canvas-character-reference-modal.tsx#L89) | 尺寸 L89/116/270（共 6 处）；浮层 L73；悬停显隐 L406；裁剪/定位 L89/116/270（共 6 处） | 有 |
| [canvas-character-reference-node.tsx](../../web/src/components/canvas/canvas-character-reference-node.tsx#L64) | 尺寸 L64；手势 L77/78；裁剪/定位 L59 | 未命中 |
| [canvas-choose-effect-picker.tsx](../../web/src/components/canvas/canvas-choose-effect-picker.tsx#L80) | 手势 L80/150；裁剪/定位 L139/182 | 未命中 |
| [canvas-choose-image-style-picker.tsx](../../web/src/components/canvas/canvas-choose-image-style-picker.tsx#L84) | 手势 L84/161；裁剪/定位 L150/193 | 未命中 |
| [canvas-choose-motion-picker.tsx](../../web/src/components/canvas/canvas-choose-motion-picker.tsx#L127) | 尺寸 L127；手势 L85/163；裁剪/定位 L152/212 | 未命中 |
| [canvas-cloud-agent-chat-ui.tsx](../../web/src/components/canvas/canvas-cloud-agent-chat-ui.tsx#L1411) | 手势 L1411/1422/1440（共 9 处）；悬停显隐 L1623；裁剪/定位 L656/728/767（共 5 处） | 未命中 |
| [canvas-cloud-agent-composer.tsx](../../web/src/components/canvas/canvas-cloud-agent-composer.tsx#L627) | 尺寸 L627；浮层 L678；手势 L97/498；裁剪/定位 L636 | 未命中 |
| [canvas-cloud-agent-connectors.tsx](../../web/src/components/canvas/canvas-cloud-agent-connectors.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-cloud-agent-media-batch-bar.tsx](../../web/src/components/canvas/canvas-cloud-agent-media-batch-bar.tsx#L43) | 悬停显隐 L43；裁剪/定位 L22/52 | 未命中 |
| [canvas-cloud-agent-memory-cards.tsx](../../web/src/components/canvas/canvas-cloud-agent-memory-cards.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-cloud-agent-outbox.tsx](../../web/src/components/canvas/canvas-cloud-agent-outbox.tsx#L63) | 手势 L63 | 未命中 |
| [canvas-cloud-agent-panel-parts.tsx](../../web/src/components/canvas/canvas-cloud-agent-panel-parts.tsx#L189) | 尺寸 L189；浮层 L367/416/836（共 4 处）；手势 L151/179/183（共 6 处）；裁剪/定位 L164/243 | 未命中 |
| [canvas-cloud-agent-panel.tsx](../../web/src/components/canvas/canvas-cloud-agent-panel.tsx#L2860) | 悬停显隐 L2860；裁剪/定位 L2817 | 有 |
| [canvas-cloud-agent-settings.tsx](../../web/src/components/canvas/canvas-cloud-agent-settings.tsx#L199) | 裁剪/定位 L199/499 | 未命中 |
| [canvas-collaboration-layer.tsx](../../web/src/components/canvas/canvas-collaboration-layer.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-collage-dialog.tsx](../../web/src/components/canvas/canvas-collage-dialog.tsx#L300) | 尺寸 L300；浮层 L295；手势 L357/372 | 未命中 |
| [canvas-config-composer.tsx](../../web/src/components/canvas/canvas-config-composer.tsx#L119) | 尺寸 L119；手势 L73 | 未命中 |
| [canvas-config-node-panel.tsx](../../web/src/components/canvas/canvas-config-node-panel.tsx#L352) | 尺寸 L352；手势 L224/292/311（共 5 处）；悬停显隐 L288 | 未命中 |
| [canvas-connection-drafts.tsx](../../web/src/components/canvas/canvas-connection-drafts.tsx#L41) | 裁剪/定位 L41 | 未命中 |
| [canvas-connections.tsx](../../web/src/components/canvas/canvas-connections.tsx#L25) | 手势 L25/38/70（共 4 处） | 未命中 |
| [canvas-context-menu.tsx](../../web/src/components/canvas/canvas-context-menu.tsx#L228) | 尺寸 L228/464；手势 L240/241/467（共 4 处）；悬停显隐 L554；裁剪/定位 L228/464 | 未命中 |
| [canvas-create-menu.tsx](../../web/src/components/canvas/canvas-create-menu.tsx#L68) | 尺寸 L68/93；悬停显隐 L73/101 | 未命中 |
| [canvas-creative-interaction.tsx](../../web/src/components/canvas/canvas-creative-interaction.tsx#L170) | 浮层 L170/174 | 未命中 |
| [canvas-delete-projects-dialog.tsx](../../web/src/components/canvas/canvas-delete-projects-dialog.tsx#L32) | 浮层 L32 | 未命中 |
| [canvas-drama-adopt-modal.tsx](../../web/src/components/canvas/canvas-drama-adopt-modal.tsx#L143) | 尺寸 L143；浮层 L143；裁剪/定位 L280 | 未命中 |
| [canvas-drama-sidebar.tsx](../../web/src/components/canvas/canvas-drama-sidebar.tsx#L50) | 尺寸 L50；悬停显隐 L284/286；裁剪/定位 L85 | 有 |
| [canvas-drawing-editor-modal.tsx](../../web/src/components/canvas/canvas-drawing-editor-modal.tsx#L94) | 尺寸 L94；浮层 L93 | 未命中 |
| [canvas-drawing-excalidraw-editor.tsx](../../web/src/components/canvas/canvas-drawing-excalidraw-editor.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-drawing-tldraw-editor.tsx](../../web/src/components/canvas/canvas-drawing-tldraw-editor.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-emotion-workspace.tsx](../../web/src/components/canvas/canvas-emotion-workspace.tsx#L374) | 尺寸 L374；手势 L216/306/376；裁剪/定位 L214 | 未命中 |
| [canvas-file-drop-overlay.tsx](../../web/src/components/canvas/canvas-file-drop-overlay.tsx#L24) | 尺寸 L24；裁剪/定位 L20 | 未命中 |
| [canvas-file-upload-content.tsx](../../web/src/components/canvas/canvas-file-upload-content.tsx#L69) | 手势 L69 | 未命中 |
| [canvas-focus-mode-bar.tsx](../../web/src/components/canvas/canvas-focus-mode-bar.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-folder-card.tsx](../../web/src/components/canvas/canvas-folder-card.tsx#L142) | 浮层 L142；手势 L70 | 未命中 |
| [canvas-folder-preview.tsx](../../web/src/components/canvas/canvas-folder-preview.tsx#L155) | 浮层 L155/171；手势 L127 | 未命中 |
| [canvas-frame-node.tsx](../../web/src/components/canvas/canvas-frame-node.tsx#L32) | 手势 L32/50/175（共 5 处）；裁剪/定位 L193/314/317 | 未命中 |
| [canvas-grid-split-picker.tsx](../../web/src/components/canvas/canvas-grid-split-picker.tsx#L36) | 手势 L36 | 未命中 |
| [canvas-history-drawer.tsx](../../web/src/components/canvas/canvas-history-drawer.tsx#L98) | 尺寸 L98；浮层 L81 | 未命中 |
| [canvas-image-compare-modal.tsx](../../web/src/components/canvas/canvas-image-compare-modal.tsx#L9) | 尺寸 L9/10；浮层 L9；裁剪/定位 L10 | 未命中 |
| [canvas-image-comparison.tsx](../../web/src/components/canvas/canvas-image-comparison.tsx#L58) | 尺寸 L58/59；手势 L21；裁剪/定位 L18 | 未命中 |
| [canvas-image-layer-controls.tsx](../../web/src/components/canvas/canvas-image-layer-controls.tsx#L99) | 浮层 L99；手势 L32/105 | 未命中 |
| [canvas-image-preview.tsx](../../web/src/components/canvas/canvas-image-preview.tsx#L120) | 尺寸 L120/121/152；浮层 L107；手势 L160；悬停显隐 L152 | 未命中 |
| [canvas-image-settings-popover.tsx](../../web/src/components/canvas/canvas-image-settings-popover.tsx#L39) | 尺寸 L39 | 未命中 |
| [canvas-image-toolbar-tools.tsx](../../web/src/components/canvas/canvas-image-toolbar-tools.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-leafer-graphics-layer.tsx](../../web/src/components/canvas/canvas-leafer-graphics-layer.tsx#L198) | 裁剪/定位 L198/199 | 未命中 |
| [canvas-markdown-text-preview.tsx](../../web/src/components/canvas/canvas-markdown-text-preview.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-media-version-modal.tsx](../../web/src/components/canvas/canvas-media-version-modal.tsx#L45) | 尺寸 L45/122/237（共 6 处）；浮层 L45；手势 L259/442；悬停显隐 L445；裁剪/定位 L237/445/489 | 有 |
| [canvas-mention-chips.tsx](../../web/src/components/canvas/canvas-mention-chips.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-mention-hover-preview.tsx](../../web/src/components/canvas/canvas-mention-hover-preview.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-mention-menu.tsx](../../web/src/components/canvas/canvas-mention-menu.tsx#L283) | 手势 L283/294/344（共 4 处）；裁剪/定位 L280/620 | 有 |
| [canvas-mini-map.tsx](../../web/src/components/canvas/canvas-mini-map.tsx#L96) | 手势 L96；裁剪/定位 L92 | 有 |
| [canvas-nine-grid-picker.tsx](../../web/src/components/canvas/canvas-nine-grid-picker.tsx#L74) | 浮层 L74；手势 L89/127；裁剪/定位 L121 | 未命中 |
| [canvas-node-angle-dialog.tsx](../../web/src/components/canvas/canvas-node-angle-dialog.tsx#L57) | 手势 L57；裁剪/定位 L54 | 未命中 |
| [canvas-node-annotation-dialog.tsx](../../web/src/components/canvas/canvas-node-annotation-dialog.tsx#L127) | 尺寸 L127/129/130；浮层 L109；手势 L131；裁剪/定位 L127/129 | 未命中 |
| [canvas-node-camera-dialog.tsx](../../web/src/components/canvas/canvas-node-camera-dialog.tsx#L197) | 尺寸 L197/247；手势 L356；裁剪/定位 L197/353 | 有 |
| [canvas-node-content.tsx](../../web/src/components/canvas/canvas-node-content.tsx#L285) | 手势 L285；裁剪/定位 L229/269/312（共 4 处） | 未命中 |
| [canvas-node-crop-dialog.tsx](../../web/src/components/canvas/canvas-node-crop-dialog.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-node-emotion-panel.tsx](../../web/src/components/canvas/canvas-node-emotion-panel.tsx#L67) | 尺寸 L67/94；手势 L158；悬停显隐 L87；裁剪/定位 L67/125/195 | 未命中 |
| [canvas-node-image-edit-dialog.tsx](../../web/src/components/canvas/canvas-node-image-edit-dialog.tsx#L34) | 尺寸 L34/36/37；浮层 L34；裁剪/定位 L36 | 有 |
| [canvas-node-layer-decomposition-dialog.tsx](../../web/src/components/canvas/canvas-node-layer-decomposition-dialog.tsx#L94) | 尺寸 L94/95/96（共 5 处）；浮层 L94；手势 L101；裁剪/定位 L96 | 有 |
| [canvas-node-lighting-dialog.tsx](../../web/src/components/canvas/canvas-node-lighting-dialog.tsx#L311) | 尺寸 L311/320/381（共 4 处）；手势 L211/421/662；悬停显隐 L379/456/467（共 4 处）；裁剪/定位 L208/311/364（共 4 处） | 未命中 |
| [canvas-node-media-content.tsx](../../web/src/components/canvas/canvas-node-media-content.tsx#L81) | 尺寸 L81；手势 L350/735/755（共 5 处）；悬停显隐 L182/190；裁剪/定位 L174/315/576（共 4 处） | 未命中 |
| [canvas-node-prompt-panel.tsx](../../web/src/components/canvas/canvas-node-prompt-panel.tsx#L763) | 浮层 L763；手势 L428/464/756；裁剪/定位 L595 | 未命中 |
| [canvas-node-prompt-references.tsx](../../web/src/components/canvas/canvas-node-prompt-references.tsx#L30) | 浮层 L30；手势 L213/224/262 | 未命中 |
| [canvas-node-prompt-resize.tsx](../../web/src/components/canvas/canvas-node-prompt-resize.tsx#L55) | 手势 L55/169/183 | 未命中 |
| [canvas-node-region-edit-dialog.tsx](../../web/src/components/canvas/canvas-node-region-edit-dialog.tsx#L497) | 尺寸 L497；浮层 L303；手势 L320/337/345（共 4 处） | 未命中 |
| [canvas-node-resize-motion.tsx](../../web/src/components/canvas/canvas-node-resize-motion.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [canvas-node-search-modal.tsx](../../web/src/components/canvas/canvas-node-search-modal.tsx#L86) | 尺寸 L86/126/145；浮层 L56；裁剪/定位 L211 | 有 |
| [canvas-node-split-dialog.tsx](../../web/src/components/canvas/canvas-node-split-dialog.tsx#L25) | 尺寸 L25/30；浮层 L25；裁剪/定位 L29 | 有 |
| [canvas-node-status-content.tsx](../../web/src/components/canvas/canvas-node-status-content.tsx#L60) | 手势 L60/164 | 未命中 |
| [canvas-node-text-edit-dialog.tsx](../../web/src/components/canvas/canvas-node-text-edit-dialog.tsx#L102) | 尺寸 L102/104/105（共 4 处）；浮层 L102；裁剪/定位 L104 | 有 |
| [canvas-node-toolbar.tsx](../../web/src/components/canvas/canvas-node-toolbar.tsx#L644) | 浮层 L644/820；手势 L430/664 | 未命中 |
| [canvas-node-upscale-dialog.tsx](../../web/src/components/canvas/canvas-node-upscale-dialog.tsx#L24) | 尺寸 L24/28；浮层 L24 | 有 |
| [canvas-node.tsx](../../web/src/components/canvas/canvas-node.tsx#L412) | 尺寸 L412/796；手势 L104/152/268（共 25 处）；悬停显隐 L391/662/810（共 6 处）；裁剪/定位 L342/772 | 未命中 |
| [canvas-overlay-layer.tsx](../../web/src/components/canvas/canvas-overlay-layer.tsx#L35) | 手势 L35/43/49 | 未命中 |
| [canvas-panorama-config-modal.tsx](../../web/src/components/canvas/canvas-panorama-config-modal.tsx#L247) | 尺寸 L247/437/506；浮层 L506；悬停显隐 L235/260；裁剪/定位 L227/280/437（共 5 处） | 未命中 |
| [canvas-portrait-texture-popover.tsx](../../web/src/components/canvas/canvas-portrait-texture-popover.tsx#L34) | 尺寸 L34；浮层 L73 | 未命中 |
| [canvas-pose-library-modal.tsx](../../web/src/components/canvas/canvas-pose-library-modal.tsx#L207) | 浮层 L207/299 | 未命中 |
| [canvas-preset-picker.tsx](../../web/src/components/canvas/canvas-preset-picker.tsx#L62) | 尺寸 L62；浮层 L112；手势 L62 | 未命中 |
| [canvas-project-asset-modal.tsx](../../web/src/components/canvas/canvas-project-asset-modal.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-project-card.tsx](../../web/src/components/canvas/canvas-project-card.tsx#L236) | 尺寸 L236；浮层 L128；裁剪/定位 L73/214/218（共 5 处） | 未命中 |
| [canvas-prompt-font-size-control.tsx](../../web/src/components/canvas/canvas-prompt-font-size-control.tsx#L37) | 浮层 L37；手势 L15 | 未命中 |
| [canvas-prompt-optimizer-drawer.tsx](../../web/src/components/canvas/canvas-prompt-optimizer-drawer.tsx#L696) | 浮层 L696/751；手势 L635/655/740（共 9 处）；裁剪/定位 L752 | 未命中 |
| [canvas-reference-audio-preview.tsx](../../web/src/components/canvas/canvas-reference-audio-preview.tsx#L14) | 手势 L14 | 未命中 |
| [canvas-resource-mention-textarea.tsx](../../web/src/components/canvas/canvas-resource-mention-textarea.tsx#L447) | 尺寸 L447；手势 L449/664/666（共 4 处）；裁剪/定位 L447/541/715 | 未命中 |
| [canvas-script-editor-production.tsx](../../web/src/components/canvas/canvas-script-editor-production.tsx#L130) | 浮层 L130 | 未命中 |
| [canvas-script-editor.tsx](../../web/src/components/canvas/canvas-script-editor.tsx#L301) | 浮层 L301/341/644；表格 L376/382；裁剪/定位 L247/381/405 | 未命中 |
| [canvas-script-node-parts.tsx](../../web/src/components/canvas/canvas-script-node-parts.tsx#L35) | 手势 L35；裁剪/定位 L32 | 未命中 |
| [canvas-script-node.tsx](../../web/src/components/canvas/canvas-script-node.tsx#L190) | 尺寸 L190/194/235；浮层 L217/235/272；手势 L183/207/223（共 14 处）；悬停显隐 L275/500；裁剪/定位 L338 | 未命中 |
| [canvas-settings-popover.tsx](../../web/src/components/canvas/canvas-settings-popover.tsx#L22) | 尺寸 L22/74；浮层 L32；手势 L55 | 未命中 |
| [canvas-share-modal.tsx](../../web/src/components/canvas/canvas-share-modal.tsx#L120) | 尺寸 L120；浮层 L120 | 有 |
| [canvas-short-drama-entry.tsx](../../web/src/components/canvas/canvas-short-drama-entry.tsx#L18) | 尺寸 L18/66/276（共 5 处）；浮层 L290；手势 L281/284；悬停显隐 L305；裁剪/定位 L428/437 | 有 |
| [canvas-size-picker.tsx](../../web/src/components/canvas/canvas-size-picker.tsx#L22) | 手势 L22/56 | 未命中 |
| [canvas-style-picker-modal.tsx](../../web/src/components/canvas/canvas-style-picker-modal.tsx#L618) | 尺寸 L618/679；浮层 L540/676；裁剪/定位 L541/615/616（共 6 处） | 有 |
| [canvas-subtitle-overlay.tsx](../../web/src/components/canvas/canvas-subtitle-overlay.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-subtitle-text.tsx](../../web/src/components/canvas/canvas-subtitle-text.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-text-editor-modal.tsx](../../web/src/components/canvas/canvas-text-editor-modal.tsx#L136) | 尺寸 L136/153/201（共 4 处）；浮层 L123/296/329（共 5 处）；裁剪/定位 L136 | 有 |
| [canvas-tool-menu.tsx](../../web/src/components/canvas/canvas-tool-menu.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-tool-popover.tsx](../../web/src/components/canvas/canvas-tool-popover.tsx#L18) | 浮层 L18 | 未命中 |
| [canvas-toolbar.tsx](../../web/src/components/canvas/canvas-toolbar.tsx#L303) | 尺寸 L303/354；手势 L265；裁剪/定位 L314/363 | 未命中 |
| [canvas-upload-modal.tsx](../../web/src/components/canvas/canvas-upload-modal.tsx#L44) | 浮层 L44；裁剪/定位 L56/101/102 | 有 |
| [canvas-video-frame-dialog.tsx](../../web/src/components/canvas/canvas-video-frame-dialog.tsx#L98) | 尺寸 L98/108；浮层 L98；裁剪/定位 L100 | 有 |
| [canvas-video-preview-image.tsx](../../web/src/components/canvas/canvas-video-preview-image.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-video-processing-dialog.tsx](../../web/src/components/canvas/canvas-video-processing-dialog.tsx#L147) | 尺寸 L147；浮层 L143 | 未命中 |
| [canvas-video-prompt-tools.tsx](../../web/src/components/canvas/canvas-video-prompt-tools.tsx#L68) | 手势 L68/80/229（共 4 处）；裁剪/定位 L226 | 未命中 |
| [canvas-video-segment-dialog.tsx](../../web/src/components/canvas/canvas-video-segment-dialog.tsx#L102) | 尺寸 L102/111；浮层 L102 | 未命中 |
| [canvas-video-settings-popover.tsx](../../web/src/components/canvas/canvas-video-settings-popover.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-viewport.tsx](../../web/src/components/canvas/canvas-viewport.tsx#L25) | 手势 L25/64/501（共 6 处）；裁剪/定位 L491 | 未命中 |
| [canvas-workspace-asset-panel.tsx](../../web/src/components/canvas/canvas-workspace-asset-panel.tsx#L76) | 尺寸 L76/81；浮层 L65；裁剪/定位 L219/254 | 未命中 |
| [canvas-workspace-history-panel.tsx](../../web/src/components/canvas/canvas-workspace-history-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-workspace-node-list-panel.tsx](../../web/src/components/canvas/canvas-workspace-node-list-panel.tsx#L135) | 裁剪/定位 L135 | 未命中 |
| [canvas-workspace-overlays.tsx](../../web/src/components/canvas/canvas-workspace-overlays.tsx#L79) | 尺寸 L79/96/189；手势 L82/192/194（共 5 处）；裁剪/定位 L284 | 未命中 |
| [canvas-workspace-panel.tsx](../../web/src/components/canvas/canvas-workspace-panel.tsx#L106) | 手势 L106/127/148 | 未命中 |
| [canvas-workspace-personal-asset-preview.tsx](../../web/src/components/canvas/canvas-workspace-personal-asset-preview.tsx#L39) | 尺寸 L39/49/53；浮层 L46 | 未命中 |
| [canvas-workspace-task-list-item.tsx](../../web/src/components/canvas/canvas-workspace-task-list-item.tsx#L84) | 尺寸 L84/89；浮层 L111；悬停显隐 L114；裁剪/定位 L64 | 未命中 |
| [canvas-workspace-task-panel.tsx](../../web/src/components/canvas/canvas-workspace-task-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-workspace-tool-panel.tsx](../../web/src/components/canvas/canvas-workspace-tool-panel.tsx#L306) | 尺寸 L306/323；浮层 L305/313/563；手势 L504；悬停显隐 L522/536；裁剪/定位 L509 | 有 |
| [canvas-workspace-video-thumbnail.tsx](../../web/src/components/canvas/canvas-workspace-video-thumbnail.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-zoom-controls.tsx](../../web/src/components/canvas/canvas-zoom-controls.tsx#L147) | 手势 L147 | 未命中 |
| [canvas-zoom-readout.tsx](../../web/src/components/canvas/canvas-zoom-readout.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [character-dressing-panel.tsx](../../web/src/components/canvas/character-dressing-panel.tsx#L227) | 浮层 L227 | 未命中 |
| [character-media-library.tsx](../../web/src/components/canvas/character-media-library.tsx#L112) | 悬停显隐 L112/228；裁剪/定位 L109 | 未命中 |
| [character-outfit-bar.tsx](../../web/src/components/canvas/character-outfit-bar.tsx#L83) | 尺寸 L83/160；手势 L157；悬停显隐 L169 | 有 |
| [live2d-avatar.tsx](../../web/src/components/canvas/live2d-avatar.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [ai-art-critique-node.tsx](../../web/src/components/canvas/nodes/ai-art-critique-node.tsx#L34) | 手势 L34；裁剪/定位 L34/48 | 未命中 |
| [color-grade-node.tsx](../../web/src/components/canvas/nodes/color-grade-node.tsx#L51) | 裁剪/定位 L51 | 未命中 |
| [media-conversion-node.tsx](../../web/src/components/canvas/nodes/media-conversion-node.tsx#L286) | 手势 L286/453/464（共 4 处）；裁剪/定位 L284/301/450（共 4 处） | 未命中 |
| [panorama-node.tsx](../../web/src/components/canvas/nodes/panorama-node.tsx#L175) | 尺寸 L175；手势 L335/377/438；裁剪/定位 L139/167/175（共 4 处） | 未命中 |
| [canvas-director-workbench.tsx](../../web/src/components/canvas/previs/canvas-director-workbench.tsx#L466) | 裁剪/定位 L466 | 未命中 |
| [canvas-previs-node-panel.tsx](../../web/src/components/canvas/previs/canvas-previs-node-panel.tsx#L48) | 手势 L48；悬停显隐 L56 | 未命中 |
| [canvas-previs-onboarding.tsx](../../web/src/components/canvas/previs/canvas-previs-onboarding.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-previs-workbench.tsx](../../web/src/components/canvas/previs/canvas-previs-workbench.tsx#L1929) | 浮层 L1929/1945；手势 L2193/2236/2269（共 5 处）；裁剪/定位 L379/1847 | 未命中 |
| [previs-add-dialog.tsx](../../web/src/components/canvas/previs/previs-add-dialog.tsx#L172) | 尺寸 L172；浮层 L172 | 未命中 |
| [previs-asset-browser.tsx](../../web/src/components/canvas/previs/previs-asset-browser.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [previs-camera-monitor.tsx](../../web/src/components/canvas/previs/previs-camera-monitor.tsx#L85) | 手势 L85 | 未命中 |
| [previs-camera-motion-preview.tsx](../../web/src/components/canvas/previs/previs-camera-motion-preview.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [previs-camera-move-section.tsx](../../web/src/components/canvas/previs/previs-camera-move-section.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [previs-canvas-dock.tsx](../../web/src/components/canvas/previs/previs-canvas-dock.tsx#L105) | 手势 L105 | 未命中 |
| [previs-inspectors.tsx](../../web/src/components/canvas/previs/previs-inspectors.tsx#L993) | 浮层 L993；悬停显隐 L977 | 未命中 |
| [previs-mesh-editor.tsx](../../web/src/components/canvas/previs/previs-mesh-editor.tsx#L137) | 浮层 L137；手势 L215 | 未命中 |
| [previs-mini-viewport.tsx](../../web/src/components/canvas/previs/previs-mini-viewport.tsx#L19) | 裁剪/定位 L19 | 未命中 |
| [previs-path-menu.tsx](../../web/src/components/canvas/previs/previs-path-menu.tsx#L54) | 手势 L54 | 未命中 |
| [previs-path-section.tsx](../../web/src/components/canvas/previs/previs-path-section.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [previs-point-menu.tsx](../../web/src/components/canvas/previs/previs-point-menu.tsx#L61) | 尺寸 L61；手势 L65 | 未命中 |
| [previs-prop-library-panel.tsx](../../web/src/components/canvas/previs/previs-prop-library-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [previs-prop-view.tsx](../../web/src/components/canvas/previs/previs-prop-view.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [previs-sculpt-editor.tsx](../../web/src/components/canvas/previs/previs-sculpt-editor.tsx#L228) | 浮层 L228 | 未命中 |
| [previs-sculpt-fields.tsx](../../web/src/components/canvas/previs/previs-sculpt-fields.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [previs-sculpt-view.tsx](../../web/src/components/canvas/previs/previs-sculpt-view.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [previs-sequencer.tsx](../../web/src/components/canvas/previs/previs-sequencer.tsx#L199) | 手势 L199/313 | 未命中 |
| [previs-travel-section.tsx](../../web/src/components/canvas/previs/previs-travel-section.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [previs-view-toolbar.tsx](../../web/src/components/canvas/previs/previs-view-toolbar.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [previs-viewport-dock.tsx](../../web/src/components/canvas/previs/previs-viewport-dock.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [previs-viewport.tsx](../../web/src/components/canvas/previs/previs-viewport.tsx#L2700) | 尺寸 L2700；手势 L695/759/778（共 21 处） | 未命中 |
| [previs-world-panel.tsx](../../web/src/components/canvas/previs/previs-world-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [previs-world-toolbar.tsx](../../web/src/components/canvas/previs/previs-world-toolbar.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [previs-world-view.tsx](../../web/src/components/canvas/previs/previs-world-view.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [read-only-canvas-stage.tsx](../../web/src/components/canvas/read-only-canvas-stage.tsx#L455) | 尺寸 L455；手势 L271/325/366（共 4 处）；裁剪/定位 L47/525/554 | 未命中 |
| [storyboard-asset-picker-modal.tsx](../../web/src/components/canvas/storyboard-asset-picker-modal.tsx#L54) | 尺寸 L54/64；浮层 L54；手势 L55；裁剪/定位 L74 | 有 |
| [storyboard-assets-cell.tsx](../../web/src/components/canvas/storyboard-assets-cell.tsx#L108) | 尺寸 L108/112/116；浮层 L108；手势 L44/64；裁剪/定位 L41/110 | 未命中 |
| [style-asset-binding-modal.tsx](../../web/src/components/canvas/style-asset-binding-modal.tsx#L82) | 浮层 L82；裁剪/定位 L92/103 | 有 |
| [style-profile-editor-modal.tsx](../../web/src/components/canvas/style-profile-editor-modal.tsx#L57) | 浮层 L57；裁剪/定位 L67/121 | 有 |
| [canvas-toolbar-more-menu.tsx](../../web/src/components/canvas/toolbars/canvas-toolbar-more-menu.tsx#L36) | 手势 L36 | 未命中 |
| [toolbar-settings-modal.tsx](../../web/src/components/canvas/toolbars/toolbar-settings-modal.tsx#L142) | 尺寸 L142；浮层 L136；手势 L187/197/213（共 4 处）；悬停显隐 L211 | 有 |
| [use-canvas-text-lease.tsx](../../web/src/components/canvas/use-canvas-text-lease.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [channel-headers-editor.tsx](../../web/src/components/channel-headers-editor.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [choice-browser.tsx](../../web/src/components/choice-browser.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components/conversation

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [audio-waveform.tsx](../../web/src/components/conversation/audio-waveform.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [voice-recording-button.tsx](../../web/src/components/conversation/voice-recording-button.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [voice-recording-inline.tsx](../../web/src/components/conversation/voice-recording-inline.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components/creation

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [creative-agent-cards.tsx](../../web/src/components/creation/creative-agent-cards.tsx#L80) | 浮层 L80/96 | 未命中 |

## web/src/components/feedback

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [feedback-modal.tsx](../../web/src/components/feedback/feedback-modal.tsx#L510) | 尺寸 L510/512/607；浮层 L259/510 | 未命中 |
| [topbar-feedback-button.tsx](../../web/src/components/feedback/topbar-feedback-button.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [image-crop-dialog.tsx](../../web/src/components/image-crop-dialog.tsx#L69) | 尺寸 L69/101；浮层 L66；手势 L109/130；裁剪/定位 L89 | 未命中 |
| [image-generation-pending.tsx](../../web/src/components/image-generation-pending.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [image-parameter-fields.tsx](../../web/src/components/image-parameter-fields.tsx#L177) | 手势 L177；裁剪/定位 L642 | 未命中 |
| [image-settings-panel.tsx](../../web/src/components/image-settings-panel.tsx#L23) | 尺寸 L23/24/25（共 16 处）；裁剪/定位 L299 | 未命中 |
| [image-size-picker.tsx](../../web/src/components/image-size-picker.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [image-size-presets-editor.tsx](../../web/src/components/image-size-presets-editor.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components/layout

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [agent-page-activity.tsx](../../web/src/components/layout/agent-page-activity.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [app-changelog-dialog.tsx](../../web/src/components/layout/app-changelog-dialog.tsx#L35) | 尺寸 L35；浮层 L20 | 未命中 |
| [app-changelog-modal.tsx](../../web/src/components/layout/app-changelog-modal.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [app-feedback.tsx](../../web/src/components/layout/app-feedback.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [app-providers.tsx](../../web/src/components/layout/app-providers.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [app-top-nav.tsx](../../web/src/components/layout/app-top-nav.tsx#L114) | 裁剪/定位 L114/119/121（共 5 处） | 有 |
| [banner-announcement-content.tsx](../../web/src/components/layout/banner-announcement-content.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [banner-announcements-slider.tsx](../../web/src/components/layout/banner-announcements-slider.tsx#L86) | 悬停显隐 L86/105 | 未命中 |
| [client-root-init.tsx](../../web/src/components/layout/client-root-init.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [collection-toolbar.tsx](../../web/src/components/layout/collection-toolbar.tsx#L21) | 手势 L21 | 未命中 |
| [generation-success-notifier.tsx](../../web/src/components/layout/generation-success-notifier.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [identity-provider-badge.tsx](../../web/src/components/layout/identity-provider-badge.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [language-menu.tsx](../../web/src/components/layout/language-menu.tsx#L21) | 浮层 L21 | 未命中 |
| [model-setup-guide.tsx](../../web/src/components/layout/model-setup-guide.tsx#L32) | 尺寸 L32；裁剪/定位 L32 | 未命中 |
| [page-resource-error-state.tsx](../../web/src/components/layout/page-resource-error-state.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [site-compliance-footer.tsx](../../web/src/components/layout/site-compliance-footer.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [system-announcement-center.tsx](../../web/src/components/layout/system-announcement-center.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [team-invitation-center.tsx](../../web/src/components/layout/team-invitation-center.tsx#L80) | 尺寸 L80/81；浮层 L80；裁剪/定位 L74 | 未命中 |
| [team-space-directory.tsx](../../web/src/components/layout/team-space-directory.tsx#L113) | 尺寸 L113；浮层 L108 | 未命中 |
| [team-space-switcher.tsx](../../web/src/components/layout/team-space-switcher.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [update-announcement-content.tsx](../../web/src/components/layout/update-announcement-content.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [user-avatar.tsx](../../web/src/components/layout/user-avatar.tsx#L29) | 裁剪/定位 L29 | 未命中 |
| [user-group-badge.tsx](../../web/src/components/layout/user-group-badge.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [user-oss-settings-form.tsx](../../web/src/components/layout/user-oss-settings-form.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [workspace-account-card.tsx](../../web/src/components/layout/workspace-account-card.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [workspace-account-menu.tsx](../../web/src/components/layout/workspace-account-menu.tsx#L30) | 浮层 L30 | 有 |
| [workspace-command-palette.tsx](../../web/src/components/layout/workspace-command-palette.tsx#L108) | 裁剪/定位 L108 | 有 |
| [workspace-credit-gift-mark.tsx](../../web/src/components/layout/workspace-credit-gift-mark.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [workspace-page.tsx](../../web/src/components/layout/workspace-page.tsx#L92) | 裁剪/定位 L92 | 有 |
| [workspace-sidebar-checkin.tsx](../../web/src/components/layout/workspace-sidebar-checkin.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [workspace-sidebar-footer.tsx](../../web/src/components/layout/workspace-sidebar-footer.tsx#L77) | 尺寸 L77；浮层 L71；裁剪/定位 L105 | 未命中 |
| [workspace-sidebar-history.tsx](../../web/src/components/layout/workspace-sidebar-history.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [workspace-sidebar-nav.tsx](../../web/src/components/layout/workspace-sidebar-nav.tsx#L127) | 浮层 L127；手势 L278；悬停显隐 L229/301；裁剪/定位 L302 | 未命中 |
| [workspace-sidebar-storage-meter.tsx](../../web/src/components/layout/workspace-sidebar-storage-meter.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [workspace-state.tsx](../../web/src/components/layout/workspace-state.tsx#L44) | 尺寸 L44/49 | 有 |
| [workspace-storage-limit-notice.tsx](../../web/src/components/layout/workspace-storage-limit-notice.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [workspace-top-bar-extension.tsx](../../web/src/components/layout/workspace-top-bar-extension.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [workspace-top-bar.tsx](../../web/src/components/layout/workspace-top-bar.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [workspace-wallet-history-row.tsx](../../web/src/components/layout/workspace-wallet-history-row.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [workspace-wallet-modal.tsx](../../web/src/components/layout/workspace-wallet-modal.tsx#L275) | 浮层 L275 | 未命中 |
| [workspace-wallet-topup.tsx](../../web/src/components/layout/workspace-wallet-topup.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |

## web/src/components/mcp

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [mcp-connection-editor.tsx](../../web/src/components/mcp/mcp-connection-editor.tsx#L131) | 尺寸 L131；浮层 L128 | 未命中 |
| [mcp-manager.tsx](../../web/src/components/mcp/mcp-manager.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [mcp-template-editor.tsx](../../web/src/components/mcp/mcp-template-editor.tsx#L71) | 尺寸 L71；浮层 L68 | 未命中 |

## web/src/components

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [media-preview.tsx](../../web/src/components/media-preview.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [media-settings-notice.tsx](../../web/src/components/media-settings-notice.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [model-capability-editor.tsx](../../web/src/components/model-capability-editor.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [model-capability-preview.tsx](../../web/src/components/model-capability-preview.tsx#L12) | 裁剪/定位 L12 | 有 |
| [model-editor-modal.tsx](../../web/src/components/model-editor-modal.tsx#L37) | 尺寸 L37 | 未命中 |
| [model-logo.tsx](../../web/src/components/model-logo.tsx#L141) | 尺寸 L141/189；浮层 L135 | 未命中 |
| [model-picker.tsx](../../web/src/components/model-picker.tsx#L217) | 尺寸 L217；浮层 L380/810；手势 L223/379/819；裁剪/定位 L503/507/509（共 5 处） | 有 |
| [model-protocol-browser.tsx](../../web/src/components/model-protocol-browser.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [model-protocol-picker.tsx](../../web/src/components/model-protocol-picker.tsx#L151) | 尺寸 L151；浮层 L155 | 有 |
| [model-tags.tsx](../../web/src/components/model-tags.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components/payment

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [membership.tsx](../../web/src/components/payment/membership.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [payment-orders-panel.tsx](../../web/src/components/payment/payment-orders-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [use-payment-order-flow.tsx](../../web/src/components/payment/use-payment-order-flow.tsx#L161) | 尺寸 L161；浮层 L147 | 未命中 |

## web/src/components

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [payment-brand-icons.tsx](../../web/src/components/payment-brand-icons.tsx#L42) | 裁剪/定位 L42 | 未命中 |
| [payment-checkout-code.tsx](../../web/src/components/payment-checkout-code.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components/prompt

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [prompt-code-editor.tsx](../../web/src/components/prompt/prompt-code-editor.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [protocol-upstream-tag.tsx](../../web/src/components/protocol-upstream-tag.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [rolling-credit-text.tsx](../../web/src/components/rolling-credit-text.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |

## web/src/components/skills

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [github-skill-source.tsx](../../web/src/components/skills/github-skill-source.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [skill-curation-browser.tsx](../../web/src/components/skills/skill-curation-browser.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [skill-recommendations-modal.tsx](../../web/src/components/skills/skill-recommendations-modal.tsx#L95) | 尺寸 L95/137；浮层 L95 | 未命中 |
| [skill-runtime-picker.tsx](../../web/src/components/skills/skill-runtime-picker.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [thinking-level-slider.tsx](../../web/src/components/thinking-level-slider.tsx#L55) | 手势 L55 | 未命中 |

## web/src/components/ui

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [announcement-timeline-modal.tsx](../../web/src/components/ui/aceternity/announcement-timeline-modal.tsx#L38) | 尺寸 L38/117；浮层 L36 | 有 |
| [comet-card.tsx](../../web/src/components/ui/aceternity/comet-card.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [floating-dock.tsx](../../web/src/components/ui/aceternity/floating-dock.tsx#L237) | 尺寸 L237/265/266（共 5 处）；表格 L105 | 有 |
| [full-screen-loader.tsx](../../web/src/components/ui/aceternity/full-screen-loader.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [hover-border-gradient.tsx](../../web/src/components/ui/aceternity/hover-border-gradient.tsx#L50) | 裁剪/定位 L50/64 | 未命中 |
| [spotlight-surface.tsx](../../web/src/components/ui/aceternity/spotlight-surface.tsx#L46) | 悬停显隐 L46 | 未命中 |
| [workspace-signal-icon.tsx](../../web/src/components/ui/aceternity/workspace-signal-icon.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [agent-orb.tsx](../../web/src/components/ui/agent-orb.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [animated-theme-toggler.tsx](../../web/src/components/ui/animated-theme-toggler.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [announcement-content.tsx](../../web/src/components/ui/announcement-content.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [status-badge.tsx](../../web/src/components/ui/base/badges/status-badge.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [delete-button.tsx](../../web/src/components/ui/base/buttons/delete-button.tsx#L25) | 浮层 L25 | 未命中 |
| [icon-button.tsx](../../web/src/components/ui/base/buttons/icon-button.tsx#L33) | 悬停显隐 L33 | 有 |
| [tool-button.tsx](../../web/src/components/ui/base/buttons/tool-button.tsx#L82) | 手势 L82/97/99 | 有 |
| [checkbox-group.tsx](../../web/src/components/ui/base/checkbox/checkbox-group.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [checkbox.tsx](../../web/src/components/ui/base/checkbox/checkbox.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [kbd.tsx](../../web/src/components/ui/base/kbd/kbd.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [list-search-input.tsx](../../web/src/components/ui/base/list-search-input.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [segmented-control.tsx](../../web/src/components/ui/base/segmented-control/segmented-control.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [select.tsx](../../web/src/components/ui/base/select/select.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [switch.tsx](../../web/src/components/ui/base/switch/switch.tsx#L103) | 悬停显隐 L103/110 | 有 |
| [ant-tooltip.tsx](../../web/src/components/ui/base/tooltip/ant-tooltip.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [tooltip.tsx](../../web/src/components/ui/base/tooltip/tooltip.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [credit-star.tsx](../../web/src/components/ui/credit-star.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [ecommerce-icons.tsx](../../web/src/components/ui/ecommerce-icons.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [fluid-orb.tsx](../../web/src/components/ui/fluid-orb.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [app-drawer.tsx](../../web/src/components/ui/product/app-drawer/app-drawer.tsx#L21) | 浮层 L21 | 未命中 |
| [app-modal.tsx](../../web/src/components/ui/product/app-modal/app-modal.tsx#L32) | 浮层 L32 | 未命中 |
| [callout.tsx](../../web/src/components/ui/product/callout/callout.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [empty-state.tsx](../../web/src/components/ui/product/empty-state/empty-state.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [media-placeholder.tsx](../../web/src/components/ui/product/media-placeholder.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [relative-time.tsx](../../web/src/components/ui/product/relative-time.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [settings-row.tsx](../../web/src/components/ui/product/settings-row/settings-row.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/components

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [video-capability-options.tsx](../../web/src/components/video-capability-options.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [video-player.tsx](../../web/src/components/video-player.tsx#L207) | 手势 L207 | 未命中 |
| [video-settings-panel.tsx](../../web/src/components/video-settings-panel.tsx#L15) | 尺寸 L15/16/17（共 6 处）；裁剪/定位 L289/306 | 未命中 |
| [workflow-field-mapping-editor.tsx](../../web/src/components/workflow-field-mapping-editor.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [workflow-graph-editor.tsx](../../web/src/components/workflow-graph-editor.tsx#L192) | 手势 L192 | 未命中 |
| [workflow-test-workbench.tsx](../../web/src/components/workflow-test-workbench.tsx#L298) | 手势 L298 | 未命中 |

## web/src/layouts

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [user-layout.tsx](../../web/src/layouts/user-layout.tsx#L115) | 裁剪/定位 L115 | 未命中 |

## web/src/pages/admin

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [admin-context.tsx](../../web/src/pages/admin/admin-context.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [admin-route-pages.tsx](../../web/src/pages/admin/admin-route-pages.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [agent-access-page.tsx](../../web/src/pages/admin/agent-access/agent-access-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [assistant-authorization-mode.tsx](../../web/src/pages/admin/agent-access/assistant-authorization-mode.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [assistant-consent-card.tsx](../../web/src/pages/admin/agent-access/assistant-consent-card.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [all-channel-models-panel.tsx](../../web/src/pages/admin/channels/all-channel-models-panel.tsx#L486) | 尺寸 L486；表格 L359；手势 L455；裁剪/定位 L286/313/448（共 4 处） | 有 |
| [channel-model-identity.tsx](../../web/src/pages/admin/channels/channel-model-identity.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [channel-website-dialog.tsx](../../web/src/pages/admin/channels/channel-website-dialog.tsx#L46) | 尺寸 L46 | 未命中 |
| [channels-page.tsx](../../web/src/pages/admin/channels/channels-page.tsx#L360) | 尺寸 L360/691 | 未命中 |
| [group-model-order-dialog.tsx](../../web/src/pages/admin/channels/group-model-order-dialog.tsx#L71) | 尺寸 L71；手势 L120 | 未命中 |
| [model-group-order-dialog.tsx](../../web/src/pages/admin/channels/model-group-order-dialog.tsx#L66) | 尺寸 L66 | 未命中 |
| [provider-catalog-wizard.tsx](../../web/src/pages/admin/channels/provider-catalog-wizard.tsx#L153) | 尺寸 L153 | 未命中 |
| [access-settings-panel.tsx](../../web/src/pages/admin/components/access-settings-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [admin-announcement-editor.tsx](../../web/src/pages/admin/components/admin-announcement-editor.tsx#L126) | 裁剪/定位 L126 | 未命中 |
| [admin-announcements-panel.tsx](../../web/src/pages/admin/components/admin-announcements-panel.tsx#L387) | 尺寸 L387；表格 L522；裁剪/定位 L578 | 未命中 |
| [admin-banner-announcements-panel.tsx](../../web/src/pages/admin/components/admin-banner-announcements-panel.tsx#L266) | 表格 L266；裁剪/定位 L309 | 未命中 |
| [admin-density.tsx](../../web/src/pages/admin/components/admin-density.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [admin-global-search.tsx](../../web/src/pages/admin/components/admin-global-search.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [admin-search-input.tsx](../../web/src/pages/admin/components/admin-search-input.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [admin-shell.tsx](../../web/src/pages/admin/components/admin-shell.tsx#L420) | 浮层 L420；裁剪/定位 L247/248/284 | 有 |
| [admin-ui.tsx](../../web/src/pages/admin/components/admin-ui.tsx#L329) | 浮层 L329；表格 L146；裁剪/定位 L256 | 未命中 |
| [admin-user-detail-drawer.tsx](../../web/src/pages/admin/components/admin-user-detail-drawer.tsx#L207) | 表格 L207/230/254 | 有 |
| [admin-user-storage-panel.tsx](../../web/src/pages/admin/components/admin-user-storage-panel.tsx#L111) | 表格 L111 | 未命中 |
| [agent-lessons-panel.tsx](../../web/src/pages/admin/components/agent-lessons-panel.tsx#L154) | 尺寸 L154/168/174；表格 L148 | 未命中 |
| [agent-memory-documents-panel.tsx](../../web/src/pages/admin/components/agent-memory-documents-panel.tsx#L136) | 尺寸 L136；表格 L127 | 有 |
| [analytics-panel.tsx](../../web/src/pages/admin/components/analytics-panel.tsx#L468) | 表格 L468/480/492；裁剪/定位 L134 | 有 |
| [api-log-detail-drawer.tsx](../../web/src/pages/admin/components/api-log-detail-drawer.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [api-log-generation-content.tsx](../../web/src/pages/admin/components/api-log-generation-content.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [banner-notice-emoji-picker.tsx](../../web/src/pages/admin/components/banner-notice-emoji-picker.tsx#L76) | 浮层 L76 | 未命中 |
| [banner-notice-type-selector.tsx](../../web/src/pages/admin/components/banner-notice-type-selector.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [banner-title-editor.tsx](../../web/src/pages/admin/components/banner-title-editor.tsx#L90) | 尺寸 L90/101/112 | 未命中 |
| [billing-auto-refund-toggle.tsx](../../web/src/pages/admin/components/billing-auto-refund-toggle.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [capability-template-panel.tsx](../../web/src/pages/admin/components/capability-template-panel.tsx#L227) | 尺寸 L227 | 未命中 |
| [channel-model-batch-config.tsx](../../web/src/pages/admin/components/channel-model-batch-config.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [channel-model-batch-edit-dialog.tsx](../../web/src/pages/admin/components/channel-model-batch-edit-dialog.tsx#L172) | 尺寸 L172 | 有 |
| [channel-model-cost-summary.tsx](../../web/src/pages/admin/components/channel-model-cost-summary.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [channel-model-details-cell.tsx](../../web/src/pages/admin/components/channel-model-details-cell.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [channel-model-editor.tsx](../../web/src/pages/admin/components/channel-model-editor.tsx#L296) | 尺寸 L296 | 未命中 |
| [channel-model-health.tsx](../../web/src/pages/admin/components/channel-model-health.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [channel-model-manager.tsx](../../web/src/pages/admin/components/channel-model-manager.tsx#L341) | 尺寸 L341/624/679；表格 L449；裁剪/定位 L348/573 | 有 |
| [channel-model-price-tier-fields.tsx](../../web/src/pages/admin/components/channel-model-price-tier-fields.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [channel-model-protocol-dialog.tsx](../../web/src/pages/admin/components/channel-model-protocol-dialog.tsx#L106) | 尺寸 L106 | 未命中 |
| [channel-model-reprice-dialog.tsx](../../web/src/pages/admin/components/channel-model-reprice-dialog.tsx#L73) | 尺寸 L73/225；表格 L155/161；裁剪/定位 L160 | 未命中 |
| [channel-model-tags-editor.tsx](../../web/src/pages/admin/components/channel-model-tags-editor.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [channel-model-template-panels.tsx](../../web/src/pages/admin/components/channel-model-template-panels.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [channel-model-token-rules.tsx](../../web/src/pages/admin/components/channel-model-token-rules.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [channel-order-dialog.tsx](../../web/src/pages/admin/components/channel-order-dialog.tsx#L88) | 尺寸 L88/126；手势 L135 | 未命中 |
| [credit-cost-fields.tsx](../../web/src/pages/admin/components/credit-cost-fields.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [credit-operations-panel.tsx](../../web/src/pages/admin/components/credit-operations-panel.tsx#L497) | 表格 L497；裁剪/定位 L428 | 未命中 |
| [email-settings-panel.tsx](../../web/src/pages/admin/components/email-settings-panel.tsx#L495) | 浮层 L495 | 未命中 |
| [feature-availability-panel.tsx](../../web/src/pages/admin/components/feature-availability-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [image-usage-price-fields.tsx](../../web/src/pages/admin/components/image-usage-price-fields.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [inspiration-feed-row.tsx](../../web/src/pages/admin/components/inspiration-feed-row.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [media-transport-fields.tsx](../../web/src/pages/admin/components/media-transport-fields.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [model-display-name-input.tsx](../../web/src/pages/admin/components/model-display-name-input.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [price-tier-pagination.tsx](../../web/src/pages/admin/components/price-tier-pagination.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [pricing-template-panel.tsx](../../web/src/pages/admin/components/pricing-template-panel.tsx#L203) | 尺寸 L203/214 | 未命中 |
| [redemption-codes-modals.tsx](../../web/src/pages/admin/components/redemption-codes-modals.tsx#L289) | 尺寸 L289/402；表格 L493 | 未命中 |
| [redemption-codes-panel.tsx](../../web/src/pages/admin/components/redemption-codes-panel.tsx#L241) | 尺寸 L241；表格 L301；裁剪/定位 L351 | 未命中 |
| [storage-resources-panel.tsx](../../web/src/pages/admin/components/storage-resources-panel.tsx#L256) | 尺寸 L256/297/298；表格 L193；裁剪/定位 L121/186 | 有 |
| [wechat-settings-section.tsx](../../web/src/pages/admin/components/wechat-settings-section.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [discover-canvases-page.tsx](../../web/src/pages/admin/discover-canvases-page.tsx#L265) | 尺寸 L265/449；浮层 L441；表格 L376；裁剪/定位 L268/418 | 有 |
| [ecommerce-agent-config-page.tsx](../../web/src/pages/admin/ecommerce-agent-config-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [ecommerce-categories-page.tsx](../../web/src/pages/admin/ecommerce-categories-page.tsx#L92) | 尺寸 L92；表格 L116；裁剪/定位 L123 | 有 |
| [ecommerce-knowledge-page.tsx](../../web/src/pages/admin/ecommerce-knowledge-page.tsx#L145) | 表格 L145/225 | 未命中 |
| [ecommerce-library-panel.tsx](../../web/src/pages/admin/ecommerce-library-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [ecommerce-management-page.tsx](../../web/src/pages/admin/ecommerce-management-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [ecommerce-skills-page.tsx](../../web/src/pages/admin/ecommerce-skills-page.tsx#L132) | 尺寸 L132；浮层 L236；表格 L156 | 未命中 |
| [ecommerce-stage-models.tsx](../../web/src/pages/admin/ecommerce-stage-models.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [email-logs-page.tsx](../../web/src/pages/admin/email-logs/email-logs-page.tsx#L168) | 表格 L168 | 有 |
| [feedbacks-page.tsx](../../web/src/pages/admin/feedbacks/feedbacks-page.tsx#L421) | 尺寸 L421/423；表格 L278；裁剪/定位 L287 | 未命中 |
| [index.tsx](../../web/src/pages/admin/index.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [logical-models-page.tsx](../../web/src/pages/admin/logical-models/logical-models-page.tsx#L334) | 表格 L334/567；裁剪/定位 L290/365 | 有 |
| [model-routing-capabilities.tsx](../../web/src/pages/admin/logical-models/model-routing-capabilities.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [login-log-detail-drawer.tsx](../../web/src/pages/admin/login-logs/login-log-detail-drawer.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [login-logs-page.tsx](../../web/src/pages/admin/login-logs/login-logs-page.tsx#L147) | 表格 L147 | 未命中 |
| [log-columns.tsx](../../web/src/pages/admin/logs/log-columns.tsx#L220) | 裁剪/定位 L220 | 未命中 |
| [log-toolbar.tsx](../../web/src/pages/admin/logs/log-toolbar.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [logs-page.tsx](../../web/src/pages/admin/logs/logs-page.tsx#L156) | 尺寸 L156/158/340（共 5 处）；表格 L294；裁剪/定位 L328 | 有 |
| [mcp-page.tsx](../../web/src/pages/admin/mcp/mcp-page.tsx#L7) | 裁剪/定位 L7 | 有 |
| [official-asset-recommendations-page.tsx](../../web/src/pages/admin/official-asset-recommendations-page.tsx#L186) | 表格 L186；裁剪/定位 L193 | 未命中 |
| [official-assets-page.tsx](../../web/src/pages/admin/official-assets-page.tsx#L555) | 尺寸 L555/674/684；浮层 L550；表格 L463；裁剪/定位 L327/527/672 | 未命中 |
| [membership-cards-panel.tsx](../../web/src/pages/admin/payments/membership-cards-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [payments-page.tsx](../../web/src/pages/admin/payments/payments-page.tsx#L1002) | 尺寸 L1002/1073；表格 L745/751/801（共 5 处）；裁剪/定位 L641/860 | 未命中 |
| [plugin-detail-drawer.tsx](../../web/src/pages/admin/plugins/plugin-detail-drawer.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [plugins-page.tsx](../../web/src/pages/admin/plugins/plugins-page.tsx#L243) | 表格 L243；裁剪/定位 L213/301/345 | 有 |
| [pose-library-page.tsx](../../web/src/pages/admin/pose-library/pose-library-page.tsx#L199) | 尺寸 L199/201；表格 L313；裁剪/定位 L388 | 有 |
| [redemption-codes-page.tsx](../../web/src/pages/admin/redemption-codes/redemption-codes-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [referral-admin-page.tsx](../../web/src/pages/admin/referral/referral-admin-page.tsx#L124) | 表格 L124 | 未命中 |
| [protocol-editor.tsx](../../web/src/pages/admin/request-protocols/protocol-editor.tsx#L495) | 尺寸 L495 | 未命中 |
| [protocols-page.tsx](../../web/src/pages/admin/request-protocols/protocols-page.tsx#L89) | 尺寸 L89/215/336；表格 L189 | 未命中 |
| [appearance-settings-page.tsx](../../web/src/pages/admin/settings/appearance-settings-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [appearance-settings-parts.tsx](../../web/src/pages/admin/settings/appearance-settings-parts.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [ark-admin-create-modal.tsx](../../web/src/pages/admin/settings/ark-assets/ark-admin-create-modal.tsx#L125) | 尺寸 L125 | 未命中 |
| [ark-admin-group-drawer.tsx](../../web/src/pages/admin/settings/ark-assets/ark-admin-group-drawer.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [ark-admin-groups-tab.tsx](../../web/src/pages/admin/settings/ark-assets/ark-admin-groups-tab.tsx#L197) | 表格 L197 | 未命中 |
| [ark-admin-reviews-tab.tsx](../../web/src/pages/admin/settings/ark-assets/ark-admin-reviews-tab.tsx#L130) | 表格 L130 | 未命中 |
| [ark-admin-shared.tsx](../../web/src/pages/admin/settings/ark-assets/ark-admin-shared.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [ark-grant-users-field.tsx](../../web/src/pages/admin/settings/ark-assets/ark-grant-users-field.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [ark-private-assets-settings-page.tsx](../../web/src/pages/admin/settings/ark-private-assets-settings-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-appearance-editor.tsx](../../web/src/pages/admin/settings/components/canvas-appearance-editor.tsx#L297) | 裁剪/定位 L297 | 有 |
| [skin-theme-editor.tsx](../../web/src/pages/admin/settings/components/skin-theme-editor.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [system-update-sources.tsx](../../web/src/pages/admin/settings/components/system-update-sources.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [update-announcement-editor.tsx](../../web/src/pages/admin/settings/components/update-announcement-editor.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [welcome-setting.tsx](../../web/src/pages/admin/settings/components/welcome-setting.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [drawing-engine-settings-page.tsx](../../web/src/pages/admin/settings/drawing-engine-settings-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [libtv-settings-page.tsx](../../web/src/pages/admin/settings/libtv-settings-page.tsx#L197) | 尺寸 L197 | 未命中 |
| [response-interception-settings-page.tsx](../../web/src/pages/admin/settings/response-interception-settings-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [runtime-policy-settings-page.tsx](../../web/src/pages/admin/settings/runtime-policy-settings-page.tsx#L312) | 尺寸 L312/348 | 未命中 |
| [storage-settings-page.tsx](../../web/src/pages/admin/settings/storage-settings-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [system-performance-page.tsx](../../web/src/pages/admin/settings/system-performance-page.tsx#L106) | 尺寸 L106 | 未命中 |
| [system-update-page.tsx](../../web/src/pages/admin/settings/system-update-page.tsx#L100) | 尺寸 L100/130 | 未命中 |
| [skill-curation-page.tsx](../../web/src/pages/admin/skill-curation-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [admin-skill-workbench-page.tsx](../../web/src/pages/admin/skills/admin-skill-workbench-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [skills-page.tsx](../../web/src/pages/admin/skills/skills-page.tsx#L235) | 表格 L235；裁剪/定位 L181 | 有 |
| [storyboard-prompts-page.tsx](../../web/src/pages/admin/storyboard-prompts/storyboard-prompts-page.tsx#L199) | 表格 L199；裁剪/定位 L250 | 有 |
| [traffic-heatmap.tsx](../../web/src/pages/admin/traffic/traffic-heatmap.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [traffic-journeys.tsx](../../web/src/pages/admin/traffic/traffic-journeys.tsx#L49) | 尺寸 L49；表格 L141/178/220；裁剪/定位 L143/180/222 | 未命中 |
| [traffic-operations.tsx](../../web/src/pages/admin/traffic/traffic-operations.tsx#L194) | 表格 L194；裁剪/定位 L196 | 未命中 |
| [traffic-page.tsx](../../web/src/pages/admin/traffic/traffic-page.tsx#L624) | 表格 L624/676/699 | 未命中 |
| [traffic-trend-chart.tsx](../../web/src/pages/admin/traffic/traffic-trend-chart.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [controls.tsx](../../web/src/pages/admin/ui/controls.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [overlays.tsx](../../web/src/pages/admin/ui/overlays.tsx#L37) | 浮层 L37/52 | 未命中 |
| [record.tsx](../../web/src/pages/admin/ui/record.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [user-group-editor.tsx](../../web/src/pages/admin/user-groups/user-group-editor.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [user-groups-page.tsx](../../web/src/pages/admin/user-groups/user-groups-page.tsx#L192) | 表格 L192 | 未命中 |
| [user-credit-adjust-modal.tsx](../../web/src/pages/admin/users/user-credit-adjust-modal.tsx#L71) | 尺寸 L71 | 未命中 |
| [users-columns.tsx](../../web/src/pages/admin/users/users-columns.tsx#L50) | 裁剪/定位 L50/157 | 未命中 |
| [users-modals.tsx](../../web/src/pages/admin/users/users-modals.tsx#L79) | 尺寸 L79/201 | 未命中 |
| [users-page.tsx](../../web/src/pages/admin/users/users-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [users-panel.tsx](../../web/src/pages/admin/users/users-panel.tsx#L211) | 浮层 L211；表格 L166 | 未命中 |
| [workbench-tools-page.tsx](../../web/src/pages/admin/workbench-tools/workbench-tools-page.tsx#L428) | 尺寸 L428；表格 L411；裁剪/定位 L412 | 未命中 |

## web/src/pages

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [ark-portrait-result.tsx](../../web/src/pages/ark-portrait-result.tsx#L33) | 裁剪/定位 L33 | 未命中 |

## web/src/pages/assets

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [ark-certify-modal.tsx](../../web/src/pages/assets/ark-certify-modal.tsx#L102) | 尺寸 L102；浮层 L99 | 未命中 |
| [asset-batch-upload-modal.tsx](../../web/src/pages/assets/asset-batch-upload-modal.tsx#L133) | 浮层 L133 | 有 |
| [asset-library-cards.tsx](../../web/src/pages/assets/asset-library-cards.tsx#L233) | 浮层 L233 | 未命中 |
| [asset-library-panels.tsx](../../web/src/pages/assets/asset-library-panels.tsx#L279) | 浮层 L279；手势 L473；裁剪/定位 L222 | 未命中 |
| [asset-rename-modal.tsx](../../web/src/pages/assets/asset-rename-modal.tsx#L35) | 浮层 L35 | 未命中 |
| [asset-storage-usage.tsx](../../web/src/pages/assets/asset-storage-usage.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [index.tsx](../../web/src/pages/assets/index.tsx#L755) | 浮层 L755/1058/1223（共 8 处）；裁剪/定位 L1149 | 有 |

## web/src/pages/auth

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [auth-route-panel.tsx](../../web/src/pages/auth/auth-route-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [auth-scene.tsx](../../web/src/pages/auth/auth-scene.tsx#L81) | 尺寸 L81/100/129（共 4 处）；悬停显隐 L102；裁剪/定位 L79/81 | 有 |
| [forgot-password.tsx](../../web/src/pages/auth/forgot-password.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [login.tsx](../../web/src/pages/auth/login.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [register.tsx](../../web/src/pages/auth/register.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/pages/canvas

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [canvas-gesture-render-window.tsx](../../web/src/pages/canvas/canvas-gesture-render-window.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-image-collage-dialog.tsx](../../web/src/pages/canvas/canvas-image-collage-dialog.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-project-context-menu.tsx](../../web/src/pages/canvas/canvas-project-context-menu.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-project-feedback.tsx](../../web/src/pages/canvas/canvas-project-feedback.tsx#L33) | 尺寸 L33/93；悬停显隐 L106；裁剪/定位 L33 | 未命中 |
| [canvas-project-media-dialogs.tsx](../../web/src/pages/canvas/canvas-project-media-dialogs.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-project-selection-toolbar.tsx](../../web/src/pages/canvas/canvas-project-selection-toolbar.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [canvas-project-status-dialogs.tsx](../../web/src/pages/canvas/canvas-project-status-dialogs.tsx#L149) | 尺寸 L149；浮层 L35/76/80（共 4 处） | 有 |
| [canvas-project-top-bar.tsx](../../web/src/pages/canvas/canvas-project-top-bar.tsx#L141) | 尺寸 L141/171/218（共 4 处）；浮层 L97/251；悬停显隐 L147/153；裁剪/定位 L129/164 | 有 |
| [canvas-project-world-layers.tsx](../../web/src/pages/canvas/canvas-project-world-layers.tsx#L298) | 表格 L298；手势 L69/169/191（共 7 处）；悬停显隐 L351；裁剪/定位 L289 | 未命中 |
| [canvas-refresh-shell.tsx](../../web/src/pages/canvas/canvas-refresh-shell.tsx#L22) | 尺寸 L22/29；裁剪/定位 L3 | 未命中 |
| [canvas-shortcuts-modal.tsx](../../web/src/pages/canvas/canvas-shortcuts-modal.tsx#L36) | 浮层 L36 | 未命中 |
| [canvas-sync-status.tsx](../../web/src/pages/canvas/canvas-sync-status.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [jimeng-import-dialog.tsx](../../web/src/pages/canvas/components/jimeng-import-dialog.tsx#L160) | 尺寸 L160；浮层 L155 | 未命中 |
| [libtv-import-dialog.tsx](../../web/src/pages/canvas/components/libtv-import-dialog.tsx#L117) | 尺寸 L117；浮层 L112 | 未命中 |
| [tapnow-import-dialog.tsx](../../web/src/pages/canvas/components/tapnow-import-dialog.tsx#L123) | 尺寸 L123；浮层 L118 | 未命中 |
| [index.tsx](../../web/src/pages/canvas/index.tsx#L485) | 浮层 L485/491/594 | 未命中 |
| [project.tsx](../../web/src/pages/canvas/project.tsx#L295) | 尺寸 L295/832/2949（共 5 处）；浮层 L3397；手势 L2669/3228/3278（共 4 处）；裁剪/定位 L3087/3133/3197（共 6 处） | 有 |
| [shared.tsx](../../web/src/pages/canvas/shared.tsx#L83) | 尺寸 L83；裁剪/定位 L79/100 | 未命中 |
| [use-canvas-batch-references.tsx](../../web/src/pages/canvas/use-canvas-batch-references.tsx#L231) | 尺寸 L231；浮层 L231；手势 L232；裁剪/定位 L266 | 未命中 |

## web/src/pages/create

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [creation-agent-entry.tsx](../../web/src/pages/create/creation-agent-entry.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [creation-history-conflicts.tsx](../../web/src/pages/create/creation-history-conflicts.tsx#L47) | 尺寸 L47/78；浮层 L47 | 未命中 |
| [creation-recent-canvases.tsx](../../web/src/pages/create/creation-recent-canvases.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [creation-workspace-empty.tsx](../../web/src/pages/create/creation-workspace-empty.tsx#L348) | 浮层 L348 | 未命中 |
| [creation-workspace-history.tsx](../../web/src/pages/create/creation-workspace-history.tsx#L124) | 浮层 L124/223 | 未命中 |
| [creation-workspace-messages.tsx](../../web/src/pages/create/creation-workspace-messages.tsx#L780) | 浮层 L780；手势 L463/831 | 未命中 |
| [creation-workspace.tsx](../../web/src/pages/create/creation-workspace.tsx#L844) | 尺寸 L844；浮层 L952/1037；手势 L75/78/79（共 5 处） | 有 |
| [index.tsx](../../web/src/pages/create/index.tsx#L1841) | 尺寸 L1841；裁剪/定位 L1742 | 未命中 |

## web/src/pages/dev

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [folder-preview-lab.tsx](../../web/src/pages/dev/folder-preview-lab.tsx#L46) | 尺寸 L46/58；手势 L146 | 未命中 |
| [previs-repro-lab.tsx](../../web/src/pages/dev/previs-repro-lab.tsx#L188) | 表格 L188/193/212；裁剪/定位 L29 | 有 |

## web/src/pages/discover

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [discover-preview-modal.tsx](../../web/src/pages/discover/discover-preview-modal.tsx#L187) | 浮层 L187 | 未命中 |
| [index.tsx](../../web/src/pages/discover/index.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/pages/ecommerce

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [agent-feed.tsx](../../web/src/pages/ecommerce/agent-feed.tsx#L134) | 浮层 L134；手势 L131 | 未命中 |
| [canvas-arrange-bar.tsx](../../web/src/pages/ecommerce/canvas-arrange-bar.tsx#L96) | 浮层 L96 | 未命中 |
| [commerce-hint.tsx](../../web/src/pages/ecommerce/commerce-hint.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [compact-history.tsx](../../web/src/pages/ecommerce/compact-history.tsx#L184) | 浮层 L184 | 未命中 |
| [creation-options.tsx](../../web/src/pages/ecommerce/creation-options.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [creative-options-panel.tsx](../../web/src/pages/ecommerce/creative-options-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [direction-cards.tsx](../../web/src/pages/ecommerce/direction-cards.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [fact-review.tsx](../../web/src/pages/ecommerce/fact-review.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [flow-steps.tsx](../../web/src/pages/ecommerce/flow-steps.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [generation-confirmation.tsx](../../web/src/pages/ecommerce/generation-confirmation.tsx#L73) | 浮层 L73 | 未命中 |
| [index.tsx](../../web/src/pages/ecommerce/index.tsx#L2759) | 尺寸 L2759；浮层 L2747/2759；表格 L2365；裁剪/定位 L426 | 有 |
| [market-picker.tsx](../../web/src/pages/ecommerce/market-picker.tsx#L100) | 浮层 L100 | 未命中 |
| [marketing-material-picker.tsx](../../web/src/pages/ecommerce/marketing-material-picker.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [model-picker.tsx](../../web/src/pages/ecommerce/model-picker.tsx#L108) | 尺寸 L108/180；浮层 L108/169 | 未命中 |
| [output-gallery.tsx](../../web/src/pages/ecommerce/output-gallery.tsx#L211) | 浮层 L211/247 | 未命中 |
| [planning-activity.tsx](../../web/src/pages/ecommerce/planning-activity.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [project-history.tsx](../../web/src/pages/ecommerce/project-history.tsx#L231) | 浮层 L231/375 | 未命中 |
| [reference-mode-panel.tsx](../../web/src/pages/ecommerce/reference-mode-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [reference-uploader.tsx](../../web/src/pages/ecommerce/reference-uploader.tsx#L92) | 浮层 L92；手势 L83 | 未命中 |
| [result-canvas.tsx](../../web/src/pages/ecommerce/result-canvas.tsx#L688) | 手势 L688/692/725（共 4 处） | 未命中 |
| [result-gallery.tsx](../../web/src/pages/ecommerce/result-gallery.tsx#L396) | 浮层 L396；手势 L309/317/358 | 未命中 |
| [result-image.tsx](../../web/src/pages/ecommerce/result-image.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [skill-picker.tsx](../../web/src/pages/ecommerce/skill-picker.tsx#L197) | 尺寸 L197；浮层 L197 | 未命中 |
| [style-picker.tsx](../../web/src/pages/ecommerce/style-picker.tsx#L147) | 尺寸 L147；浮层 L147 | 未命中 |
| [submitted-request.tsx](../../web/src/pages/ecommerce/submitted-request.tsx#L39) | 手势 L39 | 未命中 |
| [task-queue.tsx](../../web/src/pages/ecommerce/task-queue.tsx#L61) | 浮层 L61 | 未命中 |

## web/src/pages/inspirations

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [index.tsx](../../web/src/pages/inspirations/index.tsx#L392) | 浮层 L392/615 | 有 |
| [inspiration-detail-modal.tsx](../../web/src/pages/inspirations/inspiration-detail-modal.tsx#L49) | 浮层 L49 | 未命中 |
| [inspiration-editor-modal.tsx](../../web/src/pages/inspirations/inspiration-editor-modal.tsx#L79) | 尺寸 L79/105；浮层 L76 | 有 |

## web/src/pages/not-found

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [index.tsx](../../web/src/pages/not-found/index.tsx#L15) | 裁剪/定位 L15 | 未命中 |

## web/src/pages/plugins

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [eagle.tsx](../../web/src/pages/plugins/eagle.tsx#L239) | 尺寸 L239/471；浮层 L413；裁剪/定位 L239 | 有 |
| [index.tsx](../../web/src/pages/plugins/index.tsx#L488) | 尺寸 L488；浮层 L508 | 未命中 |
| [plugin-documentation-modals.tsx](../../web/src/pages/plugins/plugin-documentation-modals.tsx#L92) | 浮层 L92/208 | 未命中 |
| [plugin-markdown.tsx](../../web/src/pages/plugins/plugin-markdown.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/pages/projects

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [asset-scheme.tsx](../../web/src/pages/projects/asset-scheme.tsx#L321) | 尺寸 L321；浮层 L321 | 未命中 |
| [chapter-pick-list.tsx](../../web/src/pages/projects/chapter-pick-list.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [create.tsx](../../web/src/pages/projects/create.tsx#L414) | 尺寸 L414；表格 L86/385/481 | 有 |
| [detail.tsx](../../web/src/pages/projects/detail.tsx#L769) | 浮层 L769；表格 L695；裁剪/定位 L695 | 有 |
| [drama-model-picker.tsx](../../web/src/pages/projects/drama-model-picker.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [drama-shared.tsx](../../web/src/pages/projects/drama-shared.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [index.tsx](../../web/src/pages/projects/index.tsx#L310) | 浮层 L310；手势 L270/319 | 未命中 |
| [production-launch.tsx](../../web/src/pages/projects/production-launch.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [project-overview.tsx](../../web/src/pages/projects/project-overview.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [prompt-skill.tsx](../../web/src/pages/projects/prompt-skill.tsx#L120) | 尺寸 L120；浮层 L120 | 未命中 |
| [skill-library-column.tsx](../../web/src/pages/projects/skill-library-column.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [step-settings.tsx](../../web/src/pages/projects/step-settings.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [storyboard-rules.tsx](../../web/src/pages/projects/storyboard-rules.tsx#L67) | 浮层 L67；裁剪/定位 L116/123/267（共 5 处） | 未命中 |
| [asset-transfer.tsx](../../web/src/pages/projects/studio/asset-transfer.tsx#L36) | 浮层 L36/180 | 未命中 |
| [batch-settings.tsx](../../web/src/pages/projects/studio/batch-settings.tsx#L27) | 尺寸 L27；浮层 L22 | 未命中 |
| [cast-category.tsx](../../web/src/pages/projects/studio/cast-category.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [cast-create-dialog.tsx](../../web/src/pages/projects/studio/cast-create-dialog.tsx#L46) | 尺寸 L46；浮层 L42 | 未命中 |
| [cast-image-fields.tsx](../../web/src/pages/projects/studio/cast-image-fields.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [cast-library-picker.tsx](../../web/src/pages/projects/studio/cast-library-picker.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [cast-looks.tsx](../../web/src/pages/projects/studio/cast-looks.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [cast-project-import.tsx](../../web/src/pages/projects/studio/cast-project-import.tsx#L63) | 尺寸 L63；浮层 L59 | 未命中 |
| [cast-voice.tsx](../../web/src/pages/projects/studio/cast-voice.tsx#L289) | 浮层 L289 | 未命中 |
| [chapter-picker.tsx](../../web/src/pages/projects/studio/chapter-picker.tsx#L98) | 浮层 L98 | 未命中 |
| [chapter-rename-button.tsx](../../web/src/pages/projects/studio/chapter-rename-button.tsx#L65) | 尺寸 L65；浮层 L51 | 未命中 |
| [cut-audio-tools.tsx](../../web/src/pages/projects/studio/cut-audio-tools.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [cut-cue-tools.tsx](../../web/src/pages/projects/studio/cut-cue-tools.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [cut-filmstrip.tsx](../../web/src/pages/projects/studio/cut-filmstrip.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [cut-picture-lane.tsx](../../web/src/pages/projects/studio/cut-picture-lane.tsx#L41) | 手势 L41/120/136 | 未命中 |
| [cut-picture-tools.tsx](../../web/src/pages/projects/studio/cut-picture-tools.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [cut-preview.tsx](../../web/src/pages/projects/studio/cut-preview.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [cut-split-tools.tsx](../../web/src/pages/projects/studio/cut-split-tools.tsx#L28) | 浮层 L28 | 未命中 |
| [cut-start.tsx](../../web/src/pages/projects/studio/cut-start.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [cut-task-progress.tsx](../../web/src/pages/projects/studio/cut-task-progress.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [cut-timeline.tsx](../../web/src/pages/projects/studio/cut-timeline.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [cut-title-card-tool.tsx](../../web/src/pages/projects/studio/cut-title-card-tool.tsx#L26) | 浮层 L26 | 未命中 |
| [cut-track-block.tsx](../../web/src/pages/projects/studio/cut-track-block.tsx#L76) | 手势 L76 | 未命中 |
| [drama-run-trace.tsx](../../web/src/pages/projects/studio/drama-run-trace.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [episode-delete-modal.tsx](../../web/src/pages/projects/studio/episode-delete-modal.tsx#L63) | 尺寸 L63；浮层 L60 | 未命中 |
| [episode-rail.tsx](../../web/src/pages/projects/studio/episode-rail.tsx#L63) | 浮层 L63 | 未命中 |
| [episode-rename-modal.tsx](../../web/src/pages/projects/studio/episode-rename-modal.tsx#L31) | 尺寸 L31；浮层 L28 | 未命中 |
| [episode-rewrite-modal.tsx](../../web/src/pages/projects/studio/episode-rewrite-modal.tsx#L67) | 尺寸 L67；浮层 L64 | 有 |
| [episode-source.tsx](../../web/src/pages/projects/studio/episode-source.tsx#L98) | 浮层 L98 | 未命中 |
| [final-view.tsx](../../web/src/pages/projects/studio/final-view.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [genesis.tsx](../../web/src/pages/projects/studio/genesis.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [inbox-panel.tsx](../../web/src/pages/projects/studio/inbox-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [job-detail.tsx](../../web/src/pages/projects/studio/job-detail.tsx#L116) | 尺寸 L116；浮层 L116 | 未命中 |
| [panels.tsx](../../web/src/pages/projects/studio/panels.tsx#L320) | 浮层 L320 | 未命中 |
| [pipeline-board.tsx](../../web/src/pages/projects/studio/pipeline-board.tsx#L111) | 尺寸 L111/552；浮层 L111/293/459（共 4 处） | 未命中 |
| [pipeline-references.tsx](../../web/src/pages/projects/studio/pipeline-references.tsx#L13) | 浮层 L13/153 | 未命中 |
| [project-asset-audit.tsx](../../web/src/pages/projects/studio/project-asset-audit.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [queue-bar.tsx](../../web/src/pages/projects/studio/queue-bar.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [script-view.tsx](../../web/src/pages/projects/studio/script-view.tsx#L21) | 裁剪/定位 L21 | 未命中 |
| [segment-dialog.tsx](../../web/src/pages/projects/studio/segment-dialog.tsx#L131) | 浮层 L131/164/824 | 未命中 |
| [segment-focus.tsx](../../web/src/pages/projects/studio/segment-focus.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [segment-parts.tsx](../../web/src/pages/projects/studio/segment-parts.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [segment-project-images.tsx](../../web/src/pages/projects/studio/segment-project-images.tsx#L98) | 浮层 L98 | 未命中 |
| [segment-prompt-rewrite.tsx](../../web/src/pages/projects/studio/segment-prompt-rewrite.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [segment-references.tsx](../../web/src/pages/projects/studio/segment-references.tsx#L266) | 浮层 L266 | 未命中 |
| [settings-schemes.tsx](../../web/src/pages/projects/studio/settings-schemes.tsx#L28) | 浮层 L28 | 未命中 |
| [storyboard-thumbnail.tsx](../../web/src/pages/projects/studio/storyboard-thumbnail.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [storyboard.tsx](../../web/src/pages/projects/studio/storyboard.tsx#L115) | 手势 L115 | 未命中 |
| [studio-inspector.tsx](../../web/src/pages/projects/studio/studio-inspector.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [studio-model-menu.tsx](../../web/src/pages/projects/studio/studio-model-menu.tsx#L98) | 浮层 L98 | 未命中 |
| [studio-opening.tsx](../../web/src/pages/projects/studio/studio-opening.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [take-list.tsx](../../web/src/pages/projects/studio/take-list.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [style-detail-modal.tsx](../../web/src/pages/projects/style-detail-modal.tsx#L66) | 浮层 L66 | 未命中 |
| [style-picker.tsx](../../web/src/pages/projects/style-picker.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/pages/referral

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [index.tsx](../../web/src/pages/referral/index.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/pages

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [route-error.tsx](../../web/src/pages/route-error.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/pages/settings

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [agent-memory-pane.tsx](../../web/src/pages/settings/agent-memory-pane.tsx#L94) | 尺寸 L94/172/173（共 5 处）；浮层 L94/172；裁剪/定位 L305/329 | 未命中 |
| [ark-assets-pane.tsx](../../web/src/pages/settings/ark-assets-pane.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [ark-group-create.tsx](../../web/src/pages/settings/ark-group-create.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [ark-group-detail.tsx](../../web/src/pages/settings/ark-group-detail.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [channel-settings-pane.tsx](../../web/src/pages/settings/channel-settings-pane.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [channel-video-pricing.tsx](../../web/src/pages/settings/channel-video-pricing.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [diagnostics-panel.tsx](../../web/src/pages/settings/diagnostics-panel.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [feedback-inbox-pane.tsx](../../web/src/pages/settings/feedback-inbox-pane.tsx#L128) | 尺寸 L128/130/216；浮层 L128 | 未命中 |
| [index.tsx](../../web/src/pages/settings/index.tsx#L252) | 尺寸 L252 | 有 |
| [model-default-grid.tsx](../../web/src/pages/settings/model-default-grid.tsx#L64) | 裁剪/定位 L64 | 有 |
| [personal-avatar-dialog.tsx](../../web/src/pages/settings/personal-avatar-dialog.tsx#L17) | 尺寸 L17/18/124（共 4 处）；浮层 L120；裁剪/定位 L190 | 有 |
| [preferences-pane.tsx](../../web/src/pages/settings/preferences-pane.tsx#L79) | 尺寸 L79/87/103（共 4 处） | 有 |
| [production-guide.tsx](../../web/src/pages/settings/production-guide.tsx#L13) | 尺寸 L13；浮层 L13 | 未命中 |
| [production-install-prompt.tsx](../../web/src/pages/settings/production-install-prompt.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [production-pane.tsx](../../web/src/pages/settings/production-pane.tsx#L299) | 尺寸 L299；浮层 L299 | 未命中 |
| [profile-pane.tsx](../../web/src/pages/settings/profile-pane.tsx#L545) | 尺寸 L545；浮层 L542 | 未命中 |
| [prompt-preferences-pane.tsx](../../web/src/pages/settings/prompt-preferences-pane.tsx#L212) | 裁剪/定位 L212 | 有 |
| [runninghub-settings-pane.tsx](../../web/src/pages/settings/runninghub-settings-pane.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |

## web/src/pages/skills

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [index.tsx](../../web/src/pages/skills/index.tsx#L470) | 尺寸 L470；浮层 L677/873/925 | 有 |
| [skill-detail-drawer.tsx](../../web/src/pages/skills/skill-detail-drawer.tsx#L129) | 浮层 L129 | 未命中 |
| [skill-editor-drawer.tsx](../../web/src/pages/skills/skill-editor-drawer.tsx#L139) | 尺寸 L139；浮层 L135 | 有 |
| [skill-install-modal.tsx](../../web/src/pages/skills/skill-install-modal.tsx#L83) | 尺寸 L83；浮层 L80 | 有 |
| [skill-showcase-cover.tsx](../../web/src/pages/skills/skill-showcase-cover.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [skill-workbench-route.tsx](../../web/src/pages/skills/skill-workbench-route.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [index.tsx](../../web/src/pages/skills/workbench/index.tsx#L674) | 表格 L674/684/698；手势 L809/813/845 | 有 |
| [skill-code-editor.tsx](../../web/src/pages/skills/workbench/skill-code-editor.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [skill-quick-open.tsx](../../web/src/pages/skills/workbench/skill-quick-open.tsx#L45) | 浮层 L45 | 未命中 |
| [skill-workbench-explorer.tsx](../../web/src/pages/skills/workbench/skill-workbench-explorer.tsx#L263) | 浮层 L263/308；手势 L278 | 未命中 |

## web/src/pages/tasks

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [index.tsx](../../web/src/pages/tasks/index.tsx#L614) | 尺寸 L614；浮层 L568/599 | 未命中 |
| [task-detail-modal.tsx](../../web/src/pages/tasks/task-detail-modal.tsx#L49) | 浮层 L49 | 未命中 |
| [task-grid-card.tsx](../../web/src/pages/tasks/task-grid-card.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [task-group-header.tsx](../../web/src/pages/tasks/task-group-header.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [task-list-row.tsx](../../web/src/pages/tasks/task-list-row.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [task-shared.tsx](../../web/src/pages/tasks/task-shared.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [task-status-filter.tsx](../../web/src/pages/tasks/task-status-filter.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [task-video-thumbnail.tsx](../../web/src/pages/tasks/task-video-thumbnail.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |

## web/src/pages/teams

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [index.tsx](../../web/src/pages/teams/index.tsx#L102) | 浮层 L102 | 有 |
| [members.tsx](../../web/src/pages/teams/members.tsx#L135) | 浮层 L135；表格 L69/74/111（共 4 处） | 未命中 |
| [wallet.tsx](../../web/src/pages/teams/wallet.tsx#L163) | 浮层 L163；表格 L102/107/140（共 4 处） | 有 |

## web/src/pages

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [test-voice-recording.tsx](../../web/src/pages/test-voice-recording.tsx#L39) | 尺寸 L39 | 未命中 |

## web/src/pages/welcome

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [contributors-card.tsx](../../web/src/pages/welcome/contributors-card.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [index.tsx](../../web/src/pages/welcome/index.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 有 |
| [story-reel.tsx](../../web/src/pages/welcome/story-reel.tsx#L28) | 尺寸 L28/29 | 未命中 |

## web/src/pages/workbench

| 文件 | 本文件布局/交互信号（每类最多列三处） | 本文件有断点/移动状态 |
| --- | --- | --- |
| [image-workbench-page.tsx](../../web/src/pages/workbench/image-workbench-page.tsx#L1698) | 浮层 L1698；表格 L1465 | 有 |
| [image-workbench-route.tsx](../../web/src/pages/workbench/image-workbench-route.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [video-workbench-page.tsx](../../web/src/pages/workbench/video-workbench-page.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [workbench-asset-picker.tsx](../../web/src/pages/workbench/workbench-asset-picker.tsx#L1) | 未命中上述信号；核查父容器、文本换行和触控入口 | 未命中 |
| [workbench-composer.tsx](../../web/src/pages/workbench/workbench-composer.tsx#L165) | 浮层 L165 | 未命中 |
| [workbench-gallery.tsx](../../web/src/pages/workbench/workbench-gallery.tsx#L289) | 浮层 L289 | 有 |
| [workbench-scene-library.tsx](../../web/src/pages/workbench/workbench-scene-library.tsx#L65) | 浮层 L65 | 未命中 |
| [workbench-viewer.tsx](../../web/src/pages/workbench/workbench-viewer.tsx#L81) | 浮层 L81 | 未命中 |

## 信号统计

各类可重叠，不应相加为缺陷数量。

| 信号 | 涉及文件数 |
| --- | ---: |
| 本地断点/状态 | 114 |
| 浮层 | 197 |
| 尺寸 | 185 |
| 裁剪/定位 | 154 |
| 手势 | 118 |
| 悬停显隐 | 37 |
| 表格 | 52 |

## 后续记录方式

对真实页面复现的问题，在审计报告登记路由、视口、组件、复现步骤、证据与修复批次；不要把本表的正则信号直接当作缺陷。修复后补真实页面或有针对性的交互验证结果。
