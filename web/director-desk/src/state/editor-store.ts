import { create } from "zustand";
import type { Joint, Project } from "@director/core/model.ts";
import { createStarterProject } from "./starter-project.ts";
import type { WorldModelingRequest } from "@director/core/world/modeling.ts";
import type { BlockingSelection } from "@director/core/blocking.ts";

/**
 * What the viewport shows: the stage alone, the stage with a floating camera monitor
 * (`pip`), or the camera alone. `分屏` used to be a fourth layout, but a 50/50 split made
 * both halves too small to judge; the resizable monitor covers the same need without
 * taking the stage over.
 */
export type ViewMode = "stage" | "pip" | "split" | "shot";

export type SidebarTab = "scene" | "layouts" | "assets" | "cameras" | "moves" | "shots";

export type InspectorTab = "base" | "camera" | "light" | "actions" | "pose" | "path" | "environment" | "spatial" | "keys" | "blocking";

export type TransformMode = "select" | "translate" | "rotate" | "scale";

/**
 * The editor keeps one mutable project object (history snapshots it) and a handful of
 * UI-only fields. `revision` is the render signal: anything that mutates the project in
 * place bumps it, so React panels can stay cheap while the domain model stays imperative.
 */
export interface EditorState {
    layoutExtraction: string | null;
    selectedCameraUpKey: { entityId: string; id: string } | null;
    blockingMode: "marker" | "path" | null;
    blockingSelection: BlockingSelection | null;
    worldModeling: (WorldModelingRequest & { token: string }) | null;
    hostAgentAvailable: boolean;
    hostAgentOpen: boolean;
    hostAgentReason: string;
    hostSaveMessage: string;
    hostSavePhase: "loading" | "saving" | "saved" | "error";
    hostSaveRevision: number;
    project: Project;
    selected: string;
    time: number;
    playing: boolean;
    loop: boolean;
    view: ViewMode;
    preview: string;
    inspectorTab: InspectorTab;
    sidebarTab: SidebarTab;
    query: string;
    assetFilter: string;
    transformMode: TransformMode;
    /** Entity whose path is being drawn, if any. */
    pathDraft: string | null;
    pathDrawMode: "points" | "freehand";
    pathSurfaceMode: "surface" | "ground";
    pathDrawDuration: number;
    selectedPoint: number;
    /** Action clip selected in the inspector/timeline. */
    selectedClipId: string | null;
    skeletalSelection: { entityId: string; boneId: string; keyId?: string } | null;
    worldMotionSelection: { entityId: string; id: string } | null;
    worldTravelSelection: { entityId: string; id: string } | null;
    /** 删除片段后保持时间线语境，直到用户重新明确选择对象，避免连续 Delete 改删人物。 */
    timelineDeleteGuard: boolean;
    /** Motion-path section selected on the timeline. */
    selectedPathSection: { entityId: string; index: number } | null;
    /** Joint being edited in the pose panel, '' when none. */
    selectedJoint: Joint | "";
    revision: number;
    dirty: boolean;
    busy: boolean;
    status: string;
    engineReady: boolean;
    gridVisible: boolean;
    patch: (partial: EditorPatch) => void;
}

export type EditorPatch = Partial<Omit<EditorState, "patch">>;

const starter = createStarterProject();

export const useEditorStore = create<EditorState>()((set) => ({
    selectedCameraUpKey: null,
    layoutExtraction: null,
    blockingMode: null,
    blockingSelection: null,
    worldModeling: null,
    hostAgentAvailable: false,
    hostAgentOpen: false,
    hostAgentReason: "当前编辑器未绑定画布 Agent",
    hostSaveMessage: "正在载入画布工程…",
    hostSavePhase: "loading",
    hostSaveRevision: -1,
    project: starter,
    selected: starter.entities.find((entity) => entity.kind === "actor")?.id ?? starter.entities[0]?.id ?? "",
    time: 0,
    playing: false,
    loop: false,
    view: "stage",
    preview: "program",
    inspectorTab: "base",
    sidebarTab: "scene",
    query: "",
    assetFilter: "全部",
    transformMode: "translate",
    pathDraft: null,
    pathDrawMode: "points",
    pathSurfaceMode: "surface",
    pathDrawDuration: 5,
    selectedPoint: -1,
    selectedClipId: null,
    skeletalSelection: null,
    worldMotionSelection: null,
    worldTravelSelection: null,
    timelineDeleteGuard: false,
    selectedPathSection: null,
    selectedJoint: "",
    revision: 0,
    dirty: false,
    busy: false,
    status: "",
    engineReady: false,
    gridVisible: true,
    patch: (partial) =>
        set((state) => ({
            ...(partial.pathDraft || partial.blockingMode || partial.busy || partial.view === "shot" || (partial.transformMode && partial.transformMode !== "select") ? { layoutExtraction: null } : {}),
            ...(Object.hasOwn(partial, "selected") ? { timelineDeleteGuard: false } : {}),
            ...((Object.hasOwn(partial, "selected") && partial.selected !== state.selected) || (partial.project && partial.project !== state.project)
                ? { layoutExtraction: null, blockingMode: null, blockingSelection: null, selectedCameraUpKey: null, skeletalSelection: null, worldMotionSelection: null, worldTravelSelection: null }
                : {}),
            ...(partial.inspectorTab && partial.inspectorTab !== "camera" ? { selectedCameraUpKey: null } : {}),
            ...(partial.inspectorTab && partial.inspectorTab !== "actions" ? { worldTravelSelection: null } : {}),
            ...(partial.project && partial.project !== state.project && (state.selectedCameraUpKey || state.worldTravelSelection) ? { timelineDeleteGuard: true } : {}),
            ...partial,
        })),
}));

export const patchEditor = (partial: EditorPatch) => useEditorStore.getState().patch(partial);
