export type SettingsSection = "profile" | "channels" | "models" | "preferences" | "prompts" | "storage" | "production";

// 独立确认页面不应被模型配置引导或悬浮 Agent 入口遮挡。
export function isProductionConsentPage(pathname: string, search: string) {
    const params = new URLSearchParams(search);
    return pathname === "/settings" && params.get("section") === "production" && (params.get("authorize") === "1" || Boolean(params.get("mediaSource")));
}

export function settingsPath(section?: SettingsSection, continueCreation = false) {
    const params = new URLSearchParams({ section: section ?? (continueCreation ? "channels" : "profile") });
    if (continueCreation) params.set("continue", "1");
    return `/settings?${params.toString()}`;
}

/**
 * 画布深层组件没有路由上下文出口时统一跳转到正式设置页，避免重新引入全局配置弹窗。
 */
export function navigateToSettings(options?: { section?: SettingsSection; continueCreation?: boolean }) {
    const to = settingsPath(options?.section, options?.continueCreation);
    const event = new CustomEvent<{ to: string }>("workspace:navigate", { detail: { to }, cancelable: true });
    if (window.dispatchEvent(event)) window.location.assign(to);
}
