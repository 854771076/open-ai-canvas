import { DeleteOutlined } from "@ant-design/icons";
import { App } from "antd";
import { useEffect, useMemo, useState } from "react";
import { InspectorPanel } from "@director/features/inspector/inspector-panel.tsx";
import { useTranslation } from "@director/shared/i18n/use-translation.ts";
import { hasBlockingLayer, shouldIgnoreShortcut, isTypingTarget } from "@director/shared/lib/keyboard.ts";
import { notify } from "@director/shared/ui/feedback.ts";
import { SceneRail, SceneSidebar } from "@director/features/sidebar/scene-sidebar.tsx";
import { StageViewport } from "@director/features/stage/stage-viewport.tsx";
import { TimelinePanel } from "@director/features/timeline/timeline-panel.tsx";
import { TopBar } from "@director/features/top-bar/top-bar.tsx";
import { PanelResize } from "@director/features/shell/panel-resize.tsx";
import { editorPreferences } from "@director/core/editor/preferences.ts";
import { session } from "@director/state/editor-session.ts";
import { useEditorStore } from "@director/state/editor-store.ts";
import { usePreferences } from "@director/state/use-preferences.ts";
import "./editor-page.css";
import { WorldModelingDialog } from "@director/features/modeling/world-modeling-dialog.tsx";

/**
 * 删除动作只消费时间线选择；过期片段也保留删除语境，不能降级为删除整个人物。
 */
function deleteSelectedClip(onDeleted: () => void): boolean {
    const { selected, selectedClipId } = useEditorStore.getState();
    if (!selectedClipId) return false;
    const entity = session.project.entities.find((item) => item.id === selected);
    if (!entity || !entity.clips.some((clip) => clip.id === selectedClipId)) {
        session.selectClip(null);
        useEditorStore.getState().patch({ timelineDeleteGuard: true });
        return false;
    }
    if (entity.locked) return false;
    session.removeClip(selectedClipId);
    onDeleted();
    return true;
}

/** Below this width the side panels become overlay drawers instead of grid columns. */
const NARROW_QUERY = "(max-width: 860px)";

function useNarrowLayout(): boolean {
    const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW_QUERY).matches);
    useEffect(() => {
        const query = window.matchMedia(NARROW_QUERY);
        const onChange = (event: MediaQueryListEvent) => setNarrow(event.matches);
        query.addEventListener("change", onChange);
        return () => query.removeEventListener("change", onChange);
    }, []);
    return narrow;
}

