import assert from "node:assert/strict";
import test from "node:test";

import { CanvasNodeType, type CanvasNodeData } from "../../types/canvas.ts";
import {
    applyCanvasCutTranscription,
    canvasCutAssetFromNode,
    canvasCutDuration,
    canvasCutRatioFromSize,
    editCanvasCutDocument,
    emptyCanvasCutDocument,
    finishCutRequest,
    placeCanvasCutStems,
    pruneCanvasCutDeletedSources,
    readCanvasCutDocument,
    reconcileConnectedCanvasCutSources,
    upsertCanvasCutSource,
    withConnectedCanvasCutClip,
    withInitialCanvasCutClip,
    type CanvasCutStemAsset,
} from "./canvas-cut.ts";
import { cutLayoutWithTransitions } from "../cut/cut-transition.ts";
import * as desk from "./canvas-cut.ts";
import * as transitions from "../cut/cut-transition.ts";
import { cutCaptionFrameSpans } from "../cut/cut-captions.ts";

function link(id: string, durationMs = 2000, kind: "audio" | "video" | "image" = "audio") {
    return { connectionId: id, asset: { id, nodeId: id, name: id, resourceId: `${id}-${durationMs}`, durationMs, kind, origin: "canvas" as const } };
}

test("中间配音反复重拖复用空位，长源跨过空位时不叠播", () => {
    const links = [link("a"), link("b"), link("c")];
    let doc = reconcileConnectedCanvasCutSources(emptyCanvasCutDocument(), links);
    for (let i = 0; i < 3; i++) {
        const deleted = editCanvasCutDocument(doc, { type: "removeAudioLayer", id: doc.cut.audioLayers![1].id });
        assert.equal(upsertCanvasCutSource(deleted, link("a", 6000).asset).cut.audioLayers![1].startMs, 6000);
        doc = reconcileConnectedCanvasCutSources(deleted, links, new Set(["b"]));
        assert.deepEqual(
            doc.cut.audioLayers?.map((l) => l.startMs),
            [0, 2000, 4000],
        );
    }
});

test("越界的配音配乐画中画不替换为尾帧", () => {
    const doc = reconcileConnectedCanvasCutSources(emptyCanvasCutDocument(), [link("a", 9000), link("v", 9000, "video")]);
    const layer = { ...doc.cut.audioLayers![0], inMs: 6000, outMs: 9000 };
    doc.cut.audioLayers = [layer];
    doc.cut.music = { ...layer };
    doc.cut.overlays = [{ asset: doc.cut.clips[0].asset, startMs: 0, inMs: 6000, durationMs: 3000, corner: "tr", scale: 0.35 }];
    const { cut } = upsertCanvasCutSource(upsertCanvasCutSource(doc, link("a").asset), link("v", 2000, "video").asset);
    assert.deepEqual([cut.music, cut.audioLayers, cut.overlays], [null, [], []]);
});

test("晚到视频插回图片前，自由轨换长源推开碰撞片段", () => {
    const b = link("b", 3000, "image");
    const waiting = reconcileConnectedCanvasCutSources(emptyCanvasCutDocument(), [link("a", 0, "video"), b]);
    const doc = reconcileConnectedCanvasCutSources(waiting, [link("a", 2000, "video"), b]);
    assert.deepEqual(
        doc.cut.clips.map((c) => c.asset.id),
        ["a", "b"],
    );
    doc.cut.clips.forEach((c, i) => (c.startMs = i * 2000));
    assert.equal(upsertCanvasCutSource(doc, link("a", 5000, "video").asset).cut.clips[1].startMs, 5000);
});

