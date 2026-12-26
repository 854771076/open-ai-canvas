import assert from "node:assert/strict";
import test from "node:test";

import { CanvasNodeType, type CanvasNodeData } from "../../types/canvas.ts";
import {
    applyCanvasCutTranscription,
    canvasCutAssetFromNode,
    canvasCutRatioFromSize,
    editCanvasCutDocument,
    emptyCanvasCutDocument,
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

function node(type: CanvasNodeData["type"], metadata: CanvasNodeData["metadata"] = {}): CanvasNodeData {
    return { id: `${type}-node`, type, title: "素材", position: { x: 0, y: 0 }, width: 320, height: 180, metadata };
}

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