export function EditorPage() {
    const t = useTranslation();
    const { modal } = App.useApp();
    const preferences = usePreferences();
    const narrow = useNarrowLayout();
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [inspectorOpen, setInspectorOpen] = useState(() => !window.matchMedia(NARROW_QUERY).matches);
    // Drawers start closed; leaving the narrow range restores the docked inspector.
    useEffect(() => {
        if (narrow) {
            setSidebarOpen(false);
            setInspectorOpen(false);
        } else {
            setInspectorOpen(true);
        }
    }, [narrow]);
    /**
     * One frame loop for the whole editor: advance playback, let the engine draw, then
     * publish the playhead at ~20 Hz so React is not re-rendered on every frame.
     */
    useEffect(() => {
        let previous = performance.now();
        let request = 0;
        const tick = (now: number) => {
            const delta = Math.min((now - previous) / 1000, 0.1);
            previous = now;
            session.frame(delta, now);
            request = requestAnimationFrame(tick);
        };
        request = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(request);
    }, []);

    // Panel geometry lives in preferences so it survives a reload; the shell reads it as
    // CSS variables and falls back to the responsive defaults when a value is null.
    // Fit small track lists, but keep the stage dominant when property groups expand.
    // CSS viewport units also keep this limit responsive when the host iframe resizes.
    const [autoTimelineHeight, setAutoTimelineHeight] = useState<number | null>(null);
    const shellStyle = useMemo(() => {
        const style: Record<string, string> = {};
        if (preferences.sidebarWidth !== null) style["--sidebar-width"] = `${preferences.sidebarWidth}px`;
        if (preferences.inspectorWidth !== null) style["--inspector-width"] = `${preferences.inspectorWidth}px`;
        if (preferences.timelineHeight !== null) style["--timeline-height"] = `${preferences.timelineHeight}px`;
        else if (autoTimelineHeight !== null) {
            style["--timeline-height"] = `min(${Math.max(180, autoTimelineHeight + 2)}px, clamp(180px, 30vh, 320px))`;
        }
        return style as React.CSSProperties;
    }, [preferences.sidebarWidth, preferences.inspectorWidth, preferences.timelineHeight, autoTimelineHeight]);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape" && useEditorStore.getState().layoutExtraction && !isTypingTarget(event.target) && !hasBlockingLayer()) {
                event.preventDefault();
                useEditorStore.getState().patch({ layoutExtraction: null });
                return;
            }
            // A path draft is a modal-ish interaction: Enter/Esc finish or cancel it even when a
            // toolbar button still holds focus from the click that started the draft.
            const drafting = useEditorStore.getState().pathDraft !== null;
            if (drafting && (event.key === "Enter" || event.key === "Escape") && !isTypingTarget(event.target)) {
                event.preventDefault();
                if (event.key === "Enter") session.finishPath();
                else session.cancelPath();
                return;
            }
            const deleteKey = event.key === "Delete" || event.key === "Backspace";
            const { selectedClipId, selectedPathSection, timelineDeleteGuard, blockingSelection, selectedCameraUpKey, worldTravelSelection } = useEditorStore.getState();
            const focusedWidget = event.target instanceof Element && event.target.closest('[role="slider"], [role="combobox"], [role="listbox"], [role="option"]');
            if (deleteKey && worldTravelSelection && !isTypingTarget(event.target) && !hasBlockingLayer() && !focusedWidget) {
                event.preventDefault();
                session.removeSelectedWorldTravel();
                return;
            }
            if (deleteKey && selectedCameraUpKey && !isTypingTarget(event.target) && !hasBlockingLayer() && !focusedWidget) {
                event.preventDefault();
                session.removeSelectedCameraUpKey();
                return;
            }
            if (deleteKey && blockingSelection && !isTypingTarget(event.target) && !hasBlockingLayer() && !focusedWidget) {
                event.preventDefault();
                session.editBlocking({ type: blockingSelection.kind === "marker" ? "marker_remove" : "path_remove", id: blockingSelection.id });
                return;
            }
            if (deleteKey && (selectedClipId || selectedPathSection || timelineDeleteGuard) && !isTypingTarget(event.target) && !hasBlockingLayer() && !focusedWidget) {
                event.preventDefault();
                if (selectedClipId) deleteSelectedClip(() => notify(t("已删除动作片段，可用撤销恢复")));
                else if (session.removeSelectedPathSection()) notify(t("已删除路径片段，可用撤销恢复"));
                return;
            }
            // 活跃的时间线手势先处理取消；片段按钮持有焦点不能挡住Esc。
            if (event.key === "Escape" && session.timelineDragging && !isTypingTarget(event.target) && !hasBlockingLayer()) {
                event.preventDefault();
                session.cancelTimelineDrag();
                return;
            }
            // Typing, open dialogs/menus and focused buttons or sliders own the keyboard first.
            if (shouldIgnoreShortcut(event)) return;
            if (event.metaKey || event.ctrlKey) {
                const key = event.key.toLowerCase();
                if (key === "z") {
                    event.preventDefault();
                    if (event.shiftKey) session.redo();
                    else session.undo();
                    return;
                }
                if (key === "b") {
                    event.preventDefault();
                    session.splitSelectedClip();
                    return;
                }
                if (key === "d") {
                    event.preventDefault();
                    session.duplicateSelected();
                }
                return;
            }
            if (event.altKey) return;
            if (event.key === "/") {
                const search = document.querySelector<HTMLInputElement>("#scene-search");
                if (search) {
                    event.preventDefault();
                    setSidebarOpen(true);
                    if (narrow) setInspectorOpen(false);
                    requestAnimationFrame(() => search.focus());
                    return;
                }
            }
            if (event.code === "Space") {
                event.preventDefault();
                session.togglePlay();
                return;
            }
            if (event.key === "1") session.setTransformMode("select");
            if (event.key === "2") session.setTransformMode("translate");
            if (event.key === "3") session.setTransformMode("rotate");
            if (event.key === "4") session.setTransformMode("scale");
            const canvasFocused = document.activeElement instanceof HTMLCanvasElement;
            if ((event.key === "f" || event.key === "F") && !canvasFocused) session.focusSelected();
            if (event.key === "Delete" || event.key === "Backspace") {
                const entity = session.current();
                if (!entity) return;
                event.preventDefault();
                modal.confirm({
                    className: "delete-confirm",
                    icon: <DeleteOutlined />,
                    centered: true,
                    width: 400,
                    title: `${t("删除对象")}「${entity.name}」`,
                    content: t("删除后可用撤销恢复。"),
                    okText: t("删除"),
                    okButtonProps: { danger: true },
                    cancelText: t("取消"),
                    onOk: () => {
                        session.deleteSelected();
                    },
                });
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [modal, t, narrow]);

    const toggleSidebar = () => {
        const next = !sidebarOpen;
        setSidebarOpen(next);
        if (narrow && next) setInspectorOpen(false);
    };
    const toggleInspector = () => {
        const next = !inspectorOpen;
        setInspectorOpen(next);
        if (narrow && next) setSidebarOpen(false);
    };

    return (
        <div
            className={`editor ${narrow ? "editor--narrow" : ""} ${sidebarOpen ? "editor--sidebar-open" : "editor--sidebar-closed"} ${inspectorOpen ? "" : "editor--inspector-closed"} ${preferences.timelineVisible ? "" : "editor--timeline-closed"}`}
            style={shellStyle}
        >
            <TopBar sidebarOpen={sidebarOpen} onToggleSidebar={toggleSidebar} inspectorOpen={inspectorOpen} onToggleInspector={toggleInspector} />
            <WorldModelingDialog />
            <SceneRail
                open={sidebarOpen}
                onSelect={(tab) => {
                    const sameTab = useEditorStore.getState().sidebarTab === tab;
                    useEditorStore.getState().patch({ sidebarTab: tab });
                    const next = !sameTab || !sidebarOpen;
                    setSidebarOpen(next);
                    if (narrow && next) setInspectorOpen(false);
                }}
            />
            <div className="editor__body">
                <SceneSidebar
                    onInspect={() => {
                        setInspectorOpen(true);
                        if (narrow) setSidebarOpen(false);
                    }}
                    resize={<PanelResize side="right" preferenceKey="sidebarWidth" label={t("左侧资源栏宽度")} min={240} max={520} />}
                />
                <StageViewport
                    onOpenInspector={() => {
                        setInspectorOpen(true);
                        if (narrow) setSidebarOpen(false);
                    }}
                />
                <InspectorPanel onHide={() => setInspectorOpen(false)} resize={<PanelResize side="left" preferenceKey="inspectorWidth" label={t("右侧属性栏宽度")} min={240} max={560} invert />} />
            </div>
            {narrow && (sidebarOpen || inspectorOpen) && (
                <button
                    type="button"
                    className="editor__scrim"
                    aria-label={t("关闭面板")}
                    onClick={() => {
                        setSidebarOpen(false);
                        setInspectorOpen(false);
                    }}
                />
            )}
            <TimelinePanel onHeightChange={(height) => editorPreferences.set("timelineHeight", height)} onHeightReset={() => editorPreferences.set("timelineHeight", null)} onNaturalHeight={setAutoTimelineHeight} />
        </div>
    );
}
