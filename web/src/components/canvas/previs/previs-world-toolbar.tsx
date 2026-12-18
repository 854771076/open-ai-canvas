import { Bot, Camera, Clapperboard, Keyboard, Layers, LayoutGrid, Route, type LucideIcon } from "lucide-react";
import { releasePrevisFocusAfterPointer } from "@/lib/canvas/previs/previs-shortcuts";

export type PrevisDirectorPanel = "scene" | "assets" | "cameras" | "moves" | "shots";
export type PrevisAgentControls = { open: boolean; dockWidth: number; onToggle?: () => void; unavailableReason?: string };

const PANELS: Array<{ id: PrevisDirectorPanel; label: string; icon: LucideIcon }> = [
    { id: "scene", label: "场景", icon: Layers },
    { id: "assets", label: "资产", icon: LayoutGrid },
    { id: "cameras", label: "机位", icon: Camera },
    { id: "moves", label: "运镜", icon: Route },
    { id: "shots", label: "镜头", icon: Clapperboard },
];

/** 主导航只切换面板，生成和导出留在明确的提交入口。 */
export function PrevisWorldToolbar({
    panel,
    expanded,
    shortcutsOpen,
    onSelect,
    onToggleShortcuts,
    agent,
}: {
    panel: PrevisDirectorPanel;
    expanded: boolean;
    shortcutsOpen: boolean;
    onSelect: (panel: PrevisDirectorPanel) => void;
    onToggleShortcuts: () => void;
    agent?: PrevisAgentControls;
}) {
    return (
        <nav className="pv-world-toolbar" aria-label="世界引擎工具" data-canvas-no-zoom>
            <div className="pv-world-toolbar__group">
                {PANELS.map(({ id, label, icon: Icon }) => (
                    <button
                        key={id}
                        type="button"
                        className={`pv-world-toolbar__item ${panel === id && expanded ? "is-active" : ""}`}
                        aria-pressed={panel === id && expanded}
                        aria-expanded={panel === id && expanded}
                        aria-controls="previs-director-panel"
                        data-director-panel={id}
                        onClick={(event) => {
                            onSelect(id);
                            releasePrevisFocusAfterPointer(event);
                        }}
                    >
                        <Icon className="size-[18px]" aria-hidden />
                        <span>{label}</span>
                    </button>
                ))}
            </div>
            <div className="pv-world-toolbar__group pv-world-toolbar__group--footer">
                <button
                    type="button"
                    className={`pv-world-toolbar__item ${agent?.open ? "is-active" : ""}`}
                    aria-label={agent?.open ? "收起 Agent" : "打开 Agent"}
                    aria-pressed={Boolean(agent?.open)}
                    disabled={!agent?.onToggle}
                    title={agent?.unavailableReason || "打开当前画布的 Agent，继续编辑世界引擎场景"}
                    onClick={(event) => {
                        agent?.onToggle?.();
                        releasePrevisFocusAfterPointer(event);
                    }}
                >
                    <Bot className="size-4" aria-hidden />
                    <span>Agent</span>
                </button>
                <button type="button" className={`pv-world-toolbar__item is-compact ${shortcutsOpen ? "is-active" : ""}`} aria-label="快捷键" aria-pressed={shortcutsOpen} onClick={onToggleShortcuts}>
                    <Keyboard className="size-4" aria-hidden />
                </button>
            </div>
        </nav>
    );
}