test("移除转场恢复重叠区原字幕和被压短的字幕", () => {
    for (const cues of [
        [{ id: "a", text: "a", startMs: 800, endMs: 900 }],
        [{ id: "a", text: "a", startMs: 0, endMs: 1100 }],
        [
            { id: "a", text: "a", startMs: 0, endMs: 950 },
            { id: "b", text: "b", startMs: 1100, endMs: 1500 },
        ],
        [
            { id: "a", text: "a", startMs: 0, endMs: 900 },
            { id: "b", text: "b", startMs: 1000, endMs: 1500 },
        ],
    ]) {
        const shifted = transitions.shiftTransitionCaptions(cues, 1000, 300)!;
        assert.deepEqual(
            transitions.shiftTransitionCaptions(shifted, 700, -300)?.map((c) => [c.startMs, c.endMs]),
            cues.map((c) => [c.startMs, c.endMs]),
        );
    }
});

test("晚到配音按连接顺序插回，主动重拖与刷新区别处理", () => {
    const links = ["a", "b", "c"].map((id) => ({ connectionId: id, asset: { id, nodeId: id, resourceId: id, name: id, kind: "audio" as const, origin: "canvas" as const, durationMs: 2000 } }));
    const waiting = reconcileConnectedCanvasCutSources(
        emptyCanvasCutDocument(),
        links.map((l, i) => (i === 1 ? { ...l, asset: { ...l.asset, durationMs: 0 } } : l)),
    );
    const doc = reconcileConnectedCanvasCutSources(waiting, links);
    assert.deepEqual(
        doc.cut.audioLayers?.map((l) => [l.asset.id, l.startMs]),
        [
            ["a", 0],
            ["b", 2000],
            ["c", 4000],
        ],
    );
    const deleted = { ...doc, cut: { ...doc.cut, audioLayers: [] } };
    assert.equal(reconcileConnectedCanvasCutSources(deleted, links), deleted);
    const restored = reconcileConnectedCanvasCutSources(deleted, links, new Set(["b"]));
    assert.deepEqual(
        restored.cut.audioLayers?.map((l) => l.asset.id),
        ["b"],
    );
});

test("已连线的视频主动重拖可恢复，换短源不重复末尾", () => {
    const asset = canvasCutAssetFromNode(node(CanvasNodeType.Video, { storageKey: "resource:v", durationMs: 9000 }))!;
    const links = [{ connectionId: "v", asset }];
    const doc = reconcileConnectedCanvasCutSources(emptyCanvasCutDocument(), links);
    const split = editCanvasCutDocument(doc, { type: "splitEqual", id: doc.cut.clips[0].id, newIds: ["b", "c"] });
    const changed = upsertCanvasCutSource(split, { ...asset, resourceId: "new", durationMs: 2000 });
    assert.deepEqual(
        changed.cut.clips.map((c) => [c.inMs, c.outMs]),
        [[0, 2000]],
    );
    const removed = { ...doc, cut: { ...doc.cut, clips: [] } };
    assert.equal(reconcileConnectedCanvasCutSources(removed, links, new Set([asset.nodeId!])).cut.clips.length, 1);
});

test("转场保留字幕间隔边界，旧重叠字幕不重复计帧", () => {
    const cues = [
        { id: "a", text: "a", startMs: 0, endMs: 900 },
        { id: "b", text: "b", startMs: 1000, endMs: 1500 },
    ];
    const shifted = transitions.shiftTransitionCaptions(cues, 1000, 300);
    assert.deepEqual(
        shifted?.map((c) => [c.startMs, c.endMs]),
        [
            [0, 700],
            [700, 1200],
        ],
    );
    assert.equal(transitions.shiftTransitionCaptions([{ ...cues[0], startMs: 800 }, cues[1]], 1000, 300), null);
    assert.equal(
        cutCaptionFrameSpans([cues[0], { ...cues[1], startMs: 700 }], 1700).reduce((s, c) => s + c.frames, 0),
        51,
    );
});

test("转场预览按线性交叉淡化，混音试听时不叠原声", () => {
    assert.deepEqual(
        transitions.transitionAudioVolumes(0.25, 0.8, 0.4, false).map((x) => Math.round(x * 100)),
        [60, 10],
    );
    assert.deepEqual(transitions.transitionAudioVolumes(0.5, 1, 1, true), [0, 0]);
});

