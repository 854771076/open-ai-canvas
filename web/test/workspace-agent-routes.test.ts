import { describe, expect, test } from "bun:test";
import { workspaceApiPath } from "../src/lib/workspace-routes";

describe("团队画布个人 Agent 路由", () => {
    test("会话、审批、偏好、记忆、Worker 和技能请求保留个人路径", () => {
        for (const [method, path] of [
            ["post", "/agent/runs"],
            ["post", "/agent/runs/run/approvals/approval/decision"],
            ["get", "/agent/conversations?canvasId=canvas"],
            ["patch", "/agent/profile"],
            ["put", "/agent/memory"],
            ["get", "/agent/browser-runs"],
            ["post", "/agent/runs/run/runtime/step"],
            ["get", "/skills/added"],
        ]) {
            expect(workspaceApiPath(path, "team", method)).toBe(path);
        }
    });

    test("画布和生成任务仍走团队路径", () => {
        expect(workspaceApiPath("/canvas-projects/canvas", "team")).toBe("/teams/team/workspace/canvas-projects/canvas");
        expect(workspaceApiPath("/tasks", "team", "post")).toBe("/teams/team/workspace/tasks");
        expect(() => workspaceApiPath("/admin/users", "team")).toThrow();
    });
});
