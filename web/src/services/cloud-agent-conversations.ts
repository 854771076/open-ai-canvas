import { localForageStorageForScope } from "@/lib/localforage-storage";
import { markdownPlainText } from "@/lib/markdown-plain-text";
import { getActiveUserScope } from "@/lib/user-scope";
import type { AgentPermissionMode, AgentRun } from "@/services/api/agent";
import { isAgentPageContext, type AgentRequestTarget } from "@/lib/agent-page-context";

export type CloudAgentMessagePresentation = {
    displayText?: string;
    canvasReferenceNodeId?: string;
};

export type CloudAgentDraftPrefill = CloudAgentMessagePresentation & {
    text: string;
    target: AgentRequestTarget;
    requiresVision?: boolean;
};

export type CloudAgentConversationMessage = {
    id: string;
    role: "user" | "assistant" | "system" | "tool" | "error";
    title?: string;
    text: string;
    streaming?: boolean;
    reasoning?: boolean;
    planItems?: Array<{ id: string; title: string; status: "pending" | "doing" | "done" }>;
    planTerminal?: boolean;
    question?: { question: string; options: Array<{ label: string; detail?: string }>; allowFreeform?: boolean };
    meta?: string;
    detail?: unknown;
    attachments?: Array<{ id: string; name: string; url: string }>;
    interjection?: CloudAgentInterjectionState;
};

/**
 * 插话气泡状态。sending：请求还没返回（只在内存里，不写入本机快照）；
 * requeued：未送达后已转为下一轮（重新进入队列），不再提供转发入口。
 */
export type CloudAgentInterjectionState = "sending" | "sent" | "delivered" | "undelivered" | "withdrawn" | "requeued";

export type CloudAgentConversation = {
    id: string;
    serverConversationId?: string;
    cloudMissing?: true;
    runs?: AgentRun[];
    lastEventSeq?: number;
    /** 未发送草稿和主动选中的会话只属于本机，不由云端覆盖。 */
    draft?: string;
    /** 页面讨论的完整要求与原目标，随本机草稿保存，刷新不能改投当前页。 */
    draftPrefill?: CloudAgentDraftPrefill;
    localNewCanvasId?: string;
    localSelectedCanvasId?: string;
    /** 在忙碌画布上另开的聊天不随租约释放自动绑定画布。 */
    standalone?: boolean;
    title: string;
    messages: CloudAgentConversationMessage[];
    run: AgentRun | null;
    model?: string;
    permissionMode: AgentPermissionMode;
    skillIds?: string[];
    createdAt: string;
    updatedAt: string;
};

type CloudAgentConversationDocument = {
    version: 1;
    activeId: string | null;
    conversations: CloudAgentConversation[];
};

export type CloudAgentPendingSubmission = CloudAgentMessagePresentation & {
    fingerprint: string;
    key: string;
    request?: import("@/services/api/agent").CreateAgentRunInput;
    parentRunId?: string;
    messageId?: string;
};

const CLOUD_AGENT_CONVERSATIONS_KEY = "cloud-agent-conversations-v2";

const conversationPrefix = `${CLOUD_AGENT_CONVERSATIONS_KEY}:conversation:`;
const conversationKey = (id: string) => conversationPrefix + encodeURIComponent(id);
const tabDraftKey = (scope: string, id: string) => `${CLOUD_AGENT_CONVERSATIONS_KEY}:${encodeURIComponent(scope)}:draft:${encodeURIComponent(id)}`;

