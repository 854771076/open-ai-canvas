import { http } from "./request";
import type { CreateDramaInput, DramaEstimate } from "./drama";

export type ProductionLimits = { budgetMicrocredits: number; maxTasks: number; maxVideoSeconds: number };
export type ClientMCPScope = "production" | "canvas:read" | "canvas:write" | "canvas:generate";
export type ClientMCPWorkspace = ProductionLimits & { workspaceId: string; read: boolean; write: boolean; generate: boolean };
export type ClientMCPAccess = { scopes: ClientMCPScope[]; workspaces: ClientMCPWorkspace[] };
export type ProductionConsent = { clientName: string; clientId: string; redirectUri: string; resource: string; scope: string; scopeOptions?: ClientMCPScope[]; teams?: Array<{ id: string; name: string; role: string }> };

export interface ClientMCPMediaSourceConsent {
    sourceConfirmationId: string;
    status: "pending" | "approved" | "rejected";
    clientName: string;
    workspaceId: string;
    canvasId: string;
    mode: string;
    prompt: string;
    choices: Array<{ nodeId: string; label: string }>;
    selectedNodeId: string;
    expiresAt: string;
}

export function getClientMCPMediaSource(id: string, signal?: AbortSignal) {
    return http.get<ClientMCPMediaSourceConsent>(`/production/media-source-confirmations/${encodeURIComponent(id)}`, { signal });
}

export function confirmClientMCPMediaSource(id: string, approve: boolean, nodeId?: string) {
    return http.post<ClientMCPMediaSourceConsent>(`/production/media-source-confirmations/${encodeURIComponent(id)}`, { approve, nodeId });
}

export function getProductionConsent(query: string, signal?: AbortSignal) {
    return http.get<ProductionConsent>(`/production/oauth/consent?${query}`, { signal });
}

export function authorizeProduction(params: Record<string, string>, approve: boolean, limits?: Partial<ProductionLimits & ClientMCPAccess> & { days: number }) {
    return http.post<{ redirectUrl: string }>("/production/oauth/consent", { ...params, ...limits, approve });
}
export type ProductionSetup = {
    site: string;
    mcpUrl: string;
    skillUrl: string;
    installerUrl: string;
    installPrompt: string;
    enabled: boolean;
    reason?: string;
    authMethods: string[];
    scopeOptions?: ClientMCPScope[];
    teams?: Array<{ id: string; name: string }>;
};
export type ProductionCredential = ProductionLimits & { id: string; name: string; expiresAt: string; revokedAt?: string; scopes?: ClientMCPScope[]; workspaces?: ClientMCPWorkspace[] };
export type ProductionRun = ProductionLimits & {
    runId: string;
    projectId: string;
    name?: string;
    status: string;
    stage?: string;
    revision: number;
    allowedActions: string[];
    committedMicrocredits: number;
    chargedMicrocredits?: number;
    heldMicrocredits?: number;
    tasksUsed: number;
    videoSecondsUsed: number;
    reason?: string;
    createdAt?: string;
};
export type ProductionPreview = { previewId: string; digest: string; readyToStart: boolean; reason?: string; request: CreateDramaInput; limits: ProductionLimits; estimate?: DramaEstimate; expiresAt?: string };
export type ProductionStartInput = { request: CreateDramaInput; limits: ProductionLimits; destinationCanvasId?: string; draftProjectId?: string };
export type ProductionStartReceipt = { previewId: string; digest: string; idempotencyKey: string };

export function getProductionSetup(signal?: AbortSignal) {
    return http.get<ProductionSetup>("/production/setup", { signal });
}
export function listProductionTokens(signal?: AbortSignal) {
    return http.get<{ items: ProductionCredential[] }>("/production/tokens", { signal });
}
export function createProductionToken(input: Partial<ProductionLimits & ClientMCPAccess> & { name: string; days: number }) {
    return http.post<{ credential: ProductionCredential; token: string }>("/production/tokens", input);
}
export function revokeProductionToken(id: string) {
    return http.delete(`/production/tokens/${encodeURIComponent(id)}`);
}
function productionCall<T>(tool: string, args: object, signal?: AbortSignal) {
    return http.post<T>("/production/call", { tool, arguments: args }, { signal });
}
export function previewProduction(input: ProductionStartInput) {
    return productionCall<ProductionPreview>("production_preview", input);
}
export function startProduction(input: ProductionStartReceipt) {
    return productionCall<ProductionRun>("production_start", input);
}
export function listProductionRuns(signal?: AbortSignal) {
    return productionCall<{ items: ProductionRun[] }>("production_list", {}, signal);
}
export function getProductionRun(runId: string, signal?: AbortSignal) {
    return productionCall<ProductionRun>("production_get", { runId }, signal);
}
export function getProductionArtifacts(runId: string, signal?: AbortSignal) {
    return productionCall<{ items: Array<{ episodeId: string; resourceId: string; downloadUrl: string; stale: boolean; revision: number }> }>("production_artifacts", { runId }, signal);
}
export function controlProduction(input: { runId: string; action: "pause" | "resume" | "cancel" | "retry"; expectedRevision: number; idempotencyKey: string }) {
    return productionCall<ProductionRun>("production_control", input);
}
