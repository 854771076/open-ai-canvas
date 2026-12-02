import { Button, Select, Switch } from "antd";
import { PREVIS_DEFAULT_WORLD, PREVIS_GROUND_OPTIONS, PREVIS_GROUND_SIZES, PREVIS_WEATHER_OPTIONS, formatPrevisTimeOfDay } from "@/lib/canvas/previs/previs-world";
import { PREVIS_LAYOUT_TEMPLATES, resolvePrevisCatalogProp, resolvePrevisLayoutTemplate } from "@/lib/canvas/previs/previs-prop-catalog";
import type { Entity } from "@director/core/model.ts";
import { session } from "@director/state/editor-session.ts";
import { useProject } from "@director/state/use-editor.ts";
import { NumberField } from "@director/shared/ui/number-field.tsx";
import type { WorldAsset } from "@director/core/world/model.ts";
import { openWorldModeling } from "@director/state/world-modeling.ts";
import { useEditorStore } from "@director/state/editor-store.ts";

function WorldField({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="field-row">
            <span className="field-row__label">{label}</span>
            <div className="field-row__content">{children}</div>
        </div>
    );
}

export function WorldSettingsFields() {
    const project = useProject();
    const world = project.world;
    const update = (patch: Partial<NonNullable<typeof world>>) =>
        session.change(() => {
            project.world = { ...PREVIS_DEFAULT_WORLD, ...project.world, ...patch };
        });
    return (
        <section className="stack" aria-label="天气与世界环境">
            <WorldField label="世界环境">
                <Switch
                    aria-label="开启世界环境"
                    checked={Boolean(world)}
                    onChange={(checked) =>
                        session.change(() => {
                            if (checked) project.world = { ...PREVIS_DEFAULT_WORLD };
                            else delete project.world;
                        })
                    }
                />
            </WorldField>
            {world && (
                <>
                    <WorldField label={`时刻 · ${formatPrevisTimeOfDay(world.timeOfDay)}`}>
                        <NumberField aria-label="世界时刻" value={world.timeOfDay} min={0} max={24} step={0.25} onCommit={(timeOfDay) => update({ timeOfDay })} />
                    </WorldField>
                    <WorldField label="天气">
                        <Select aria-label="世界天气" value={world.weather} options={PREVIS_WEATHER_OPTIONS.map((item) => ({ value: item.value, label: item.label }))} onChange={(weather) => update({ weather })} />
                    </WorldField>
                    <WorldField label="地表">
                        <Select aria-label="世界地表" value={world.ground} options={PREVIS_GROUND_OPTIONS.map((item) => ({ value: item.value, label: item.label }))} onChange={(ground) => update({ ground })} />
                    </WorldField>
                    <WorldField label="范围">
                        <Select aria-label="世界范围" value={world.groundSize} options={PREVIS_GROUND_SIZES} onChange={(groundSize) => update({ groundSize })} />
                    </WorldField>
                    <WorldField label="远景">
                        <Switch aria-label="显示远景" checked={world.horizon} onChange={(horizon) => update({ horizon })} />
                    </WorldField>
                </>
            )}
        </section>
    );
}