test("自动配音随换源和时长修正顺排，手动移动的配音保持位置", () => {
    const links = (durationMs: number, resourceId: string) =>
        ["a", "b", "c"].map((id) => ({
            connectionId: id,
            asset: { id, nodeId: id, resourceId: id === "a" ? resourceId : id, durationMs: id === "a" ? durationMs : 3000, kind: "audio" as const, origin: "canvas" as const, name: id },
        }));
    const doc = reconcileConnectedCanvasCutSources(emptyCanvasCutDocument(), links(3000, "old"));
    const moved = editCanvasCutDocument(doc, { type: "audioLayer", layer: { ...doc.cut.audioLayers![2], startMs: 15000 } });
    const next = reconcileConnectedCanvasCutSources(moved, links(8000, "new"));
    assert.deepEqual(
        next.cut.audioLayers?.map((x) => x.startMs),
        [0, 8000, 15000],
    );
    assert.deepEqual(
        reconcileConnectedCanvasCutSources(next, links(2000, "new")).cut.audioLayers?.map((x) => x.startMs),
        [0, 2000, 15000],
    );
});

test("同一片段 ID 换资源后不能执行旧请求", () => {
    const asset = canvasCutAssetFromNode(node(CanvasNodeType.Video, { storageKey: "resource:v1", durationMs: 4000 }))!;
    const clip = withInitialCanvasCutClip(emptyCanvasCutDocument(), asset).cut.clips[0];
    const request = { operation: "separate" as const, clipId: clip.id, assetId: asset.id, resourceId: asset.resourceId, inMs: clip.inMs, outMs: clip.outMs, speed: 1 };
    assert.equal(desk.cutRequestClip([clip], request), clip);
    assert.equal(desk.cutRequestClip([{ ...clip, outMs: 2000 }], request), undefined);
    assert.equal(desk.cutRequestClip([{ ...clip, speed: 2 }], request), undefined);
    assert.equal(desk.cutRequestClip([{ ...clip, asset: { ...asset, resourceId: "v2" } }], request), undefined);
});

test("混音和字幕仅接受原时间线及转场", () => {
    const input = emptyCanvasCutDocument();
    assert.ok(desk.sameCutAudioInput({ ...input }, input));
    assert.ok(!desk.sameCutAudioInput({ ...input, transitions: [] }, input));
    assert.ok(!desk.sameCutAudioInput({ ...input, cut: { ...input.cut } }, input));
});

test("仅轨道正文交给时间线处理，标题回退为普通文件导入", () => {
    for (const kind of ["audio", "overlay"]) {
        const type = kind === "audio" ? "audio/mpeg" : "video/mp4";
        assert.equal(desk.cutFileDropLane(`cut-lane-title`, kind, type, 3000), false);
        assert.equal(desk.cutFileDropLane(`cut-aux-lane`, kind, type, 3000), true);
    }
});

function node(type: CanvasNodeData["type"], metadata: CanvasNodeData["metadata"] = {}): CanvasNodeData {
    return { id: `${type}-node`, type, title: "素材", position: { x: 0, y: 0 }, width: 320, height: 180, metadata };
}

test("本机请求按顺序消费且迟到的回执不覆盖下一项", () => {
    const first = { id: "a", operation: "mix" as const };
    const second = { id: "b", operation: "exportAudio" as const };
    const next = finishCutRequest({ ...emptyCanvasCutDocument(), agentRequest: first, agentQueue: [second] }, first, "cancelled");
    assert.equal(next.agentRequest, second);
    assert.equal(finishCutRequest(next, first, "completed"), next);
    assert.deepEqual(
        finishCutRequest(next, second, "failed").agentResults?.map((result) => result.status),
        ["cancelled", "failed"],
    );
});

