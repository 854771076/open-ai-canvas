import { Checkbox } from "antd";
import type { ClientMCPAccess, ClientMCPScope, ProductionLimits } from "@/services/api/production";

const labels: Record<ClientMCPScope, string> = { production: "个人短剧自动生产", "canvas:read": "读取画布与素材", "canvas:write": "编辑画布", "canvas:generate": "提交收费生成" };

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
        <div className="production-authorization-form">
            <strong>允许的能力</strong>
            {requested.map((scope) => (
                <Checkbox key={scope} checked={scopes.includes(scope)} onChange={(event) => changeScope(scope, event.target.checked)}>
                    {labels[scope]}
                </Checkbox>
            ))}
            {scopes.includes("canvas:read") && (
                <>
                    <strong>允许访问的空间</strong>
                    <p className="production-muted">仅授权勾选的空间，之后加入的团队不会自动获得权限。每个选中空间分别使用本页确认的累计生成上限，付款仍来自实际空间的账户。</p>
                    {[{ id: "personal", name: "个人空间" }, ...teams].map((space) => {
                        const value = access.workspaces.find((item) => item.workspaceId === space.id);
                        return (
                            <div key={space.id}>
                                <Checkbox
                                    checked={Boolean(value)}
                                    onChange={(event) =>
                                        onChange({
                                            ...access,
                                            workspaces: event.target.checked
                                                ? [...access.workspaces, { workspaceId: space.id, read: true, write: scopes.includes("canvas:write"), generate: scopes.includes("canvas:generate"), budgetMicrocredits: 0, maxTasks: 0, maxVideoSeconds: 0 }]
                                                : access.workspaces.filter((item) => item.workspaceId !== space.id),
                                        })
                                    }
                                >
                                    {space.name}
                                </Checkbox>
                                {value && (
                                    <div className="production-actions">
                                        {scopes.includes("canvas:write") && (
                                            <Checkbox
                                                checked={value.write}
                                                onChange={(event) =>
                                                    onChange({ ...access, workspaces: access.workspaces.map((item) => (item.workspaceId === space.id ? { ...item, write: event.target.checked, generate: event.target.checked && item.generate } : item)) })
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
                </>
            )}
        </div>
    );
}

export function accessWithLimits(access: ClientMCPAccess, limits: ProductionLimits): ClientMCPAccess {
    return { scopes: access.scopes, workspaces: access.scopes.includes("canvas:read") ? access.workspaces.map((space) => ({ ...space, ...(space.generate ? limits : { budgetMicrocredits: 0, maxTasks: 0, maxVideoSeconds: 0 }) })) : [] };
}
