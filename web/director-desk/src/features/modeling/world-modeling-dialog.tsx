import { Alert, Button, Modal, Spin } from "antd";
import { previsObjectToEditableMesh } from "@/lib/canvas/previs/previs-mesh-conversion";
import { useEffect, useRef, useState } from "react";
import { applyWorldModeling, worldModelingDraft, type WorldModelingDraft } from "@director/core/world/modeling.ts";
import { directorHostSession } from "@director/core/host-session.ts";
import { themeColor } from "@director/core/editor/theme-state.ts";
import { session } from "@director/state/editor-session.ts";
import { useEditorStore, type EditorState } from "@director/state/editor-store.ts";
import "./world-modeling.css";

type Request = NonNullable<EditorState["worldModeling"]>;

export function WorldModelingDialog() {
    const request = useEditorStore((state) => state.worldModeling);
    return request ? <ModelingOperation key={request.token} request={request} /> : null;
}

function ModelingOperation({ request }: { request: Request }) {
    const original = useRef(session.project);
    const hostId = useRef(directorHostSession.id);
    const [draft, setDraft] = useState<WorldModelingDraft | null>(null);
    const [error, setError] = useState("");
    const [closing, setClosing] = useState(false);
    const closingPlaceholder = useRef(false);
    const [SculptEditor, setSculptEditor] = useState<(typeof import("@/components/canvas/previs/previs-sculpt-editor"))["PrevisSculptEditor"] | null>(null);
    const [MeshEditor, setMeshEditor] = useState<(typeof import("@/components/canvas/previs/previs-mesh-editor"))["PrevisMeshEditor"] | null>(null);
    const current = () => useEditorStore.getState().worldModeling?.token === request.token;
    const finishClose = () => {
        if (!closing || !current()) return;
        session.setBusy(false);
        useEditorStore.getState().patch({ worldModeling: null });
    };
    const close = () => {
        if (!current() || closing) return;
        closingPlaceholder.current = Boolean(error || !draft || (request.kind === "sculpt" ? !SculptEditor : !MeshEditor));
        session.setBusy(true);
        setClosing(true);
    };
    useEffect(() => {
        let active = true;
        session.beginBusy();
        try {
            setDraft(
                worldModelingDraft(original.current, request, (source) => {
                    const engine = session.engineOrNull;
                    if (!engine) throw Error("模型尚未加载，请等待后重试");
                    return engine.externalModels.readStaticModel(source, previsObjectToEditableMesh);
                }),
            );
            const load =
                request.kind === "sculpt"
                    ? import("@/components/canvas/previs/previs-sculpt-editor").then((module) => {
                          if (active) setSculptEditor(() => module.PrevisSculptEditor);
                      })
                    : import("@/components/canvas/previs/previs-mesh-editor").then((module) => {
                          if (active) setMeshEditor(() => module.PrevisMeshEditor);
                      });
            void load.catch((error) => {
                if (active) setError(error instanceof Error ? error.message : "精修预览加载失败");
            });
        } catch (error) {
            setError(error instanceof Error ? error.message : "无法打开精修");
        }
        return () => {
            active = false;
            if (useEditorStore.getState().worldModeling?.token === request.token) {
                session.setBusy(false);
            }
        };
    }, [request]);

    const commit = (next: WorldModelingDraft, signal?: AbortSignal) => {
        signal?.throwIfAborted();
        if (closing || !current() || session.project !== original.current || directorHostSession.id !== hostId.current) throw Error("工程已变化，当前精修未写入；请关闭后重新打开");
        const center = session.engineOrNull?.orbit.target;
        let id = "";
        session.setBusy(false);
        try {
            const applied = session.change(
                () => {
                    id = applyWorldModeling(session.project, request, next, [center?.x ?? 0, 0, center?.z ?? 0]);
                },
                true,
                true,
            );
            if (!applied) throw Error("请先完成当前编辑后重试");
            session.selectEntity(id);
            close();
        } catch (error) {
            // 原生事务失败会回滚为新的对象引用，保留草稿，让用户可修正后直接重试。
            original.current = session.project;
            if (current()) session.setBusy(true);
            throw error;
        }
    };
    const placeholder = (
        <Modal open={!closing} afterClose={finishClose} title={request.kind === "sculpt" ? "自由造型" : "三角网格建模"} onCancel={close} footer={<Button onClick={close}>取消</Button>}>
            {error ? <Alert type="error" showIcon title={error} /> : <Spin description="正在准备精修预览…" />}
        </Modal>
    );
    if (!draft || error || (closing && closingPlaceholder.current)) return placeholder;
    if (draft.kind === "sculpt" && SculptEditor)
        return <SculptEditor open={!closing} afterClose={finishClose} className="director-modeling-dialog" initial={draft.recipe} name={draft.name} onClose={close} onConfirm={(recipe, name) => commit({ kind: "sculpt", recipe, name })} />;
    if (draft.kind === "mesh" && MeshEditor)
        return (
            <MeshEditor
                open={!closing}
                afterClose={finishClose}
                className="director-modeling-dialog"
                previewBackground={themeColor("vp-stage-bg")}
                initial={draft.mesh}
                name={draft.name}
                replacing={Boolean(request.entityId && !request.copy)}
                footerNote="确认后更新场景，可一次撤销"
                description={request.copy ? "源对象保留，副本只包含静态几何与面颜色，不含贴图、动画和走位。" : "顶点、三角面和面颜色可再次编辑；已有位置与走位保持不变。"}
                onClose={close}
                onSave={async (mesh, name, signal) => commit({ kind: "mesh", mesh, name }, signal)}
            />
        );
    return placeholder;
}