test("剪辑节点拖动带转场的片段时保留其他片段原有起点", () => {
    const asset = canvasCutAssetFromNode(node(CanvasNodeType.Video, { storageKey: "resource:video-1", durationMs: 4000 }));
    assert.ok(asset);
    const document = withInitialCanvasCutClip(emptyCanvasCutDocument(), asset);
    const first = document.cut.clips[0];
    const second = { ...first, id: "second" };
    const input = {
        ...document,
        cut: { ...document.cut, clips: [first, second] },
        transitions: [{ beforeClipId: first.id, afterClipId: second.id, kind: "dissolve" as const, durationMs: 500 }],
    };
    assert.equal(cutLayoutWithTransitions(input.cut.clips, input.transitions)[1].start, 3500);
    const moved = editCanvasCutDocument(input, { type: "position", id: first.id, startMs: 8000 });
    assert.equal(moved.cut.clips.find((clip) => clip.id === second.id)?.startMs, 3500);
    assert.equal(moved.cut.clips.find((clip) => clip.id === first.id)?.startMs, 8000);
    assert.equal(moved.transitions?.length ?? 0, 0);
});

test("字幕识别结果只写回启动识别时的时间轴", () => {
    const asset = canvasCutAssetFromNode(node(CanvasNodeType.Video, { storageKey: "resource:video-1", durationMs: 4000 }));
    assert.ok(asset);
    const input = withInitialCanvasCutClip(emptyCanvasCutDocument(), asset);
    const captions = [{ id: "cue", startMs: 100, endMs: 800, text: "对白" }];
    const moved = editCanvasCutDocument(input, { type: "position", id: input.cut.clips[0].id, startMs: 1000 });
    assert.equal(applyCanvasCutTranscription(moved, input, captions), null);
    assert.deepEqual(applyCanvasCutTranscription({ ...input, ratio: "9:16" }, input, captions)?.cut.captions, captions);
});

test("分离结果按片段时间入两条音轨，重试不叠加且原声静音", () => {
    const video = canvasCutAssetFromNode(node(CanvasNodeType.Video, { storageKey: "resource:video-1", durationMs: 10000 }));
    assert.ok(video);
    const document = withInitialCanvasCutClip(emptyCanvasCutDocument(), video);
    const clip = { ...document.cut.clips[0], inMs: 2000, outMs: 8000, speed: 2, startMs: 4000, volume: 0.7 };
    const input = { ...document, cut: { ...document.cut, clips: [clip] } };
    const vocal: CanvasCutStemAsset = { id: "vocals", origin: "canvas", kind: "audio", name: "人声", durationMs: 3000, stem: "vocals" };
    const instrumental: CanvasCutStemAsset = { ...vocal, id: "instrumental", name: "伴奏", durationMs: 3200, stem: "instrumental" };
    const result = placeCanvasCutStems(input, clip, [vocal, instrumental]);
    assert.equal(result.cut.clips[0].volume, 0);
    assert.deepEqual(
        result.cut.audioLayers?.map(({ role, startMs, outMs, volume }) => ({ role, startMs, outMs, volume })),
        [
            { role: "voice", startMs: 4000, outMs: 3000, volume: 0.7 },
            { role: "ambience", startMs: 4000, outMs: 3000, volume: 0.7 },
        ],
    );
    assert.equal(placeCanvasCutStems(result, clip, [vocal, instrumental]).cut.audioLayers?.length, 2);
    assert.equal(placeCanvasCutStems(input, { ...clip, inMs: 0 }, [vocal, instrumental]).cut, input.cut);
});

