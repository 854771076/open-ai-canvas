import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App } from "antd";
import { ArrowLeft, Captions, Download, FolderOpen, Save, SlidersHorizontal, Upload, Volume2, WandSparkles } from "lucide-react";
import { canvasCutDuration, editCanvasCutDocument, placeCanvasCutStems, upsertCanvasCutSource, withConnectedCanvasCutClip, type CanvasCutDocument, type CanvasCutStemAsset } from "@/lib/canvas/canvas-cut";
import { cutFramingAt, cutOverlays, MIN_CUT_MS, sourceAt, wholeClip, type CutAsset, type CutEdit, type CutFraming } from "@/lib/cut/cut-document";
import { cutCaptionTrack, importCutSrt, moveCutCue } from "@/lib/cut/cut-captions";
import { parseCutLutCube, scaleCutLutCube } from "@/lib/cut/cut-lut";
import { cutLayoutWithTransitions, normalizeCutTransitions } from "@/lib/cut/cut-transition";
import { captureUserSession, type UserSessionSnapshot } from "@/lib/user-scope";
import { canvasEditLeases } from "@/services/canvas-edit-leases";
import { separateAudioLocally } from "@/services/audio-stem";
import { uploadMediaFile } from "@/services/file-storage";
import { resourceIdFromStorageKey } from "@/services/api/resources";
import { cutAssetBlob, downloadCutFile, importCutFile, removeCutFile } from "@/lib/canvas-clip/media";
import { createCutTitleCard, renderCutPreviewAudio, renderEpisodeCut, type CutRenderProgress } from "@/lib/canvas-clip/render";
import { CutTimeline } from "@/lib/canvas-clip/timeline";
import { CutPictureTools, CutOverlayTools } from "@/lib/canvas-clip/picture-tools";
import { CutAudioTools } from "@/lib/canvas-clip/audio-tools";
import { DeskPreview, useSourceUrls } from "./desk-preview";
import { AudioSettings, AudioStemChooser, CaptionPanel, SettingsPanel, SoundRow, SourceRow, TransitionEditor, cutStyle } from "./cut-desk-panels";
import type { InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { createStore } from "zustand/vanilla";
import "@/lib/canvas-clip/episode-cut.css";
import "./episode-cut.css";

export type StemChoice = CanvasCutStemAsset["stem"] | "both";
type Job = { label: string; percent?: number; controller: AbortController };
type Tab = "picture" | "audio" | "captions" | "settings";

export type CanvasCutDeskProps = {
    nodeId: string;
    nodeTitle: string;
    canvasId: string;
    initialDocument: CanvasCutDocument;
    initialEditing?: string;
    onCommit: (id: string, document: CanvasCutDocument) => void;
    onClose: () => void;
    onFlush: () => Promise<void>;
    onPickAssets: () => void;
    insertCutAssets: (payloads: InsertAssetPayload[], cutNodeId: string) => Promise<unknown>;
    attachCutOutput: (cutNodeId: string, output: { blob: Blob; durationMs: number; width: number; height: number }, session: UserSessionSnapshot) => Promise<unknown>;
    storeDerivedAudio: (cutNodeId: string, source: CutAsset, stem: NonNullable<CutAsset["stem"]>, blob: Blob, session: UserSessionSnapshot) => Promise<CanvasCutStemAsset>;
    placeCutStems: (cutNodeId: string, document: CanvasCutDocument, clipId: string, assets: CanvasCutStemAsset[]) => void;
};

/** 从素材池移除一个素材及其所有引用。 */
function removeSourceFromDocument(document: CanvasCutDocument, asset: CutAsset): CanvasCutDocument {
    const sources = document.sources.filter((item) => item.id !== asset.id);
    if (sources.length === document.sources.length) return document;
    const affected = (item: CutAsset | null | undefined) => item?.id === asset.id;
    const clips = document.cut.clips.filter((clip) => !affected(clip.asset));
    const audioLayers = document.cut.audioLayers?.filter((layer) => !affected(layer.asset));
    const music = document.cut.music && affected(document.cut.music.asset) ? null : document.cut.music;
    const overlay = document.cut.overlay && affected(document.cut.overlay.asset) ? null : document.cut.overlay;
    const overlays = document.cut.overlays?.filter((item) => !affected(item.asset));
    return {
        ...document,
        sources,
        transitions: normalizeCutTransitions(clips, document.transitions),
        cut: {
            ...document.cut,
            clips,
            music,
            ...(document.cut.audioLayers !== undefined ? { audioLayers } : {}),
            ...(document.cut.overlay !== undefined ? { overlay } : {}),
            ...(document.cut.overlays !== undefined ? { overlays } : {}),
        },
    };
}

/** 一个剪辑节点对应一个编辑会话；离开页面时停止进行中的渲染、识别和分离。 */
export function CanvasCutDesk({ nodeId, nodeTitle, canvasId, initialDocument, initialEditing, onCommit, onClose, onFlush, onPickAssets, insertCutAssets, attachCutOutput, storeDerivedAudio, placeCutStems }: CanvasCutDeskProps) {
    const { message } = App.useApp();
    const [doc, setDoc] = useState(initialDocument);
    const [past, setPast] = useState<CanvasCutDocument[]>([]);
    const [future, setFuture] = useState<CanvasCutDocument[]>([]);
    const [position, setPosition] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [muted, setMuted] = useState(false);
    const [tab, setTab] = useState<Tab>("picture");
    const [fullscreen, setFullscreen] = useState(false);
    const [job, setJob] = useState<Job>();
    const [mixUrl, setMixUrl] = useState("");
    const [mixStore] = useState(() => createStore<CutRenderProgress | null>(() => null));
    const [selectedSource, setSelectedSource] = useState<string>();
    const [, setSelectedCue] = useState<string>();
    const [framePreview, setFramePreview] = useState<CutFraming>();
    const [remote, setRemote] = useState(() => canvasEditLeases.state(canvasId, nodeId));
    const [notice, setNotice] = useState(initialEditing || "");
    const [stemChoice, setStemChoice] = useState<StemChoice>("both");
    const [separated, setSeparated] = useState<{ blob: Blob; durationMs: number; asset: CanvasCutStemAsset }[]>([]);
    const root = useRef<HTMLDivElement>(null);
    const fileInput = useRef<HTMLInputElement>(null);
    const importRole = useRef<"source" | "overlay" | "audio">("source");
    const importAt = useRef(0);
    const active = useRef<AbortController | null>(null);
    const docRef = useRef(doc);
    docRef.current = doc;
    const committed = useRef(initialDocument);
    const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const onCommitRef = useRef(onCommit);
    onCommitRef.current = onCommit;

    // 本地草稿不依赖租约即时授予；空闲后租约会被释放，继续输入时由 input() 重新申请，写入前再等 grant。
    const canWrite = !remote.remote;
    const locked = !canWrite || Boolean(job);

    const layout = useMemo(() => cutLayoutWithTransitions(doc.cut.clips, doc.transitions), [doc.cut.clips, doc.transitions]);
    const clips = useMemo(() => layout.map((row) => row.clip), [layout]);
    const duration = useMemo(() => layout.reduce((max, row) => Math.max(max, row.end), 0), [layout]);
    const focus = layout.find((row) => row.end > position && row.start <= position) ?? layout.at(-1);
    const clip = focus?.clip;
    const source = doc.sources.find((item) => item.id === (selectedSource ?? clip?.asset.id));
    const transcript = useMemo(() => cutCaptionTrack(doc.cut), [doc.cut]);
    const states = useSourceUrls(doc, canvasId, true);

    useEffect(() => {
        const update = () => setRemote(canvasEditLeases.state(canvasId, nodeId));
        update();
        const unsubscribe = canvasEditLeases.subscribe(update);
        canvasEditLeases.input(canvasId, nodeId);
        return unsubscribe;
    }, [canvasId, nodeId]);

    useEffect(() => {
        setFramePreview(undefined);
    }, [position, clip?.id]);

    useEffect(() => {
        return () => {
            active.current?.abort();
            active.current = null;
        };
    }, []);

    useEffect(() => {
        if (!mixUrl) return;
        return () => URL.revokeObjectURL(mixUrl);
    }, [mixUrl]);

    const commitNow = useCallback(() => {
        if (commitTimer.current) {
            clearTimeout(commitTimer.current);
            commitTimer.current = null;
        }
        const next = docRef.current;
        if (next === committed.current) return;
        try {
            onCommitRef.current(nodeId, next);
            committed.current = next;
            setNotice("");
        } catch (error) {
            setNotice(error instanceof Error ? error.message : "稿件未能保存");
        }
    }, [nodeId]);

    useEffect(() => {
        if (doc === committed.current) return;
        if (commitTimer.current) clearTimeout(commitTimer.current);
        commitTimer.current = setTimeout(commitNow, 600);
        return () => {
            if (commitTimer.current) {
                clearTimeout(commitTimer.current);
                commitTimer.current = null;
            }
        };
    }, [doc, commitNow]);

    useEffect(() => {
        const flush = () => commitNow();
        window.addEventListener("pagehide", flush);
        return () => {
            window.removeEventListener("pagehide", flush);
            commitNow();
        };
    }, [commitNow]);

    useEffect(() => {
        // 连线同步等外部写入后跟随节点最新稿件；本地还有未提交改动时保留本地版本。
        if (initialDocument === committed.current) return;
        if (docRef.current !== committed.current) return;
        committed.current = initialDocument;
        setDoc(initialDocument);
    }, [initialDocument]);

    function mutate(next: CanvasCutDocument, record = true) {
        if (remote.remote) {
            setNotice("其他人正在编辑此节点");
            return false;
        }
        const previous = docRef.current;
        if (next === previous) return false;
        canvasEditLeases.input(canvasId, nodeId);
        if (record) {
            setPast((items) => [...items.slice(-49), previous]);
            setFuture([]);
        }
        docRef.current = next;
        setDoc(next);
        return true;
    }

    /** 异步任务回写前等待服务端授予编辑租约（空闲释放后会自动重新申请）。 */
    async function ensureWriteLease() {
        let state = canvasEditLeases.state(canvasId, nodeId);
        if (!state.typing && !state.acquiring) await canvasEditLeases.retry(canvasId, nodeId);
        const deadline = Date.now() + 8000;
        while (state.acquiring || (!state.typing && !state.remote && !state.error)) {
            if (Date.now() > deadline) break;
            await new Promise((resolve) => setTimeout(resolve, 100));
            state = canvasEditLeases.state(canvasId, nodeId);
        }
        if (state.remote) throw new Error("其他人正在编辑此节点，状态稍后自动刷新");
        if (!state.typing) throw new Error(state.error || "尚未取得编辑权限，请重试保存");
    }

    function cutEdit(edit: CutEdit) {
        if (edit.type === "caption") return;
        if (edit.type === "framing" || edit.type === "framingKey") setFramePreview(undefined);
        setPlaying(false);
        mutate(editCanvasCutDocument(docRef.current, edit));
    }

    function undo() {
        if (locked) return;
        const previous = past.at(-1);
        if (!previous) return;
        setPast((items) => items.slice(0, -1));
        setFuture((items) => [docRef.current, ...items]);
        setDoc(previous);
    }

    function redo() {
        if (locked) return;
        const next = future[0];
        if (!next) return;
        setFuture((items) => items.slice(1));
        setPast((items) => [...items.slice(-49), docRef.current]);
        setDoc(next);
    }

    function seek(timeMs: number) {
        setPlaying(false);
        setPosition(Math.max(0, Math.min(duration, Math.round(timeMs))));
    }

    function run(label: string, work: (signal: AbortSignal, report: (text: string, percent?: number) => void) => Promise<void>) {
        if (active.current) return;
        const controller = new AbortController();
        active.current = controller;
        const report = (text: string, percent?: number) => {
            if (controller.signal.aborted) return;
            setJob({ label: text, percent, controller });
            mixStore.setState(percent === undefined ? { kind: "indeterminate", label: text } : { kind: "determinate", label: text, percent });
        };
        report(label);
        void work(controller.signal, report)
            .catch((error) => {
                if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : String(error));
            })
            .finally(() => {
                if (active.current === controller) {
                    active.current = null;
                    setJob(undefined);
                    mixStore.setState(null);
                }
            });
    }

    async function close() {
        if (active.current) {
            setNotice("有任务正在进行，请先取消或等待完成");
            return;
        }
        commitNow();
        try {
            await onFlush();
            onClose();
        } catch (error) {
            setNotice(error instanceof Error ? error.message : "保存失败，请重试");
        }
    }

    function pickFile(role: "source" | "overlay" | "audio", atMs = 0) {
        if (locked) return;
        importRole.current = role;
        importAt.current = atMs;
        fileInput.current?.click();
    }

    async function addFiles(files: File[], role: "source" | "overlay" | "audio" = "source", atMs = 0) {
        if (locked || !files.length) return;
        const before = docRef.current;
        const session = captureUserSession();
        const lease = canvasEditLeases.session();
        const added: CutAsset[] = [];
        try {
            if (role !== "source" && files.length !== 1) throw new Error("一次只能添加一个文件");
            for (const file of files) {
                if (session.version !== captureUserSession().version || lease !== canvasEditLeases.session()) throw new Error("账号或编辑会话已改变，素材未加入");
                const asset = await importCutFile(file, canvasId);
                if (asset.kind === "audio" && asset.durationMs > 180_000) {
                    await removeCutFile(asset).catch(() => undefined);
                    throw new Error("离线音轨不能超过 3 分钟，未加入剪辑");
                }
                added.push(asset);
            }
            if (docRef.current !== before) throw new Error("稿件已改变，素材未加入");
            let next = before;
            for (const asset of added) next = upsertCanvasCutSource(next, asset);
            if (role === "source") {
                for (const asset of added) {
                    if (asset.kind === "video" && asset.durationMs) next = withConnectedCanvasCutClip(next, asset);
                }
                const audio = added.find((item) => item.kind === "audio");
                if (audio && !next.cut.music) next = editCanvasCutDocument(next, { type: "music", music: { asset: audio, startMs: 0, volume: 0.25 } });
            } else if (role === "audio") {
                const asset = added[0];
                if (asset.kind !== "audio" || !asset.durationMs) throw new Error("请选择音频文件");
                next = editCanvasCutDocument(next, { type: "music", music: { asset, startMs: Math.max(0, Math.min(atMs, canvasCutDuration(next) - 1)), volume: 0.25 } });
            } else {
                const asset = added[0];
                if (asset.kind === "audio") throw new Error("画中画需要视频或图片");
                const startMs = Math.max(0, Math.min(atMs, Math.max(0, canvasCutDuration(next) - 1)));
                const sourceDuration = asset.kind === "image" ? 5000 : asset.durationMs || 5000;
                next = editCanvasCutDocument(next, {
                    type: "overlay",
                    overlay: {
                        id: crypto.randomUUID(),
                        asset,
                        startMs,
                        durationMs: Math.min(sourceDuration, Math.max(MIN_CUT_MS, canvasCutDuration(next) - startMs)),
                        corner: "tr",
                        scale: 0.35,
                    },
                });
            }
            if (next !== before) mutate(next);
            setSelectedSource(added[0]?.id);
            if (role === "overlay") setTab("picture");
        } catch (error) {
            for (const asset of added) await removeCutFile(asset).catch(() => undefined);
            setNotice(error instanceof Error ? error.message : "素材未能加入");
        }
    }

    function addTitleCard(atMs: number, text: string, durationMs: number) {
        if (locked || !text.trim()) return;
        const before = docRef.current;
        const session = captureUserSession();
        const lease = canvasEditLeases.session();
        run("正在本机制作字卡…", async (signal) => {
            const file = await createCutTitleCard(text.trim(), durationMs, before.ratio, signal, before.resolution ?? "1080p");
            signal.throwIfAborted();
            const asset = await importCutFile(file, canvasId);
            if (docRef.current !== before || session.version !== captureUserSession().version || lease !== canvasEditLeases.session()) {
                await removeCutFile(asset).catch(() => undefined);
                throw new Error("稿件、账号或编辑会话已改变，字卡未插入");
            }
            const withSource = upsertCanvasCutSource(before, asset);
            const next = editCanvasCutDocument(withSource, {
                type: "insert",
                atMs: Math.max(0, Math.min(Math.round(atMs), canvasCutDuration(before))),
                clip: wholeClip(asset, crypto.randomUUID()),
                rightId: crypto.randomUUID(),
            });
            if (next === withSource) throw new Error("字卡未插入时间线");
            mutate(next);
            seek(atMs);
        });
    }

    async function addAudioLayerFile(file: File, role: "voice" | "ambience") {
        if (locked) return;
        const before = docRef.current;
        const session = captureUserSession();
        const lease = canvasEditLeases.session();
        let asset: CutAsset | undefined;
        try {
            asset = await importCutFile(file, canvasId);
            if (asset.kind !== "audio" || !asset.durationMs) throw new Error("请选择可读取的音频文件");
            if (docRef.current !== before || session.version !== captureUserSession().version || lease !== canvasEditLeases.session()) throw new Error("稿件、账号或编辑会话已改变，音轨未加入");
            let next = upsertCanvasCutSource(before, asset);
            next = editCanvasCutDocument(next, {
                type: "audioLayer",
                layer: { id: `layer-${crypto.randomUUID()}`, role, asset, startMs: Math.max(0, Math.min(position, Math.max(0, canvasCutDuration(next) - 1))), volume: 0.5 },
            });
            mutate(next);
            setSelectedSource(asset.id);
        } catch (error) {
            if (asset) await removeCutFile(asset).catch(() => undefined);
            setNotice(error instanceof Error ? error.message : "音轨未能加入");
        }
    }

    async function separate() {
        if (locked || !source || source.kind !== "audio") return;
        const before = docRef.current;
        const session = captureUserSession();
        const lease = canvasEditLeases.session();
        const target = source;
        run("正在本机分离声音…", async (signal, report) => {
            const outputs = await separateAudioLocally(await cutAssetBlob(target, canvasId), stemChoice, signal, (progress) => {
                const labels = { reading: "正在解码声音…", model: "正在读取分离模型…", inference: "正在本机分离声音…", saving: "正在保存分离音轨…" } as const;
                report(labels[progress.phase], progress.percent);
            });
            let latest = before;
            for (const { stem, blob } of outputs) {
                signal.throwIfAborted();
                if (docRef.current !== latest || session.version !== captureUserSession().version || lease !== canvasEditLeases.session()) {
                    throw new Error("账号、稿件或权限已改变，分离结果未使用");
                }
                await ensureWriteLease();
                if (docRef.current !== latest) throw new Error("稿件已改变，分离结果未回写");
                const saved = await storeDerivedAudio(nodeId, target, stem, blob, session);
                if (docRef.current !== latest) throw new Error("稿件已改变，分离结果未回写");
                latest = upsertCanvasCutSource(latest, saved);
                setSeparated((items) => [...items, { blob, durationMs: saved.durationMs, asset: saved }]);
                mutate(latest);
                setNotice(`已生成${stem === "vocals" ? "人声" : "伴奏"}，可在声音面板送到片段`);
            }
        });
    }

    function attachStem(blob: Blob, durationMs: number) {
        if (locked) return;
        const picked = separated.find((item) => item.blob === blob && item.durationMs === durationMs);
        if (!picked || !clip) {
            setNotice("请先选择要回写音轨的画面片段");
            return;
        }
        commitNow();
        try {
            placeCutStems(nodeId, docRef.current, clip.id, [picked.asset]);
            setNotice(`已把${picked.asset.stem === "vocals" ? "人声" : "伴奏"}回写到片段并降低原声`);
        } catch (error) {
            setNotice(error instanceof Error ? error.message : "音轨未回写");
        }
    }

    function makeMix() {
        if (locked) return;
        if (mixUrl) {
            setMixUrl("");
            return;
        }
        const before = docRef.current;
        run("正在生成混音试听…", async (signal, report) => {
            const audio = await renderCutPreviewAudio(before.cut, canvasId, signal, (done, total) => report("正在生成成片混音…", done < 0 ? undefined : Math.round((done / Math.max(1, total)) * 95)));
            signal.throwIfAborted();
            if (docRef.current !== before) {
                setNotice("稿件已改变，试听混音未更新");
                return;
            }
            const url = URL.createObjectURL(audio);
            setMixUrl(url);
            setPosition(0);
            setPlaying(true);
        });
    }

    function recognize() {
        if (locked || !docRef.current.cut.clips.length) return;
        const before = docRef.current;
        const session = captureUserSession();
        const lease = canvasEditLeases.session();
        run("正在准备离线字幕…", async (signal, report) => {
            const audio = await renderCutPreviewAudio({ ...before.cut, captions: [], texts: [] }, canvasId, signal, (done, total) => report("正在本机混合声音…", done < 0 ? undefined : Math.round((done / Math.max(1, total)) * 17)));
            signal.throwIfAborted();
            const { transcribeCutAudio } = await import("./cut-offline-model");
            const cues = await transcribeCutAudio(audio, { model: "whisper-tiny-en", language: "en" }, signal, ({ label, percent }) => report(label, percent === undefined ? undefined : 18 + Math.floor(percent * 0.8)), canvasCutDuration(before));
            signal.throwIfAborted();
            if (docRef.current !== before || session.version !== captureUserSession().version || lease !== canvasEditLeases.session()) {
                throw new Error("识别已完成，但稿件、账号或权限已改变，未覆盖当前字幕");
            }
            await ensureWriteLease();
            if (docRef.current !== before) throw new Error("识别已完成，但稿件已改变，未覆盖当前字幕");
            mutate({ ...before, captionLanguage: "en", captionModel: "whisper-tiny-en", cut: { ...before.cut, captions: cues } });
            setTab("captions");
            setNotice(`已生成 ${cues.length} 条英语字幕`);
        });
    }

    async function loadLut(file: File) {
        if (locked) return;
        if (file.size > 8 * 1024 * 1024) {
            setNotice("LUT 文件不能大于 8 MiB");
            return;
        }
        const session = captureUserSession();
        try {
            const raw = await file.text();
            const parsed = parseCutLutCube(raw);
            if (parsed.size < 2 || parsed.size > 64) throw new Error("LUT 尺寸需在 2 到 64 之间");
            const uploaded = await uploadMediaFile(new File([raw], file.name, { type: "application/octet-stream" }), "image", undefined, { expectedUserId: session.userId });
            const resourceId = uploaded.storageKey ? resourceIdFromStorageKey(uploaded.storageKey) : undefined;
            if (!resourceId || session.version !== captureUserSession().version) throw new Error("LUT 上传未成功，请重试");
            const asset: CutAsset = { id: `lut-${crypto.randomUUID()}`, origin: "canvas", name: file.name, durationMs: 0, kind: "image", resourceId, storageKey: uploaded.storageKey };
            const next = upsertCanvasCutSource(docRef.current, asset);
            mutate({ ...next, lut: { name: file.name, resourceId, size: parsed.size, intensity: 1 } });
        } catch (error) {
            setNotice(error instanceof Error ? error.message : "LUT 未能读取");
        }
    }

    function exportMovie(download: boolean) {
        if (locked || !docRef.current.cut.clips.length) return;
        commitNow();
        const before = docRef.current;
        const session = captureUserSession();
        const lease = canvasEditLeases.session();
        run("正在准备成片…", async (signal, report) => {
            let lut: { cube: string } | undefined;
            if (before.lut) {
                const asset = before.sources.find((item) => item.resourceId === before.lut?.resourceId);
                if (!asset) throw new Error("LUT 文件引用缺失，请重新选择");
                const parsed = parseCutLutCube(await (await cutAssetBlob(asset, canvasId)).text());
                if (parsed.size !== before.lut.size) throw new Error("LUT 尺寸与稿件不一致，请重新选择");
                lut = { cube: scaleCutLutCube(parsed, before.lut.intensity ?? 1) };
            }
            const result = await renderEpisodeCut(
                before.cut,
                canvasId,
                before.ratio,
                signal,
                (progress) => {
                    if (progress.kind === "determinate") report(progress.label, progress.percent);
                    else report(progress.label);
                },
                false,
                { ...cutStyle(before), lut, roundTripSource: !download },
            );
            signal.throwIfAborted();
            if (download) {
                downloadCutFile(result.blob, `${nodeTitle || "剪辑"}.mp4`);
                setNotice("成片已下载");
                return;
            }
            const size = result as { blob: Blob; durationMs: number; width?: number; height?: number };
            if (!size.width || !size.height) throw new Error("成片尺寸无效，未回写画布");
            if (docRef.current !== before || session.version !== captureUserSession().version || lease !== canvasEditLeases.session()) {
                throw new Error("成片已生成，但账号、稿件或权限已改变，未回写画布");
            }
            await ensureWriteLease();
            if (docRef.current !== before) throw new Error("成片已生成，但稿件已改变，未回写画布");
            report("正在保存成片到画布…", 99);
            await attachCutOutput(nodeId, { blob: result.blob, durationMs: result.durationMs, width: size.width, height: size.height }, session);
            setNotice("成片已导出到画布");
        });
    }

    function removeSource(asset: CutAsset) {
        if (locked) return;
        const next = removeSourceFromDocument(docRef.current, asset);
        if (next === docRef.current) return;
        mutate(next);
        if (asset.origin === "file") void removeCutFile(asset).catch(() => setNotice("本机素材副本暂时无法清理"));
        if (selectedSource === asset.id) setSelectedSource(undefined);
    }

    function addFramingKey() {
        if (!focus) return;
        const offset = Math.max(0, position - focus.start);
        const sourceMs = sourceAt(focus.clip, offset);
        cutEdit({ type: "framingKey", id: focus.clip.id, sourceMs, framing: cutFramingAt(focus.clip, sourceMs) });
    }

    const closeRef = useRef(close);
    closeRef.current = close;
    const undoRef = useRef(undo);
    undoRef.current = undo;
    const redoRef = useRef(redo);
    redoRef.current = redo;
    const removeRef = useRef(() => {
        if (focus && !locked) cutEdit({ type: "remove", id: focus.clip.id });
    });
    removeRef.current = () => {
        if (focus && !locked) cutEdit({ type: "remove", id: focus.clip.id });
    };

    useEffect(() => {
        function onKey(event: KeyboardEvent) {
            const target = event.target as HTMLElement | null;
            const typing = Boolean(target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable));
            if (event.key === "Escape") {
                event.preventDefault();
                void closeRef.current();
                return;
            }
            if (typing) return;
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
                event.preventDefault();
                if (event.shiftKey) redoRef.current();
                else undoRef.current();
                return;
            }
            if ((event.key === "Delete" || event.key === "Backspace") && !event.metaKey && !event.ctrlKey) {
                event.preventDefault();
                removeRef.current();
            }
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    const embedded = separated.map((item) => ({ id: item.asset.id, audio: item.blob, durationMs: item.durationMs, asset: item.asset }));

    return (
        <div
            data-canvas-clip-desk=""
            className="fixed inset-0 z-50 flex bg-black/40 p-2"
            onPointerDown={(event) => {
                if (event.target === event.currentTarget) void close();
            }}
        >
            <div
                className="canvas-cut-desk mx-auto w-full max-w-[1600px] overflow-hidden rounded-lg border"
                role="dialog"
                aria-modal="true"
                aria-label={`剪辑台 ${nodeTitle || "剪辑"}`}
                style={{ borderColor: "var(--cut-border)", height: fullscreen ? "calc(100dvh - 16px)" : "min(92dvh, 1020px)" }}
                ref={root}
            >
                <header className="cut-header">
                    <button className="cut-icon-button" type="button" title="返回画布" aria-label="返回画布" onClick={() => void close()}>
                        <ArrowLeft className="size-4" />
                    </button>
                    <strong className="min-w-0 truncate text-sm font-semibold">{nodeTitle || "剪辑"}</strong>
                    <span className="cut-muted hidden truncate sm:block" role="status">
                        {remote.remote ? "其他人正在编辑此节点" : !canWrite ? "正在取得编辑权限" : notice || "修改自动保存到画布"}
                    </span>
                    {remote.error && (
                        <button className="cut-button" type="button" onClick={() => void canvasEditLeases.retry(canvasId, nodeId)}>
                            重新获取权限
                        </button>
                    )}
                    <div className="ml-auto flex items-center gap-1">
                        <input
                            ref={fileInput}
                            type="file"
                            className="sr-only"
                            accept="video/*,audio/*,image/*"
                            multiple
                            aria-label="导入素材"
                            disabled={locked}
                            onChange={(event) => {
                                const files = [...(event.target.files ?? [])];
                                event.target.value = "";
                                const role = importRole.current;
                                importRole.current = "source";
                                void addFiles(files, role, importAt.current);
                            }}
                        />
                        <button className="cut-button" type="button" disabled={locked} onClick={() => pickFile("source")}>
                            <Upload className="size-3.5" />
                            <span>导入</span>
                        </button>
                        <button
                            className="cut-button"
                            type="button"
                            disabled={locked}
                            onClick={() => {
                                commitNow();
                                onPickAssets();
                            }}
                        >
                            <FolderOpen className="size-3.5" />
                            <span>画布素材</span>
                        </button>
                        <button className="cut-button" type="button" disabled={!doc.cut.clips.length || locked} onClick={() => setFullscreen(!fullscreen)}>
                            {fullscreen ? "还原" : "专注"}
                        </button>
                        <button className="cut-button" type="button" disabled={!doc.cut.clips.length || locked} aria-label="仅导出 MP4" title="下载 MP4" onClick={() => exportMovie(true)}>
                            <Download className="size-3.5" />
                        </button>
                        <button className="cut-button" type="button" data-variant="primary" disabled={!doc.cut.clips.length || locked} onClick={() => exportMovie(false)}>
                            导出到画布
                        </button>
                    </div>
                </header>
                {job && (
                    <div className="cut-job" role="status">
                        <span>{job.label}</span>
                        <progress max={100} value={job.percent} />
                        <button
                            type="button"
                            className="cut-button"
                            onClick={() => {
                                job.controller.abort();
                                setJob(undefined);
                            }}
                        >
                            取消
                        </button>
                    </div>
                )}
                {notice && (
                    <div className="cut-notice" role="status">
                        {notice}
                    </div>
                )}
                <div className="cut-workspace">
                    <aside className="cut-pool thin-scrollbar" aria-label="素材库">
                        <h2 className="cut-heading">素材 · {doc.sources.length}</h2>
                        {doc.sources.map((asset) => (
                            <SourceRow
                                key={asset.id}
                                asset={asset}
                                busy={locked}
                                selected={asset.id === source?.id}
                                select={() => setSelectedSource(asset.id)}
                                add={() => {
                                    if (asset.kind === "video") cutEdit({ type: "append", clip: wholeClip(asset, crypto.randomUUID()) });
                                    if (asset.kind === "audio") cutEdit({ type: "music", music: { asset, startMs: 0, volume: 0.2 } });
                                }}
                                remove={() => removeSource(asset)}
                            />
                        ))}
                        {!doc.sources.length && <p className="cut-muted">导入媒体或从画布添加素材，开始剪辑。</p>}
                        {source && source.kind === "audio" && (
                            <div className="cut-section">
                                <h3 className="cut-heading">声音分离</h3>
                                <AudioStemChooser
                                    selection={stemChoice}
                                    disabled={locked}
                                    onSelect={(value) => {
                                        if (value) setStemChoice(value);
                                    }}
                                />
                                <button className="cut-button" type="button" disabled={locked} onClick={() => void separate()}>
                                    <WandSparkles className="size-3.5" />
                                    本机分离
                                </button>
                            </div>
                        )}
                        <SoundRow doc={doc} embedded={embedded} selected={clip ? [clip.id] : []} onStems={(blob, name) => downloadCutFile(blob, name)} onAttach={(blob, durationMs) => attachStem(blob, durationMs)} />
                    </aside>
                    <section className="cut-preview" aria-label="预览">
                        <DeskPreview
                            doc={doc}
                            sourceStates={states}
                            time={position}
                            playing={playing}
                            muted={muted}
                            mixUrl={mixUrl}
                            mixTask={mixStore}
                            onMixCancel={() => {
                                active.current?.abort();
                                setJob(undefined);
                            }}
                            onTime={(value) => setPosition(value)}
                            onPlaying={setPlaying}
                            onMuted={setMuted}
                            onError={(text) => {
                                setNotice(text);
                                message.error(text);
                            }}
                        />
                    </section>
                    <aside className="cut-inspector thin-scrollbar" aria-label="属性">
                        <div className="cut-tabs" role="tablist">
                            {(
                                [
                                    ["picture", "画面", SlidersHorizontal],
                                    ["audio", "声音", Volume2],
                                    ["captions", "字幕", Captions],
                                    ["settings", "输出", Save],
                                ] as const
                            ).map(([id, name, Icon]) => (
                                <button type="button" className="cut-tab" role="tab" aria-selected={tab === id} key={id} onClick={() => setTab(id)}>
                                    <Icon className="size-3.5" />
                                    {name}
                                </button>
                            ))}
                        </div>
                        <div className="min-h-0 flex-1 overflow-auto thin-scrollbar">
                            {tab === "picture" &&
                                (clip ? (
                                    <CutPictureTools
                                        clip={clip}
                                        framing={framePreview ?? cutFramingAt(clip, sourceAt(clip, Math.max(0, position - (focus?.start ?? 0))))}
                                        sourceMs={sourceAt(clip, Math.max(0, position - (focus?.start ?? 0)))}
                                        disabled={locked}
                                        onChange={cutEdit}
                                        onPreview={setFramePreview}
                                    />
                                ) : (
                                    <p className="cut-muted p-3">先在时间线加入并选中一个画面片段，再调整构图和速度。</p>
                                ))}
                            {tab === "audio" && (
                                <>
                                    <AudioSettings
                                        doc={doc}
                                        editing={canWrite}
                                        disabled={locked}
                                        change={(value) => mutate(value)}
                                        onMusic={(asset) => cutEdit({ type: "music", music: doc.cut.music && doc.cut.music.asset.id === asset.id ? { ...doc.cut.music, asset } : { asset, startMs: 0, volume: 0.25 } })}
                                        onSeek={seek}
                                    />
                                    <CutAudioTools
                                        cut={doc.cut}
                                        clip={clip}
                                        first={layout[0]?.clip.id === clip?.id}
                                        duration={duration}
                                        disabled={locked}
                                        rendered={Boolean(mixUrl)}
                                        onChange={cutEdit}
                                        onImport={(file, kind) => {
                                            if (kind === "audio") void addFiles([file], "audio", position);
                                            else void addAudioLayerFile(file, kind);
                                        }}
                                        onMix={makeMix}
                                    />
                                </>
                            )}
                            {tab === "captions" && (
                                <>
                                    <CaptionPanel
                                        doc={doc}
                                        cues={transcript}
                                        duration={duration}
                                        editing={canWrite}
                                        disabled={locked}
                                        transcribing={Boolean(job && job.label.includes("字幕"))}
                                        onTranscribe={recognize}
                                        onChange={(cues) => cutEdit({ type: "captions", cues })}
                                        onSelect={(ms, id) => {
                                            setPosition(ms);
                                            setSelectedCue(id);
                                        }}
                                        onCaptionStyle={(change) => mutate({ ...doc, ...change })}
                                        onImport={(file) => {
                                            void file
                                                .text()
                                                .then((text) => {
                                                    const next = importCutSrt(text, transcript, Math.max(1, duration));
                                                    cutEdit({ type: "captions", cues: next });
                                                    setNotice(`已导入 ${next.length} 条字幕`);
                                                })
                                                .catch((error) => setNotice(error instanceof Error ? error.message : "字幕文件无法读取"));
                                        }}
                                    />
                                </>
                            )}
                            {tab === "settings" && (
                                <>
                                    <SettingsPanel doc={doc} editing={canWrite} disabled={locked} change={(value) => mutate(value)} onImportLut={(file) => void loadLut(file)} />
                                    <TransitionEditor clips={clips} disabled={locked} transitions={doc.transitions ?? []} onChange={(transitions) => cutEdit({ type: "transitions", transitions })} />
                                    <div className="cut-section">
                                        <h3 className="cut-heading">画中画</h3>
                                        <CutOverlayTools overlay={cutOverlays(doc.cut)[0] ?? null} duration={duration} disabled={locked} onImport={() => pickFile("overlay", position)} onChange={cutEdit} />
                                    </div>
                                </>
                            )}
                        </div>
                    </aside>
                    <CutTimeline
                        storageKey={canvasId}
                        layout={layout}
                        active={focus}
                        position={Math.min(position, duration)}
                        duration={duration}
                        music={doc.cut.music}
                        layers={doc.cut.audioLayers}
                        overlay={cutOverlays(doc.cut)[0] ?? null}
                        cues={transcript}
                        disabled={locked}
                        undo={undo}
                        redo={redo}
                        canUndo={past.length > 0}
                        canRedo={future.length > 0}
                        onSeek={seek}
                        onKeyframe={(ms) => setPosition(ms)}
                        onChange={(edit) => cutEdit(edit as CutEdit)}
                        onImport={(file, kind, time) => {
                            if (kind === "overlay") void addFiles([file], "overlay", time);
                            else void addFiles([file], "audio", time);
                        }}
                        onSourceAudio={(time) => {
                            seek(time);
                            setTab("audio");
                        }}
                        onSetKey={addFramingKey}
                        onMoveCue={(cue, startMs) => cutEdit({ type: "captions", cues: moveCutCue(transcript, cue, startMs, Math.max(1, duration)) })}
                        onTitleCard={(atMs, text, durationMs) => addTitleCard(atMs, text, durationMs)}
                        onOverlay={() => pickFile("overlay", position)}
                        onMusic={() => pickFile("audio", position)}
                        onLayer={() => setTab("audio")}
                        onCaption={(start, id) => {
                            setPosition(start);
                            setSelectedCue(id);
                            setTab("captions");
                        }}
                    />
                </div>
            </div>
        </div>
    );
}