export async function loadCloudAgentConversations(scope = getActiveUserScope()): Promise<CloudAgentConversationDocument> {
    await documentWrites.get(scope);
    const storage = localForageStorageForScope(scope);
    const allKeys = new Set(await storage.keys(`${CLOUD_AGENT_CONVERSATIONS_KEY}:`));
    const keys = [...allKeys].filter((key) => key.startsWith(conversationPrefix));
    // 待确认请求和队列由本地会话 ID 索引。拆分旧整份快照时保留这些入口，
    // 只有全部写入成功才移除旧快照，重试时不覆盖已经更新的会话。
    const snapshotKey = `${CLOUD_AGENT_CONVERSATIONS_KEY}:global`;
    const snapshot = await storage.getItem(snapshotKey);
    let initialId: string | null = null;
    if (snapshot) {
        const document: unknown = JSON.parse(snapshot);
        if (!isConversationDocument(document)) throw new Error("Agent 对话历史格式无效");
        initialId = document.activeId;
        for (const item of document.conversations) {
            const key = conversationKey(item.id);
            if (keys.includes(key)) continue;
            await storage.setItem(key, JSON.stringify(item));
            keys.push(key);
        }
        await storage.removeItem(snapshotKey);
    }
    const rows = await Promise.all(
        keys.map(async (key) => {
            const value = await storage.getItem(key);
            if (!value) return [];
            const row = JSON.parse(value);
            if (!row || conversationKey(row.id) !== key) throw new Error("Agent 对话历史标识无效");
            return [row];
        }),
    );
    const parsed: unknown = { version: 1, activeId: initialId, conversations: rows.flat() };
    if (!isConversationDocument(parsed)) throw new Error("Agent 对话历史格式无效");
    parsed.conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    // 同账号多个标签共享历史，但刷新优先恢复本标签选中的对话。
    try {
        const selected = sessionStorage.getItem(`${CLOUD_AGENT_CONVERSATIONS_KEY}:${scope}:selected`);
        if (selected && parsed.conversations.some((item) => item.id === selected)) parsed.activeId = selected;
        for (const item of parsed.conversations) {
            const saved = sessionStorage.getItem(tabDraftKey(scope, item.id));
            if (!saved) continue;
            try {
                const value = JSON.parse(saved);
                if (typeof value?.draft !== "string" || (value.draftPrefill !== undefined && !isDraftPrefill(value.draftPrefill))) continue;
                item.draft = value.draft;
                item.draftPrefill = value.draftPrefill;
            } catch {
                // 单条草稿损坏不影响其他对话的恢复。
            }
        }
        // 其他标签的未发送草稿在这里看似空白，不能选中后当作空对话清理。
        // 排队和提交结果未知的入口仍需跨标签可见。
        parsed.conversations = parsed.conversations.filter((item) => item.id === parsed.activeId || item.run || item.messages.length || item.draft || allKeys.has(pendingStorageKey(item.id)) || allKeys.has(outboxStorageKey(item.id)));
    } catch {
        // 禁用会话存储时仍能使用本机历史。
    }
    return parsed;
}

const documentWrites = new Map<string, Promise<unknown>>();
async function writeConversation(scope: string, operation: () => unknown) {
    const write = (documentWrites.get(scope) || Promise.resolve()).catch(() => undefined).then(operation);
    documentWrites.set(scope, write);
    try {
        await write;
    } finally {
        if (documentWrites.get(scope) === write) documentWrites.delete(scope);
    }
}

export function removeCachedAgentConversation(id: string, scope: string) {
    try {
        sessionStorage.removeItem(tabDraftKey(scope, id));
    } catch {
        // 禁用标签页存储时仍需清除共享历史。
    }
    return writeConversation(scope, () => localForageStorageForScope(scope).removeItem(conversationKey(id)));
}