test("画布媒体节点转为剪辑素材时保留资源身份与来源节点", () => {
    const video = canvasCutAssetFromNode(node(CanvasNodeType.Video, { storageKey: "resource:video-1", content: "/api/resources/video-1/file", durationMs: 4000, naturalWidth: 1080, naturalHeight: 1920 }));
    assert.ok(video);
    assert.equal(video.origin, "canvas");
    assert.equal(video.resourceId, "video-1");
    assert.equal(video.nodeId, "video-node");
    assert.equal(video.kind, "video");
    assert.equal(video.durationMs, 4000);

    assert.equal(canvasCutAssetFromNode(node(CanvasNodeType.Text, { content: "纯文本" })), null);
    assert.equal(canvasCutAssetFromNode(node(CanvasNodeType.Audio, { content: "no-storage" })), null);
});

test("素材池去重且同一引用不产生新文档", () => {
    const asset = canvasCutAssetFromNode(node(CanvasNodeType.Video, { storageKey: "resource:video-1", durationMs: 4000 }));
    assert.ok(asset);
    const initial = emptyCanvasCutDocument();
    const withSource = upsertCanvasCutSource(initial, asset);
    assert.equal(withSource.sources.length, 1);
    assert.equal(upsertCanvasCutSource(withSource, asset), withSource);
    assert.equal(upsertCanvasCutSource(withSource, { ...asset, name: "改名" }).sources[0].name, "改名");
});

test("第一条视频进入主轨时按素材尺寸给出默认画幅", () => {
    const document = emptyCanvasCutDocument();
    const portrait = canvasCutAssetFromNode(node(CanvasNodeType.Video, { storageKey: "resource:video-1", durationMs: 4000, naturalWidth: 1080, naturalHeight: 1920 }));
    assert.ok(portrait);
    const next = withInitialCanvasCutClip(document, portrait);
    assert.equal(next.cut.clips.length, 1);
    assert.equal(next.ratio, "9:16");
    assert.equal(withInitialCanvasCutClip(next, portrait), next);

    const audio = canvasCutAssetFromNode(node(CanvasNodeType.Audio, { storageKey: "resource:audio-1", durationMs: 1000 }));
    assert.ok(audio);
    assert.equal(withInitialCanvasCutClip(document, audio).cut.clips.length, 0);
});

test("新连接的每个视频都进入时间线，同资源的两个视频节点不会互相覆盖", () => {
    const first = canvasCutAssetFromNode({ ...node(CanvasNodeType.Video, { storageKey: "resource:video-1", durationMs: 4000 }), id: "video-a" });
    const second = canvasCutAssetFromNode({ ...node(CanvasNodeType.Video, { storageKey: "resource:video-1", durationMs: 4000 }), id: "video-b" });
    assert.ok(first);
    assert.ok(second);
    let document = withConnectedCanvasCutClip(upsertCanvasCutSource(emptyCanvasCutDocument(), first), first);
    document = withConnectedCanvasCutClip(upsertCanvasCutSource(document, second), second);
    assert.equal(document.sources.length, 2);
    assert.equal(document.cut.clips.length, 2);
    assert.deepEqual(
        document.cut.clips.map((clip) => clip.asset.id),
        [first.id, second.id],
    );
    assert.equal(withConnectedCanvasCutClip(document, first), document);
});

test("连线视频首次自动上轨，用户删除片段后不会因重连同步反复加回", () => {
    const first = canvasCutAssetFromNode({ ...node(CanvasNodeType.Video, { storageKey: "resource:video-1", durationMs: 4000 }), id: "video-a" });
    const second = canvasCutAssetFromNode({ ...node(CanvasNodeType.Video, { storageKey: "resource:video-1", durationMs: 4000 }), id: "video-b" });
    assert.ok(first);
    assert.ok(second);
    const connections = [
        { connectionId: "conn-a", asset: first },
        { connectionId: "conn-b", asset: second },
    ];
    const document = reconcileConnectedCanvasCutSources(emptyCanvasCutDocument(), connections);
    assert.equal(document.sources.length, 2);
    assert.equal(document.cut.clips.length, 2);
    assert.equal(reconcileConnectedCanvasCutSources(document, connections), document);

    const afterDelete = { ...document, cut: { ...document.cut, clips: [document.cut.clips[0]!] } };
    assert.equal(reconcileConnectedCanvasCutSources(afterDelete, connections), afterDelete);
    const reconnected = reconcileConnectedCanvasCutSources(afterDelete, [...connections, { connectionId: "conn-c", asset: second }]);
    assert.equal(reconnected.cut.clips.length, 2);
});

