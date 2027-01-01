import { defaultModelCapabilityConfig } from "@/lib/model-capabilities";
import { expect, test } from "bun:test";

import { buildCanvasOperations } from "@/services/user-data-sync";
import type { CanvasProject } from "@/stores/canvas/use-canvas-store";
import { createModelChannel, defaultConfig, encodeChannelModel } from "@/stores/use-config-store";
import { agentAccountDefaults, applyCanvasProductionDefaults, canvasStyleDefaultsFromProfile } from "@/lib/canvas/production-defaults";
import { createStyleProfileSnapshot } from "@/lib/canvas/style-profile";

function canvas(patch: Partial<CanvasProject> = {}): CanvasProject {
    return {
        id: "canvas",
        title: "canvas",
        createdAt: "",
        updatedAt: "",
        nodes: [],
        connections: [],
        chatSessions: [],
        activeChatId: null,
        backgroundMode: "dots" as CanvasProject["backgroundMode"],
        showImageInfo: false,
        viewport: { x: 0, y: 0, k: 1 },
        previsScenes: [],
        ...patch,
    };
}

test("canvas productionDefaults changes are sent as a revision-guarded field", () => {
    const before = canvas();
    const defaults = {
        video: {
            modelSelection: { kind: "channel" as const, channelId: "channel", modelKey: "seedance-test" },
            options: { size: "9:16", durationSeconds: 6 },
        },
    };
    const after = canvas({ productionDefaults: defaults });
    expect(buildCanvasOperations(before, after)).toEqual([
        {
            type: "set_field",
            field: "productionDefaults",
            value: defaults,
            beforeValue: null,
        },
    ]);
    expect(buildCanvasOperations(after, before)).toEqual([
        {
            type: "set_field",
            field: "productionDefaults",
            value: null,
            beforeValue: defaults,
        },
    ]);
    expect(buildCanvasOperations(after, canvas({ productionDefaults: { ...defaults } }))).toEqual([]);
});

test("canvas production defaults override browser defaults per mode and keep explicit node fields for buildGenerationConfig", () => {
    const channel = createModelChannel({ id: "local", name: "Local", apiKey: "", models: ["mock-image", "mock-video", "mock-audio", "mock-text"] });
    const config = {
        ...defaultConfig,
        channels: [channel],
        model: encodeChannelModel("local", "mock-text"),
        imageModel: encodeChannelModel("local", "mock-text"),
        videoModel: encodeChannelModel("local", "mock-text"),
        audioModel: encodeChannelModel("local", "mock-text"),
        textModel: encodeChannelModel("local", "mock-text"),
    };
    const defaults = {
        image: { modelSelection: { kind: "channel" as const, channelId: "local", modelKey: "mock-image" }, options: { size: "9:16", quality: "high", count: 4, transparentBackground: true } },
        video: { modelSelection: { kind: "channel" as const, channelId: "local", modelKey: "mock-video" }, options: { size: "16:9", durationSeconds: 6, resolution: "1080p", generateAudio: false } },
        audio: { options: { audioVoice: "alloy", audioSpeed: "1.1", audioEmotionControlMethod: "自定义", audioEmotionHappy: "0.6" } },
        text: { modelSelection: { kind: "channel" as const, channelId: "local", modelKey: "mock-text" } },
    };
    const image = applyCanvasProductionDefaults(config, defaults, "image");
    expect(image.model).toBe(encodeChannelModel("local", "mock-image"));
    expect(image.imageModel).toBe(encodeChannelModel("local", "mock-image"));
    expect(image.size).toBe("9:16");
    expect(image.quality).toBe("high");
    expect(image.count).toBe("4");
    expect(image.canvasImageCount).toBe("4");
    expect(image.transparentBackground).toBe("true");
    const video = applyCanvasProductionDefaults(config, defaults, "video");
    expect(video.model).toBe(encodeChannelModel("local", "mock-video"));
    expect(video.size).toBe("16:9");
    expect(video.videoSeconds).toBe("6");
    expect(video.vquality).toBe("1080p");
    expect(video.videoGenerateAudio).toBe("false");
    const audio = applyCanvasProductionDefaults(config, defaults, "audio");
    expect(audio.audioVoice).toBe("alloy");
    expect(audio.audioSpeed).toBe("1.1");
    expect(audio.audioEmotionControlMethod).toBe("自定义");
    expect(audio.audioEmotionHappy).toBe("0.6");
    expect(applyCanvasProductionDefaults(config, undefined, "image")).toBe(config);
});

test("style defaults reuse the existing style profile snapshot fields", () => {
    const profile = createStyleProfileSnapshot({ presetId: "ink", title: "水墨", description: "留白", tags: ["国风"], prompt: "水墨笔触", negativePrompt: "照片" });
    expect(canvasStyleDefaultsFromProfile(profile)).toEqual({ presetId: "ink", title: "水墨", description: "留白", tags: ["国风"], prompt: "水墨笔触", negativePrompt: "照片" });
});

test("Agent 账号兜底只取公开媒体偏好，不传凭据、歌词、数量和自定义模型", () => {
    const config = {
        ...defaultConfig,
        imageModel: "system::image",
        model: "system::image",
        models: ["system::image"],
        imageModels: ["system::image"],
        channels: [
            {
                id: "system",
                name: "系统",
                scope: "system",
                baseUrl: "/api",
                apiKey: "",
                apiFormat: "openai",
                models: ["image"],
                modelCosts: [{ model: "image", capability: "image", billingMode: "fixed_request", unitPriceMicrocredits: 1, capabilityConfig: defaultModelCapabilityConfig() }],
            },
        ],
    };
    config.model = "system::writer";
    config.channels[0].apiKey = "secret";
    config.musicLyrics = "private";
    config.count = "3";
    const snapshot = agentAccountDefaults(config);
    expect(snapshot.image?.modelSelection).toEqual({ kind: "channel", channelId: "system", modelKey: "image" });
    expect(snapshot.video?.options.watermark).toBe(false);
    expect(snapshot.image?.options.count).toBeUndefined();
    expect(JSON.stringify(snapshot)).not.toMatch(/secret|private|writer/);
    config.channels[0].scope = "user";
    expect(agentAccountDefaults(config).image?.modelSelection).toBeUndefined();
});