export function WorldAssetFields({ entity }: { entity: Entity }) {
    const extracting = useEditorStore((state) => state.layoutExtraction === entity.id);
    const asset = entity.worldAsset;
    if (entity.kind === "prop" && entity.external)
        return (
            <Button disabled={entity.locked} onClick={() => openWorldModeling({ kind: "mesh", entityId: entity.id, copy: true })}>
                复制为可编辑网格
            </Button>
        );
    if (!asset) return null;
    const update = (next: WorldAsset) =>
        session.change(() => {
            entity.worldAsset = next;
        });
    if (asset.type === "sculpt" || asset.type === "mesh")
        return (
            <section className="stack" aria-label="造型精修">
                <Button disabled={entity.locked} onClick={() => openWorldModeling({ kind: asset.type, entityId: entity.id })}>
                    {asset.type === "sculpt" ? "精修自由造型" : "编辑顶点／边／面"}
                </Button>
                {asset.type === "sculpt" && (
                    <Button disabled={entity.locked} onClick={() => openWorldModeling({ kind: "mesh", entityId: entity.id, copy: true })}>
                        复制为可编辑网格
                    </Button>
                )}
            </section>
        );
    if (asset.type === "prop") {
        const prop = resolvePrevisCatalogProp(asset.propId)!;
        return (
            <section className="stack" aria-label="世界模型参数">
                <Button disabled={entity.locked} onClick={() => openWorldModeling({ kind: "mesh", entityId: entity.id, copy: true })}>
                    复制为可编辑网格
                </Button>
                <WorldField label="变体">
                    <NumberField aria-label="模型变体" value={asset.variant} min={0} max={100000} step={1} disabled={entity.locked} onCommit={(variant) => update({ ...asset, variant })} />
                </WorldField>
                {(prop.params ?? []).map((parameter) => (
                    <WorldField key={parameter.key} label={parameter.label + (parameter.type === "number" && parameter.unit ? ` · ${parameter.unit}` : "")}>
                        {parameter.type === "number" ? (
                            <NumberField
                                aria-label={parameter.label}
                                value={Number(asset.params[parameter.key] ?? parameter.default)}
                                min={parameter.min}
                                max={parameter.max}
                                step={parameter.step}
                                disabled={entity.locked}
                                onCommit={(value) => update({ ...asset, params: { ...asset.params, [parameter.key]: value } })}
                            />
                        ) : (
                            <Select
                                aria-label={parameter.label}
                                disabled={entity.locked}
                                value={String(asset.params[parameter.key] ?? parameter.default)}
                                options={parameter.options}
                                onChange={(value) => update({ ...asset, params: { ...asset.params, [parameter.key]: value } })}
                            />
                        )}
                    </WorldField>
                ))}
            </section>
        );
    }
    if (asset.type === "primitive")
        return (
            <Button disabled={entity.locked} onClick={() => openWorldModeling({ kind: "mesh", entityId: entity.id, copy: true })}>
                复制为可编辑网格
            </Button>
        );
    if (asset.type !== "layout") return null;
    const layout = asset.layout;
    const template = resolvePrevisLayoutTemplate(layout.template)!;
    const set = (patch: Partial<typeof layout>) => update({ type: "layout", layout: { ...layout, ...patch, removed: [] } });
    return (
        <section className="stack" aria-label="程序化布景参数">
            <Button size="small" aria-pressed={extracting} disabled={entity.locked || !entity.visible} onClick={() => (extracting ? useEditorStore.getState().patch({ layoutExtraction: null }) : session.beginLayoutExtraction(entity.id))}>
                {extracting ? "取消拆出" : "点选拆出建筑／花木"}
            </Button>
            <p className="muted">{extracting ? "点击视口中的建筑或花木拆出；拖动仍可观察，Esc 取消。" : `已拆出 ${layout.removed?.length ?? 0} 个实例。调整生成参数会重新生成布景，已拆出的对象保留。`}</p>
            <WorldField label="模板">
                <Select
                    aria-label="布景模板"
                    disabled={entity.locked}
                    value={layout.template}
                    options={PREVIS_LAYOUT_TEMPLATES.map((item) => ({ value: item.id, label: item.name }))}
                    onChange={(id) => set({ template: id, size: resolvePrevisLayoutTemplate(id)!.defaultSize })}
                />
            </WorldField>
            <WorldField label="种子">
                <NumberField aria-label="布景种子" disabled={entity.locked} value={layout.seed} min={0} max={2147483647} step={1} onCommit={(seed) => set({ seed })} />
            </WorldField>
            <WorldField label="尺寸 · 米">
                <NumberField aria-label="布景尺寸" disabled={entity.locked} value={layout.size} min={template.minSize} max={template.maxSize} step={10} onCommit={(size) => set({ size })} />
            </WorldField>
            <WorldField label="密度">
                <NumberField aria-label="布景密度" disabled={entity.locked} value={layout.density} min={0.2} max={1} step={0.1} onCommit={(density) => set({ density })} />
            </WorldField>
            <WorldField label="路人">
                <Switch aria-label="生成路人" disabled={entity.locked} checked={layout.crowd} onChange={(crowd) => set({ crowd })} />
            </WorldField>
            <Button size="small" disabled={entity.locked} onClick={() => set({ seed: (layout.seed + 1) % 2147483647 })}>
                换一组布景
            </Button>
        </section>
    );
}