test("连线音频按原音量独立上轨，纯音频也有时长，删除后不复活", () => {
    const asset = canvasCutAssetFromNode(node(CanvasNodeType.Audio, { storageKey: "resource:a", durationMs: 3000 }))!;
    const links = [
        { connectionId: "a", asset },
        { connectionId: "b", asset: { ...asset, id: "b", nodeId: "b", resourceId: "b" } },
    ];
    const doc = reconcileConnectedCanvasCutSources(emptyCanvasCutDocument(), links);
    assert.equal(canvasCutDuration(doc), 6000);
    assert.deepEqual(
        doc.cut.audioLayers?.map((layer) => layer.startMs),
        [0, 3000],
    );
    assert.deepEqual(
        doc.cut.audioLayers?.map((layer) => layer.volume),
        [1, 1],
    );
    const deleted = { ...doc, cut: { ...doc.cut, audioLayers: [] } };
    assert.equal(reconcileConnectedCanvasCutSources(deleted, links), deleted);
});

test("旧连线补入一次，改配乐不叠播，静帧不截短音频", () => {
    const asset = canvasCutAssetFromNode(node(CanvasNodeType.Audio, { storageKey: "resource:a", durationMs: 10000 }))!;
    const image = canvasCutAssetFromNode(node(CanvasNodeType.Image, { storageKey: "resource:i" }))!;
    const links = [
        { connectionId: "a", asset },
        { connectionId: "i", asset: image },
    ];
    const doc = reconcileConnectedCanvasCutSources({ ...emptyCanvasCutDocument(), sources: [asset], autoClipConnectionIds: ["a"] }, links);
    assert.equal(doc.cut.audioLayers?.length, 1);
    assert.equal(canvasCutDuration(doc), 10000);
    const music = editCanvasCutDocument(doc, { type: "music", music: { asset, startMs: 0, volume: 1 } });
    assert.equal(music.cut.audioLayers?.length, 0);
    assert.equal(reconcileConnectedCanvasCutSources(music, links), music);
});

test("节点换源后素材池和已剪片段引用同一新资源", () => {
    const asset = canvasCutAssetFromNode(node(CanvasNodeType.Video, { storageKey: "resource:v", durationMs: 4000 }))!;
    const doc = reconcileConnectedCanvasCutSources(emptyCanvasCutDocument(), [{ connectionId: "v", asset }]);
    const next = reconcileConnectedCanvasCutSources(doc, [{ connectionId: "v", asset: { ...asset, resourceId: "new", storageKey: "resource:new", durationMs: 2000 } }]);
    assert.equal(next.sources.length, 1);
    assert.equal(next.cut.clips[0].asset.resourceId, "new");
    assert.equal(next.cut.clips[0].outMs, 2000);
});

test("图片作为静帧，音视频时长晚到仍上轨", () => {
    const image = canvasCutAssetFromNode(node(CanvasNodeType.Image, { storageKey: "resource:i" }))!;
    const video = canvasCutAssetFromNode(node(CanvasNodeType.Video, { storageKey: "resource:v" }))!;
    const audio = canvasCutAssetFromNode(node(CanvasNodeType.Audio, { storageKey: "resource:a" }))!;
    const links = [image, video, audio].map((asset) => ({ connectionId: asset.id, asset }));
    const doc = reconcileConnectedCanvasCutSources(emptyCanvasCutDocument(), links);
    assert.equal(doc.cut.clips[0]?.outMs, 3000);
    const ready = reconcileConnectedCanvasCutSources(
        doc,
        links.map((link) => ({ ...link, asset: { ...link.asset, durationMs: link.asset.durationMs || 2000 } })),
    );
    assert.equal(ready.cut.clips.length, 2);
    assert.equal(ready.cut.audioLayers?.length, 1);
    assert.equal(ready.sources[1].durationMs, 2000);
});

