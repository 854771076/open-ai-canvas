import { Button } from "antd";
import { PREVIS_LAYOUT_TEMPLATES, resolvePrevisLayoutTemplate } from "@/lib/canvas/previs/previs-prop-catalog";
import { entity as createEntity } from "@director/core/model.ts";
import { session } from "@director/state/editor-session.ts";
import { useProject } from "@director/state/use-editor.ts";
import { useEditorStore } from "@director/state/editor-store.ts";
import { HouseIcon } from "@director/shared/ui/icons.tsx";
import { useEffect, useRef, useState } from "react";
import { layoutThumbnail } from "@director/core/assets/thumbnails.ts";

function LayoutPreview({ template }: { template: string }) {
    const ref = useRef<HTMLSpanElement>(null);
    const [src, setSrc] = useState<string>();
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let active = true;
        const render = () => {
            void layoutThumbnail(template, () => active)
                .then((image) => {
                    if (active && image) setSrc(image);
                })
                .catch(() => {
                    if (active) setFailed(true);
                });
        };
        if (!ref.current || typeof IntersectionObserver === "undefined") {
            render();
            return () => {
                active = false;
            };
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (!entries.some((entry) => entry.isIntersecting)) return;
                observer.disconnect();
                render();
            },
            { rootMargin: "120px" },
        );
        observer.observe(ref.current);
        return () => {
            active = false;
            observer.disconnect();
        };
    }, [template]);
    return (
        <span ref={ref} className="world-layout-preview" aria-hidden="true">
            {src ? (
                <img src={src} alt="" width={192} height={132} />
            ) : (
                <>
                    <HouseIcon />
                    <small>{failed ? "预览不可用" : "生成预览…"}</small>
                </>
            )}
        </span>
    );
}

export function WorldLayoutPanel({ onInspect }: { onInspect?: () => void }) {
    const project = useProject();
    const selected = useEditorStore((state) => state.selected);
    const layouts = project.entities.filter((entity) => entity.worldAsset?.type === "layout");
    const inspect = (id: string) => {
        session.selectEntity(id);
        session.setInspectorTab("base");
        session.focusSelected();
        onInspect?.();
    };
    const add = (templateId: string) => {
        const template = resolvePrevisLayoutTemplate(templateId)!;
        let id = "";
        const added = session.change(() => {
            const entity = createEntity("prop", "world:layout", template.name);
            entity.worldAsset = { type: "layout", layout: { template: template.id, seed: 1, size: template.defaultSize, density: 0.5, crowd: true } };
            const center = session.engineOrNull?.orbit.target;
            if (center) entity.position = [center.x, 0, center.z];
            project.entities.push(entity);
            id = entity.id;
        });
        if (added) inspect(id);
    };
    return (
        <section className="stack" aria-label="布景模板与已建布景">
            <p className="muted small">选择模板生成布景，在右侧调整尺寸、密度、路人与细节。</p>
            <div className="world-layout-grid">
                {PREVIS_LAYOUT_TEMPLATES.map((template) => (
                    <Button key={template.id} className="world-layout-card" aria-label={`添加${template.name}布景`} onClick={() => add(template.id)}>
                        <LayoutPreview template={template.id} />
                        <span>{template.name}</span>
                        <small>{template.defaultSize} 米</small>
                    </Button>
                ))}
            </div>
            <h3 className="world-layout-heading">
                已建布景 <small>{layouts.length}</small>
            </h3>
            {layouts.length ? (
                layouts.map((entity) => (
                    <Button key={entity.id} block className="world-layout-existing" aria-label={`编辑${entity.name}布景`} aria-pressed={selected === entity.id} onClick={() => inspect(entity.id)}>
                        {entity.name}
                    </Button>
                ))
            ) : (
                <p className="muted small">还没有布景，点击上方模板即可创建。</p>
            )}
        </section>
    );
}
