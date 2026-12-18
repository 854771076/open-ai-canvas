import { useEffect, useRef, useState } from "react";
import { Button, Switch } from "antd";
import { session } from "@director/state/editor-session.ts";
import { useProject } from "@director/state/use-editor.ts";
import { useEditorStore } from "@director/state/editor-store.ts";
import { requestPanorama } from "@director/core/lighting/panorama.ts";
import { notifyError } from "@director/shared/ui/feedback.ts";
import { SliderField } from "@director/shared/ui/slider-field.tsx";

export function PanoramaFields() {
    const panorama = useProject().lighting?.panorama;
    const [busy, setBusy] = useState(false);
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), []);
    const choose = async () => {
        const abort = new AbortController();
        controller.current = abort;
        const revision = useEditorStore.getState().revision;
        const projectId = session.history.projectId;
        const engine = session.engineOrNull;
        setBusy(true);
        try {
            const result = await requestPanorama("select", abort.signal);
            if (result instanceof ArrayBuffer) throw Error("全景素材回执无效");
            if (!engine) throw Error("三维视口尚未就绪");
            await engine.panoramas.prepare(result, abort.signal);
            abort.signal.throwIfAborted();
            if (revision !== useEditorStore.getState().revision || projectId !== session.history.projectId || session.engineOrNull !== engine) throw Error("选择期间工程已变化，请重新选择全景背景");
            session.setLightingField({ panorama: result });
        } catch (error) {
            if (!abort.signal.aborted && !(error instanceof DOMException && error.name === "AbortError")) notifyError(error instanceof Error ? error.message : "全景载入失败");
        } finally {
            if (engine && session.engineOrNull === engine && projectId === session.history.projectId) engine.panoramas.retain(new Set(session.history.retainedPanoramaIds()));
            if (controller.current === abort) {
                controller.current = null;
                if (!abort.signal.aborted) setBusy(false);
            }
        }
    };
    return (
        <section className="stack" aria-label="全景背景">
            <strong>全景背景</strong>
            <Button size="small" loading={busy} disabled={busy} onClick={() => void choose()}>
                {panorama ? "更换全景背景" : "从素材库选择全景背景"}
            </Button>
            {panorama ? (
                <>
                    <span title={panorama.canvasResourceId}>{panorama.name}</span>
                    <SliderField
                        aria-label="全景旋转"
                        value={(panorama.rotationY * 180) / Math.PI}
                        min={-360}
                        max={360}
                        step={1}
                        precision={0}
                        onInput={(value) => session.setLightingField({ panorama: { ...panorama, rotationY: (value * Math.PI) / 180 } })}
                    />
                    <span className="muted small">方向（度）</span>
                    <SliderField aria-label="全景曝光" value={Math.log2(panorama.intensity)} min={-4} max={4} step={0.1} precision={1} onInput={(value) => session.setLightingField({ panorama: { ...panorama, intensity: 2 ** value } })} />
                    <span className="muted small">背景曝光（EV）</span>
                    <label>
                        用作环境照明 <Switch size="small" checked={panorama.useAsLighting} onChange={(value) => session.setLightingField({ panorama: { ...panorama, useAsLighting: value } })} />
                    </label>
                    {panorama.useAsLighting ? (
                        <SliderField aria-label="全景照明强度" value={panorama.lightingIntensity} min={0} max={20} step={0.1} precision={1} onInput={(value) => session.setLightingField({ panorama: { ...panorama, lightingIntensity: value } })} />
                    ) : null}
                    <Button size="small" disabled={busy} onClick={() => session.setLightingField({ panorama: null })}>
                        移除全景背景
                    </Button>
                </>
            ) : null}
            <span className="muted small">建议使用 2:1 等距柱状全景图。背景替代天气天空，地表、天气效果与人工灯光继续保留。</span>
        </section>
    );
}
