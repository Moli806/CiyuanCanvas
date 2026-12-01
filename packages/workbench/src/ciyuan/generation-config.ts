import type { ModelCapability } from "@infinite-canvas/shared/models";
import {
    clampVideoSeconds,
    computeMediaSize,
    imageSizePresets,
    inferMediaRatio,
    inferMediaScale,
    inferVideoRatio,
    parseVideoResolution,
} from "@workbench/lib/media-size";
import { modelOptionName, type AiConfig } from "@workbench/stores/use-config-store";
import { getCiyuanModel } from "./catalog";
import { normalizeVideoModeValue } from "./video-settings-panel";

const presetImageSizes = new Set(Object.values(imageSizePresets).flatMap((preset) => Object.values(preset)));

/** 按模型目录里的图片/视频规格，将生成参数收敛到合法范围内。 */
export function normalizeCiyuanGenerationConfig(config: AiConfig, mode: ModelCapability): AiConfig {
    if (mode !== "image" && mode !== "video") return config;
    const modelName = modelOptionName(config.model || (mode === "video" ? config.videoModel : config.imageModel) || "");
    const model = modelName ? getCiyuanModel(modelName) : undefined;
    if (!model) return config;

    if (mode === "image") {
        const spec = model.image;
        if (!spec) return config;

        const quality = spec.qualities?.length && !spec.qualities.includes(config.quality || "auto") ? spec.qualities[0] : config.quality;
        const activeSize = config.size || "auto";
        const selectedScale = inferMediaScale(activeSize);
        const selectedRatio = inferMediaRatio(activeSize);
        let nextScale = selectedScale;
        let nextRatio = selectedRatio;
        if (spec.resolutions?.length && !spec.resolutions.includes(nextScale)) {
            nextScale = spec.resolutions.includes("auto") ? "auto" : spec.resolutions[0];
        }
        if (spec.ratios?.length && !spec.ratios.includes(nextRatio)) {
            nextRatio = spec.ratios.find((value) => value !== "auto") || "1:1";
        }
        const size =
            nextScale !== selectedScale || nextRatio !== selectedRatio || (/^\d+x\d+$/.test(activeSize) && !presetImageSizes.has(activeSize))
                ? computeMediaSize(nextScale, nextRatio)
                : config.size;

        const rawCount = Math.max(1, Math.floor(Math.abs(Number(config.count)) || 1));
        const maxCount = spec.max_count !== undefined ? Math.max(1, Math.min(15, spec.max_count)) : 15;
        const count = String(Math.min(maxCount, rawCount));
        const background = !spec.supports_background && config.background === "transparent" ? "" : config.background;

        return { ...config, quality, size, count, background };
    }

    const spec = model.video;
    if (!spec || spec.prompt_only || spec.spec_required) return config;

    const videoMode = !spec.frames && normalizeVideoModeValue(config.videoMode) === "frames" ? "reference" : normalizeVideoModeValue(config.videoMode);
    const isOminiFrames = /^omini-/i.test(modelName) && Boolean(spec.frames) && videoMode === "frames";
    const effectiveMin = Math.max(1, Math.round(spec.min_seconds));
    const effectiveMax = Math.max(effectiveMin, Math.round(isOminiFrames ? Math.min(10, spec.max_seconds) : spec.max_seconds));
    const videoSeconds = clampVideoSeconds(config.videoSeconds || "6", effectiveMin, effectiveMax);

    const parsedResolution = parseVideoResolution(config.vquality);
    const vquality =
        spec.resolutions.length && !spec.resolutions.some((value) => value.replace(/p$/i, "").toLowerCase() === parsedResolution.toLowerCase())
            ? spec.default_resolution.replace(/p$/i, "")
            : parsedResolution;

    const currentVideoSize = config.size || config.videoSize || "auto";
    const selectedRatio = inferVideoRatio(currentVideoSize);
    const nextVideoSize =
        spec.aspect_ratios?.length && selectedRatio !== "auto" && !spec.aspect_ratios.includes(selectedRatio)
            ? spec.aspect_ratios.find((value) => value !== "auto") || "auto"
            : currentVideoSize;

    return {
        ...config,
        videoMode,
        videoSeconds,
        vquality,
        videoSize: nextVideoSize,
        size: nextVideoSize,
    };
}
