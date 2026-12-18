import { expect, test } from "bun:test";
import { demoProject } from "../director-desk/src/core/model.ts";
import { applyBatchEdits } from "../director-desk/src/state/batch-edits.ts";

test("矩形房间南北墙按 X 跨度接受洞口，东西墙按内缩后的 Z 跨度校验", () => {
    const project = demoProject();
    const room = { operation: "add_room" as const, minX: 0, maxX: 10, minZ: 0, maxZ: 3, thickness: 0.2 };
    expect(() => applyBatchEdits(project, [{ ...room, openings: [{ side: "north", width: 8, offset: 0.5 }] }])).not.toThrow();
    const wall = project.entities.find((entity) => entity.name.endsWith("北墙"))!;
    expect(wall.assetParameters).toMatchObject({ width: 10, openingWidth: 8, openingOffset: 0.5 });
    expect(() => applyBatchEdits(demoProject(), [{ ...room, openings: [{ side: "east", width: 2.9 }] }])).toThrow("墙面长度");
    expect(() => applyBatchEdits(demoProject(), [{ ...room, openings: [{ side: "west", width: 1, offset: 1 }] }])).toThrow("超出墙面范围");
    expect(() => applyBatchEdits(demoProject(), [{ ...room, openings: [{ side: "west", width: 1, offset: 0.9 }] }])).not.toThrow();
});
