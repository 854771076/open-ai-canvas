import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { session } from "@director/state/editor-session.ts";
import { useEditorStore, type EditorState } from "@director/state/editor-store.ts";
import { inspectorTabsFor } from "@director/state/inspector-tabs.ts";
import { InspectorNavigation, type InspectorLocation } from "@director/state/inspector-navigation.ts";

function location(state: EditorState): InspectorLocation {
    const entity = state.project.entities.find((entity) => entity.id === state.selected);
    const tabs = inspectorTabsFor(entity);
    return { entityId: entity?.id ?? "", tab: tabs.includes(state.inspectorTab) ? state.inspectorTab : tabs[0], scrollTop: 0 };
}
const scope = () => {
    const context = session.history.context;
    return `${context.sessionId}:${context.sceneId}`;
};

export function useInspectorNavigation() {
    const bodyRef = useRef<HTMLDivElement>(null);
    const history = useRef(new InspectorNavigation());
    const restoring = useRef(false);
    const pendingScroll = useRef<number | null>(null);
    const selected = useEditorStore((state) => state.selected);
    const tab = useEditorStore((state) => state.inspectorTab);
    const [canBack, setCanBack] = useState(false);
    useEffect(() => {
        let currentScope = scope();
        let queued = false;
        let disposed = false;
        let previousScrollTop = 0;
        history.current.visit(currentScope, location(useEditorStore.getState()));
        setCanBack(history.current.canBack);
        const unsubscribe = useEditorStore.subscribe((state, previous) => {
            if (restoring.current) return;
            const nextScope = scope();
            if (nextScope === currentScope && state.selected === previous.selected && state.inspectorTab === previous.inspectorTab && state.project === previous.project) return;
            if (queued) return;
            queued = true;
            previousScrollTop = bodyRef.current?.scrollTop ?? 0;
            // 一次进入调度等页面会先清选择再换页签，只记录最终位置，避免返回到用户未见过的中间页。
            queueMicrotask(() => {
                queued = false;
                if (disposed) return;
                currentScope = scope();
                history.current.visit(currentScope, location(useEditorStore.getState()), previousScrollTop);
                setCanBack(history.current.canBack);
            });
        });
        return () => {
            disposed = true;
            unsubscribe();
        };
    }, []);
    useLayoutEffect(() => {
        if (pendingScroll.current === null || !bodyRef.current) return;
        bodyRef.current.scrollTop = pendingScroll.current;
        pendingScroll.current = null;
    }, [selected, tab]);
    const back = () => {
        const state = useEditorStore.getState();
        const previous = history.current.back((entry) => !entry.entityId || state.project.entities.some((entity) => entity.id === entry.entityId && inspectorTabsFor(entity).includes(entry.tab)));
        pendingScroll.current = previous.scrollTop;
        restoring.current = true;
        try {
            if (previous.entityId) session.selectEntity(previous.entityId);
            else session.selectScene();
            session.setInspectorTab(previous.tab);
        } finally {
            restoring.current = false;
        }
        setCanBack(history.current.canBack);
    };
    return { bodyRef, back, canBack };
}