test("已有画中画来源不重复进入主轨", () => {
    const asset = canvasCutAssetFromNode(node(CanvasNodeType.Video, { storageKey: "resource:v", durationMs: 2000 }))!;
    const doc = upsertCanvasCutSource(emptyCanvasCutDocument(), asset);
    doc.cut.overlays = [{ asset, corner: "tl", scale: 0.3, durationMs: 2000, startMs: 0 }];
    assert.equal(reconcileConnectedCanvasCutSources(doc, [{ asset, connectionId: "edge" }]).cut.clips.length, 0);
});

test("删除来源节点后清掉素材池、时间线片段以及其他引用", () => {
    const videoA = canvasCutAssetFromNode({ ...node(CanvasNodeType.Video, { storageKey: "resource:video-a", durationMs: 4000 }), id: "video-a" });
    const videoB = canvasCutAssetFromNode({ ...node(CanvasNodeType.Video, { storageKey: "resource:video-b", durationMs: 4000 }), id: "video-b" });
    const audio = canvasCutAssetFromNode({ ...node(CanvasNodeType.Audio, { storageKey: "resource:audio-a", durationMs: 1000 }), id: "audio-a" });
    assert.ok(videoA && videoB && audio);
    let document = reconcileConnectedCanvasCutSources(emptyCanvasCutDocument(), [
        { connectionId: "conn-a", asset: videoA },
        { connectionId: "conn-b", asset: videoB },
    ]);
    const [firstClip, secondClip] = document.cut.clips;
    assert.ok(firstClip && secondClip);
    document = {
        ...document,
        transitions: [{ beforeClipId: firstClip.id, afterClipId: secondClip.id, kind: "dissolve", durationMs: 200 }],
        cut: {
            ...document.cut,
            music: { asset: audio, startMs: 0, volume: 0.5 },
            audioLayers: [{ id: "layer-a", role: "voice", asset: audio, startMs: 0, volume: 1 }],
            overlay: { id: "overlay-b", asset: videoB, startMs: 0, durationMs: 1000, corner: "tl", scale: 0.5 },
        },
    };
    const pruned = pruneCanvasCutDeletedSources(document, new Set(["video-a", "audio-a"]));
    assert.deepEqual(
        pruned.sources.map((source) => source.nodeId),
        ["video-a"],
    );
    assert.deepEqual(
        pruned.cut.clips.map((clip) => clip.asset.nodeId),
        ["video-a"],
    );
    assert.equal(pruned.cut.overlay, null);
    assert.equal(pruned.cut.music?.asset.nodeId, "audio-a");
    assert.equal(pruned.cut.audioLayers?.length, 1);
    assert.equal(pruned.transitions, undefined);
    assert.equal(pruneCanvasCutDeletedSources(document, new Set(["video-a", "video-b", "audio-a"])), document);
});

test("画幅比例按最大公约数归一，非法尺寸不猜测", () => {
    assert.equal(canvasCutRatioFromSize(1920, 1080), "16:9");
    assert.equal(canvasCutRatioFromSize(1080, 1080), "1:1");
    assert.equal(canvasCutRatioFromSize(undefined, 1080), null);
    assert.equal(canvasCutRatioFromSize(0, 1080), null);
});

test("剪辑稿残缺时不做兼容猜测", () => {
    assert.equal(readCanvasCutDocument(undefined), null);
    assert.equal(readCanvasCutDocument({ version: 1, sources: [] }), null);
    assert.equal(readCanvasCutDocument({ version: 2, sources: [], cut: { clips: [], music: null } }), null);
    assert.ok(readCanvasCutDocument(emptyCanvasCutDocument()));
});
