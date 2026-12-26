import { expect, test } from "bun:test";

import { buildCanvasOperations } from "@/services/user-data-sync";
import type { CanvasProject } from "@/stores/canvas/use-canvas-store";

function canvas(patch: Partial<CanvasProject> = {}): CanvasProject {
    return {
        id: "canvas",
        title: "canvas",
        createdAt: "",
        updatedAt: "",
        nodes: [],
        connections: [],
        chatSessions: [],
        activeChatId: null,
        backgroundMode: "dots" as CanvasProject["backgroundMode"],
        showImageInfo: false,
        viewport: { x: 0, y: 0, k: 1 },
        previsScenes: [],
        ...patch,
    };
}

test("canvas productionDefaults changes are sent as a revision-guarded field", () => {
    const before = canvas();
    const defaults = {
        video: {
            modelSelection: { kind: "channel" as const, channelId: "channel", modelKey: "seedance-test" },
            options: { size: "9:16", durationSeconds: 6 },
        },
    };
    const after = canvas({ productionDefaults: defaults });
    expect(buildCanvasOperations(before, after)).toEqual([
        {
            type: "set_field",
            field: "productionDefaults",
            value: defaults,
            beforeValue: null,
        },
    ]);
    expect(buildCanvasOperations(after, before)).toEqual([
        {
            type: "set_field",
            field: "productionDefaults",
            value: null,
            beforeValue: defaults,
        },
    ]);
    expect(buildCanvasOperations(after, canvas({ productionDefaults: { ...defaults } }))).toEqual([]);
});
