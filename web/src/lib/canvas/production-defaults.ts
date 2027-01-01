import type { ModelSelection, ProductionDefaults, StyleDefaults } from "./generation-contract.generated";
import { resolveGenerationSelection } from "./generation-contract";
import type { StyleProfileSnapshot } from "./style-profile";
import { configuredModelMatchesCapability, normalizeModelOptionValue, resolveModelChannel, decodeChannelModel, type AiConfig } from "@/stores/use-config-store";

export type CanvasProductionDefaultsMode = "image" | "video" | "audio" | "text";

// 仅投影公开偏好，不能把自定义渠道、一次性创作内容或额外生成数量带入 Agent。
export function agentAccountDefaults(config: AiConfig): ProductionDefaults {
    function selection(mode: "image" | "video" | "audio") {
        const model = normalizeModelOptionValue(config[`${mode}Model`], config.channels);
        if (!model || resolveModelChannel(config, model).scope !== "system" || !configuredModelMatchesCapability(config, model, mode)) return;
        return modelSelectionFromConfigValue(config, model);
    }
    const seconds = Number(config.videoSeconds);
    return {
        image: { modelSelection: selection("image"), options: { size: config.size, imageResolution: config.imageResolution, quality: config.quality } },
        video: {
            modelSelection: selection("video"),
            options: {
                size: config.size,
                durationSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
                resolution: config.vquality,
                generateAudio: config.videoGenerateAudio === "true",
                watermark: config.videoWatermark === "true",
            },
        },
        audio: { modelSelection: selection("audio"), options: { audioVoice: config.audioVoice || undefined, audioFormat: config.audioFormat || undefined, audioSpeed: config.audioSpeed || undefined } },
    };
}

export function canvasDefaultsForMode(defaults: ProductionDefaults | undefined, mode: CanvasProductionDefaultsMode) {
    if (!defaults) return undefined;
    return mode === "text" ? defaults.text : defaults[mode];
}

export function modelSelectionFromConfigValue(config: AiConfig, value: string): ModelSelection | undefined {
    const decoded = decodeChannelModel(value);
    if (!decoded) return undefined;
    const channel = config.channels.find((item) => item.id === decoded.channelId);
    if (!channel?.models.includes(decoded.model)) return undefined;
    const logicalModelId = channel.modelCosts?.find((item) => item.model === decoded.model)?.logicalModelId;
    return logicalModelId ? { kind: "logical", logicalModelId } : { kind: "channel", channelId: decoded.channelId, modelKey: decoded.model };
}

export function defaultModelValueForMode(config: AiConfig, mode: CanvasProductionDefaultsMode): string {
    if (mode === "image") return config.imageModel || config.model || "";
    if (mode === "video") return config.videoModel || config.model || "";
    if (mode === "audio") return config.audioModel || config.model || "";
    return config.textModel || config.model || "";
}

export function canvasStyleDefaultsFromProfile(profile: StyleProfileSnapshot): StyleDefaults {
    return {
        presetId: profile.presetId,
        title: profile.title,
        ...(profile.description ? { description: profile.description } : {}),
        ...(profile.tags.length ? { tags: [...profile.tags] } : {}),
        prompt: profile.prompt,
        ...(profile.negativePrompt ? { negativePrompt: profile.negativePrompt } : {}),
    };
}

/**
 * Apply canvas-wide defaults to the browser view of generation settings.
 * Node metadata and explicit node model selection still win in buildGenerationConfig.
 */
export function applyCanvasProductionDefaults(config: AiConfig, defaults: ProductionDefaults | undefined, mode: CanvasProductionDefaultsMode): AiConfig {
    if (!defaults) return config;
    const modeDefaults = canvasDefaultsForMode(defaults, mode);
    if (!modeDefaults) return config;
    const next: AiConfig = { ...config };
    const resolvedModel = resolveGenerationSelection(config, modeDefaults.modelSelection);
    if (resolvedModel) {
        next.model = resolvedModel;
        if (mode === "image") next.imageModel = resolvedModel;
        else if (mode === "video") next.videoModel = resolvedModel;
        else if (mode === "audio") next.audioModel = resolvedModel;
        else next.textModel = resolvedModel;
    }
    if (mode === "text") return next;
    const mediaDefaults = modeDefaults as { options: Record<string, unknown> };
    const options = mediaDefaults.options as import("./generation-contract.generated").Options;
    const setString = (key: keyof AiConfig, value: string | undefined) => {
        if (value !== undefined && value !== "") (next as Record<string, unknown>)[key] = value;
    };
    if (mode === "image") {
        setString("size", options.size);
        setString("quality", options.quality);
        setString("imageResolution", options.imageResolution);
        setString("imageParameters", options.imageParameters);
        if (options.count !== undefined) {
            next.count = String(options.count);
            next.canvasImageCount = String(options.count);
        }
        if (options.transparentBackground !== undefined) next.transparentBackground = String(options.transparentBackground);
    } else if (mode === "video") {
        setString("size", options.size);
        setString("vquality", options.resolution);
        if (options.durationSeconds !== undefined) next.videoSeconds = String(options.durationSeconds);
        if (options.generateAudio !== undefined) next.videoGenerateAudio = String(options.generateAudio);
        if (options.watermark !== undefined) next.videoWatermark = String(options.watermark);
        if (options.arkPrivateAssetUpload !== undefined) next.videoArkPrivateAssetUpload = String(options.arkPrivateAssetUpload);
    } else if (mode === "audio") {
        setString("audioVoice", options.audioVoice);
        setString("audioMode", options.audioMode);
        setString("audioFormat", options.audioFormat);
        setString("audioSpeed", options.audioSpeed);
        setString("audioLanguage", options.audioLanguage);
        setString("audioDialect", options.audioDialect);
        setString("audioInstructions", options.audioInstructions);
        setString("audioEmotionControlMethod", options.audioEmotionControlMethod);
        setString("audioEmotionRandom", options.audioEmotionRandom);
        setString("audioEmotionHappy", options.audioEmotionHappy);
        setString("audioEmotionAngry", options.audioEmotionAngry);
        setString("audioEmotionSad", options.audioEmotionSad);
        setString("audioEmotionAfraid", options.audioEmotionAfraid);
        setString("audioEmotionDisgusted", options.audioEmotionDisgusted);
        setString("audioEmotionMelancholic", options.audioEmotionMelancholic);
        setString("audioEmotionSurprised", options.audioEmotionSurprised);
        setString("audioEmotionCalm", options.audioEmotionCalm);
    }
    return next;
}
