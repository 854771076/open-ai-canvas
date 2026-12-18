import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Theme variables first: global.css reads them, and the theme module sets
// `data-editor-theme` on <html> as a side effect of being imported.
import "@director/shared/styles/theme.css";
import "@director/shared/styles/global.css";
import { session } from "@director/state/editor-session.ts";
import { useEditorStore } from "@director/state/editor-store.ts";
import { App } from "./App.tsx";
import { initializeEditorTheme } from "@director/core/editor/theme-state.ts";
import { initializeHostBridge } from "./host-bridge.ts";

initializeEditorTheme();

const container = document.getElementById("root");
if (!container) throw new Error("缺少 #root 挂载点");

if (import.meta.env.DEV) {
    // Debug handle for the smoke script and the browser console; never part of a release build.
    Object.assign(window, { __editorDebug: { session, store: useEditorStore } });
}

createRoot(container).render(
    <StrictMode>
        <App />
    </StrictMode>,
);
initializeHostBridge();
