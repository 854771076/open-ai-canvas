import { Checkbox } from "antd";
import { Clapperboard, Eye, PencilLine, Sparkles, UserRound, UsersRound } from "lucide-react";
import type { ClientMCPAccess, ClientMCPScope, ProductionLimits } from "@/services/api/production";

const labels: Record<ClientMCPScope, string> = { production: "个人短剧自动生产", "canvas:read": "读取画布与素材", "canvas:write": "编辑画布", "canvas:generate": "提交收费生成" };
const scopeDetails = {
    production: { icon: Clapperboard, description: "从故事到分镜、审阅与成片" },
    "canvas:read": { icon: Eye, description: "查看作品、节点和已有素材" },
    "canvas:write": { icon: PencilLine, description: "创建画布，整理内容与连线" },
    "canvas:generate": { icon: Sparkles, description: "在你设定的额度内生成内容" },
};

export function ClientMCPAccessFields({ requested, teams = [], access, onChange }: { requested: ClientMCPScope[]; teams?: Array<{ id: string; name: string }>; access: ClientMCPAccess; onChange: (value: ClientMCPAccess) => void }) {
    const scopes = access.scopes;
    const changeScope = (scope: ClientMCPScope, checked: boolean) => {
        let next = checked ? [...scopes, scope] : scopes.filter((item) => item !== scope);
        if (checked && scope.startsWith("canvas:") && !next.includes("canvas:read")) next.push("canvas:read");
        if (checked && scope === "canvas:generate" && !next.includes("canvas:write")) next.push("canvas:write");
        if (!checked && scope === "canvas:read") next = next.filter((item) => !item.startsWith("canvas:"));
        if (!checked && scope === "canvas:write") next = next.filter((item) => item !== "canvas:generate");
        onChange({ scopes: next, workspaces: access.workspaces.map((space) => ({ ...space, write: space.write && next.includes("canvas:write"), generate: space.generate && next.includes("canvas:generate") })) });
    };
    return (
        <div className="mcp-access">
            <fieldset className="mcp-access-section">
                <legend>允许的能力</legend>
                <p className="production-muted">选择此次创作需要的权限。</p>
                <div className="mcp-scope-grid">
                    {requested.map((scope) => {
                        const { icon: Icon, description } = scopeDetails[scope];
                        return (
                            <Checkbox className={`mcp-scope-option${scopes.includes(scope) ? " is-selected" : ""}`} key={scope} checked={scopes.includes(scope)} onChange={(event) => changeScope(scope, event.target.checked)}>
                                <span className="mcp-option-content">
                                    <Icon aria-hidden />
                                    <span>
                                        <strong>{labels[scope]}</strong>
                                        <small>{description}</small>
                                    </span>
                                </span>
                            </Checkbox>
                        );
                    })}
                </div>
            </fieldset>
            {scopes.includes("canvas:read") && (
                <fieldset className="mcp-access-section">
                    <legend>允许访问的空间</legend>
                    <p className="production-muted">仅访问选中的空间，新加入的团队需要重新授权。</p>
                    <div className="mcp-workspace-list">
                        {[{ id: "personal", name: "个人空间" }, ...teams].map((space) => {
                            const value = access.workspaces.find((item) => item.workspaceId === space.id);
                            return (
                                <div className={`mcp-workspace-option${value ? " is-selected" : ""}`} key={space.id}>
                                    <Checkbox
                                        className="mcp-workspace-select"
                                        checked={Boolean(value)}
                                        onChange={(event) =>
                                            onChange({
                                                ...access,
                                                workspaces: event.target.checked
                                                    ? [
                                                          ...access.workspaces,
                                                          { workspaceId: space.id, read: true, write: scopes.includes("canvas:write"), generate: scopes.includes("canvas:generate"), budgetMicrocredits: 0, maxTasks: 0, maxVideoSeconds: 0 },
                                                      ]
                                                    : access.workspaces.filter((item) => item.workspaceId !== space.id),
                                            })
                                        }
                                    >
                                        <span className="mcp-option-content">
                                            {space.id === "personal" ? <UserRound aria-hidden /> : <UsersRound aria-hidden />}
                                            <span>
                                                <strong>{space.name}</strong>
                                                <small>{space.id === "personal" ? "你的画布与创作素材" : "与团队成员协作的共享空间"}</small>
                                            </span>
                                        </span>
                                    </Checkbox>
                                    {value && scopes.includes("canvas:write") && (
                                        <div className="mcp-workspace-permissions">
                                            {scopes.includes("canvas:write") && (
                                                <Checkbox
                                                    checked={value.write}
                                                    onChange={(event) =>
                                                        onChange({
                                                            ...access,
                                                            workspaces: access.workspaces.map((item) => (item.workspaceId === space.id ? { ...item, write: event.target.checked, generate: event.target.checked && item.generate } : item)),
                                                        })
                                                    }
                                                >
                                                    允许编辑
                                                </Checkbox>
                                            )}
                                            {scopes.includes("canvas:generate") && (
                                                <Checkbox
                                                    checked={value.generate}
                                                    disabled={!value.write}
                                                    onChange={(event) => onChange({ ...access, workspaces: access.workspaces.map((item) => (item.workspaceId === space.id ? { ...item, generate: event.target.checked } : item)) })}
                                                >
                                                    允许生成
                                                </Checkbox>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                    {access.workspaces.some((space) => space.generate) && <p className="production-muted">各空间分别累计生成额度，费用由对应空间的账户支付。</p>}
                </fieldset>
            )}
        </div>
    );
}

export function accessWithLimits(access: ClientMCPAccess, limits: ProductionLimits): ClientMCPAccess {
    return { scopes: access.scopes, workspaces: access.scopes.includes("canvas:read") ? access.workspaces.map((space) => ({ ...space, ...(space.generate ? limits : { budgetMicrocredits: 0, maxTasks: 0, maxVideoSeconds: 0 }) })) : [] };
}
