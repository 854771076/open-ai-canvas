import type { WorldModelingRequest } from "@director/core/world/modeling.ts";
import { session } from "./editor-session.ts";
import { useEditorStore } from "./editor-store.ts";

export function openWorldModeling(request: WorldModelingRequest): void {
    const state = useEditorStore.getState();
    if (state.busy || state.pathDraft || session.history.pending || state.worldModeling) return;
    state.patch({ playing: false, worldModeling: { ...request, token: crypto.randomUUID() } });
}