export async function saveCloudAgentConversations(activeId: string | null, conversations: CloudAgentConversation[], scope = getActiveUserScope()) {
    // 其他对话来自本标签页的旧快照，不能覆盖别的标签页刚写入的草稿。
    const conversation = conversations.find((item) => item.id === activeId);
    if (!conversation) return;
    // 同一对话可同时在多个标签编辑。预填目标必须和文字一起恢复，不能跟随共享快照覆盖其他标签。
    const { draft, draftPrefill, ...shared } = conversation;
    let draftFailed = false;
    try {
        const draftKey = tabDraftKey(scope, conversation.id);
        if (draft) sessionStorage.setItem(draftKey, JSON.stringify({ draft, draftPrefill }));
        else sessionStorage.removeItem(draftKey);
    } catch {
        draftFailed = Boolean(draft);
    }
    try {
        const key = `${CLOUD_AGENT_CONVERSATIONS_KEY}:${scope}:selected`;
        if (activeId) sessionStorage.setItem(key, activeId);
        else sessionStorage.removeItem(key);
    } catch {
        // 标签页偏好写入失败不应阻止持久化消息和待确认提交。
    }
    // 流式标记只属于内存中的观察状态。若网络在最后一个 delta 后断开，
    // 也不能让下次恢复把思考卡片误判为仍在实时展开。
    // 发送中的插话气泡同理：结果未知，刷新后由事件回放补回已被接收的那条，原文仍在本机队列里。
    const persisted = {
        ...shared,
        messages: conversation.messages.filter((message) => message.interjection !== "sending").map((message) => ({ ...message, streaming: false })),
    };
    await writeConversation(scope, () => localForageStorageForScope(scope).setItem(conversationKey(conversation.id), JSON.stringify(persisted)));
    if (draftFailed) throw new Error("当前标签页无法保存草稿，请勿刷新页面");
}

// Keep the retry key outside the chat snapshot. If the response is lost, a
// page refresh can safely repeat the same request without creating another
// billed Agent turn.
export async function loadCloudAgentPendingSubmission(conversationId: string, scope = getActiveUserScope()) {
    if (!conversationId) return null;
    const value = await localForageStorageForScope(scope).getItem(pendingStorageKey(conversationId));
    if (value === null || value === undefined) return null;
    // A corrupt recovery record is not proof that the previous POST never ran.
    // Fail closed rather than discarding its identity and risking another charge.
    try {
        const parsed = JSON.parse(value) as Partial<CloudAgentPendingSubmission> | null;
        if (!parsed || typeof parsed.fingerprint !== "string" || typeof parsed.key !== "string" || parsed.key.length < 8) throw new Error("invalid identity");
        if (parsed.request !== undefined && (!parsed.request || parsed.request.idempotencyKey !== parsed.key || typeof parsed.request.canvasId !== "string" || typeof parsed.request.prompt !== "string")) throw new Error("invalid request");
        if (parsed.parentRunId !== undefined && typeof parsed.parentRunId !== "string") throw new Error("invalid parent");
        if (parsed.messageId !== undefined && typeof parsed.messageId !== "string") throw new Error("invalid message");
        return {
            fingerprint: parsed.fingerprint,
            key: parsed.key,
            request: renameLegacySkillIds(parsed.request),
            parentRunId: parsed.parentRunId,
            messageId: parsed.messageId,
            displayText: parsed.displayText,
            canvasReferenceNodeId: parsed.canvasReferenceNodeId,
        } satisfies CloudAgentPendingSubmission;
    } catch {
        throw new Error("待确认请求记录损坏，已暂停本对话发送；请先在任务中心核对原运行，不要直接重复生成");
    }
}

// 请求字段已改名为 pinnedSkillIds，后端拒绝未知字段：升级前保存、尚未发出的待确认请求改名后再重放，
// 否则这条对话会一直卡在“上一条请求待确认”。
function renameLegacySkillIds(request: CloudAgentPendingSubmission["request"]) {
    if (!request || !("skillIds" in request)) return request;
    const { skillIds, ...rest } = request as typeof request & { skillIds?: string[] };
    return { ...rest, pinnedSkillIds: rest.pinnedSkillIds ?? skillIds };
}

export async function saveCloudAgentPendingSubmission(conversationId: string, pending: CloudAgentPendingSubmission, scope = getActiveUserScope()) {
    if (!conversationId) throw new Error("缺少 Agent 对话范围，无法保存幂等提交");
    await localForageStorageForScope(scope).setItem(pendingStorageKey(conversationId), JSON.stringify(pending));
}

