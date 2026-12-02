import { useState } from "react";
import { Box, Camera, UserRound } from "lucide-react";
import { PREVIS_ACTOR_TEMPLATES, PREVIS_CAMERA_PRESETS, PREVIS_LIGHT_PRESETS, buildPrevisActorFromTemplate, buildPrevisCameraFromPreset, buildPrevisLightFromPreset } from "@/lib/canvas/previs/previs-add-catalog";
import { PREVIS_PROP_CATALOG, PREVIS_PROP_CATEGORIES, formatPrevisSize, type PrevisPropCategoryId } from "@/lib/canvas/previs/previs-prop-catalog";
import { createPrevisCatalogProp } from "@/lib/canvas/previs/previs-scene";
import { defaultPrevisPropColor } from "@/lib/canvas/previs/previs-prop-geometry";
import { usePrevisPropThumbnails } from "./previs-prop-thumbnails";
import { usePrevisActorThumbnails } from "./use-previs-actor-thumbnails";
import type { PrevisAddKind, PrevisAddResult } from "./previs-add-dialog";
import type { PrevisTransform } from "@/types/previs";

export function PrevisAssetBrowser({
    camerasOnly,
    visible,
    counts,
    onAdd,
    onPreview,
    onSculpt,
    onMesh,
    onImport,
    readView,
}: {
    camerasOnly: boolean;
    visible: boolean;
    counts: { actors: number; cameras: number; lights: number };
    onAdd: (result: PrevisAddResult) => void;
    onPreview: (kind: PrevisAddKind, category?: PrevisPropCategoryId) => void;
    onSculpt: () => void;
    onMesh: () => void;
    onImport: () => void;
    readView: () => PrevisTransform | null;
}) {
    const [assetQuery, setAssetQuery] = useState("");
    const [cameraQuery, setCameraQuery] = useState("");
    const query = camerasOnly ? cameraQuery : assetQuery;
    const setQuery = camerasOnly ? setCameraQuery : setAssetQuery;
    const [category, setCategory] = useState("actor");
    const actors = usePrevisActorThumbnails(visible && !camerasOnly && category === "actor");
    const props = usePrevisPropThumbnails(visible && !camerasOnly && category !== "actor" && category !== "light");
    const matches = (name: string) => name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
    const openPreview = () => {
        if (camerasOnly) onPreview("camera");
        else if (category === "actor" || category === "light") onPreview(category);
        else onPreview("prop", PREVIS_PROP_CATEGORIES.find((item) => item.id === category)?.id);
    };
    return (
        <div className="pv-director-browser">
            <p className="previs-inspector-note">{camerasOnly ? "添加机位并用于当前镜头；使用「当前视角」可把观察位置变成摄影机。" : "点击添加一件，面板保持打开。新对象沿用自动落地与避让，可撤销。"}</p>
            <input className="pv-director-input" aria-label="搜索资产" placeholder="搜索名称…" value={query} onChange={(event) => setQuery(event.target.value)} />
            {!camerasOnly && (
                <>
                    <select className="pv-director-input" aria-label="资产分类" value={category} onChange={(event) => setCategory(event.target.value)}>
                        <option value="actor">角色</option>
                        <option value="light">灯光</option>
                        {PREVIS_PROP_CATEGORIES.map((item) => (
                            <option key={item.id} value={item.id}>
                                {item.label}
                            </option>
                        ))}
                    </select>
                    <div className="pv-director-actions">
                        <button type="button" className="pv-btn" onClick={() => onPreview("layout")}>
                            程序化布景
                        </button>
                        <button type="button" className="pv-btn" onClick={onSculpt}>
                            自由造型
                        </button>
                        <button type="button" className="pv-btn" onClick={onMesh}>
                            网格建模
                        </button>
                        <button type="button" className="pv-btn" onClick={onImport}>
                            导入模型
                        </button>
                    </div>
                </>
            )}
            <button type="button" className="pv-btn" onClick={openPreview}>
                打开三维预览与参数
            </button>
            <div className="pv-director-grid">
                {camerasOnly
                    ? PREVIS_CAMERA_PRESETS.filter((item) => matches(item.label)).map((item) => (
                          <button type="button" className="pv-director-card" key={item.id} onClick={() => onAdd({ kind: "camera", camera: buildPrevisCameraFromPreset(item, counts.cameras, readView()) })}>
                              <Camera aria-hidden />
                              <strong>{item.label}</strong>
                              <small>{item.hint}</small>
                          </button>
                      ))
                    : category === "actor"
                      ? PREVIS_ACTOR_TEMPLATES.filter((item) => matches(item.label)).map((item) => (
                            <button type="button" className="pv-director-card" key={item.id} onClick={() => onAdd({ kind: "actor", objects: [buildPrevisActorFromTemplate(item, { index: counts.actors })] })}>
                                {actors[item.id] ? <img src={actors[item.id]} alt="" /> : <UserRound aria-hidden />}
                                <strong>{item.label}</strong>
                                <small>{item.hint}</small>
                            </button>
                        ))
                      : category === "light"
                        ? PREVIS_LIGHT_PRESETS.filter((item) => matches(item.label)).map((item) => (
                              <button type="button" className="pv-director-card" key={item.id} onClick={() => onAdd({ kind: "light", light: buildPrevisLightFromPreset(item, counts.lights) })}>
                                  <strong>{item.label}</strong>
                                  <small>{item.hint}</small>
                              </button>
                          ))
                        : PREVIS_PROP_CATALOG.filter((item) => item.category === category && matches(item.name)).map((item) => (
                              <button type="button" className="pv-director-card" key={item.id} onClick={() => onAdd({ kind: "prop", objects: [createPrevisCatalogProp({ propId: item.id, name: item.name, color: defaultPrevisPropColor(item.id) })] })}>
                                  {props?.get(item.id) ? <img src={props.get(item.id)} alt="" /> : <Box aria-hidden />}
                                  <strong>{item.name}</strong>
                                  <small>{formatPrevisSize(item.size)}</small>
                              </button>
                          ))}
            </div>
        </div>
    );
}
