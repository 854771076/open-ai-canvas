import type { AgentRun } from "@/services/api/agent";
import { cloudAgentConversationServerId, type CloudAgentConversation } from "@/services/cloud-agent-conversations";

export function cloudAgentRunIsActive(run: AgentRun | null | undefined) {
    return Boolean(run?.cleanupPending || (run && ["queued", "running", "waiting_approval", "waiting_user"].includes(run.status)));
}

export function canvasCloudAgentConversation(conversations: CloudAgentConversation[], canvasId: string, leaseRunId?: string) {
    if (!canvasId) return undefined;
    const matching = conversations.filter((item) => !item.cloudMissing && cloudAgentConversationServerId(item) && (item.run?.canvasId === canvasId || item.runs?.some((run) => run.canvasId === canvasId)));
    return matching.find((item) => item.run?.id === leaseRunId) || matching.find((item) => cloudAgentRunIsActive(item.run)) || [...matching].sort((a, b) => (b.run?.updatedAt || b.updatedAt).localeCompare(a.run?.updatedAt || a.updatedAt))[0];
}

export function cloudAgentFollowDecision(input: { current: CloudAgentConversation; candidate: CloudAgentConversation | undefined; blocked: boolean }): "none" | "current" | "offer" {
    const { current, candidate, blocked } = input;
    if (!candidate || candidate.cloudMissing || current.cloudMissing) return "none";
    const identity = cloudAgentConversationServerId(current);
    if (current.id === candidate.id || (identity && identity === cloudAgentConversationServerId(candidate))) return blocked ? "none" : "current";
    // 云端目录只提供接续入口，不能替用户选择另一段上下文。
    return "offer";
}