export async function clearCloudAgentPendingSubmission(conversationId: string, scope = getActiveUserScope()) {
    if (!conversationId) return;
    await localForageStorageForScope(scope).removeItem(pendingStorageKey(conversationId));
}

export function cloudAgentConversationServerId(conversation: CloudAgentConversation) {
    return conversation.serverConversationId || conversation.run?.conversationId;
}

export function cloudAgentPendingMatchesRun(pending: CloudAgentPendingSubmission | null, run: AgentRun | null) {
    return Boolean(pending?.key && run?.idempotencyKey && pending.key === run.idempotencyKey);
}

export function reconcileAgentSubmissionErrors<Message extends Pick<CloudAgentConversationMessage, "id" | "role">>(messages: Message[], conversationId: string, confirmedRuns: AgentRun[], replayedKey?: string) {
    const confirmed = new Set(confirmedRuns.flatMap((run) => (run.idempotencyKey ? [`submit-error-${conversationId}-${run.idempotencyKey}`] : [])));
    const replay = replayedKey && confirmedRuns.find((run) => run.idempotencyKey === replayedKey);
    let userId: string | undefined;
    return messages.filter((message) => {
        if (message.role === "user") userId = message.id;
        if (message.role !== "error") return true;
        if (confirmed.has(message.id)) return false;
        return !(replay && message.id === `submit-error-${conversationId}` && (userId === `user-${replay.id}` || userId === `user-${replayedKey}`));
    });
}

export function cloudAgentConversationTitle(messages: CloudAgentConversationMessage[]) {
    const firstPrompt = displayConversationTitle(messages.find((message) => message.role === "user")?.text || "");
    return firstPrompt.length > 28 ? `${firstPrompt.slice(0, 28)}...` : firstPrompt;
}

function displayConversationTitle(value: string) {
    return markdownPlainText(value.replace(/@\[skill:[^\]]+\]/gu, "技能包")) || "新对话";
}

export function outboxStorageKey(conversationId: string) {
    return `${CLOUD_AGENT_CONVERSATIONS_KEY}:outbox:${encodeURIComponent(conversationId)}`;
}

function pendingStorageKey(conversationId: string) {
    return `${CLOUD_AGENT_CONVERSATIONS_KEY}:pending:${encodeURIComponent(conversationId)}`;
}

function isConversationDocument(value: unknown): value is CloudAgentConversationDocument {
    if (!value || typeof value !== "object") return false;
    const document = value as Partial<CloudAgentConversationDocument>;
    if (document.version !== 1 || !Array.isArray(document.conversations)) return false;
    return document.conversations.every((conversation) => {
        if (!conversation || typeof conversation !== "object") return false;
        const candidate = conversation as Partial<CloudAgentConversation>;
        return (
            typeof candidate.id === "string" &&
            typeof candidate.title === "string" &&
            Array.isArray(candidate.messages) &&
            typeof candidate.createdAt === "string" &&
            typeof candidate.updatedAt === "string" &&
            (candidate.draftPrefill === undefined || isDraftPrefill(candidate.draftPrefill)) &&
            ["read_only", "auto", "request_approval"].includes(candidate.permissionMode || "")
        );
    });
}

function isDraftPrefill(value: unknown): value is CloudAgentDraftPrefill {
    if (!value || typeof value !== "object") return false;
    const candidate = value as Partial<CloudAgentDraftPrefill>;
    const target = candidate.target;
    return (
        typeof candidate.text === "string" &&
        typeof candidate.displayText === "string" &&
        Boolean(target && typeof target.canvasId === "string" && (target.pageContext === undefined || (!target.canvasId && isAgentPageContext(target.pageContext)))) &&
        (candidate.requiresVision === undefined || typeof candidate.requiresVision === "boolean") &&
        (candidate.canvasReferenceNodeId === undefined || typeof candidate.canvasReferenceNodeId === "string")
    );
}
