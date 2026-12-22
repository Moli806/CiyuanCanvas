import { AlertTriangle, BookOpen, Film, FolderPlus, LoaderCircle, Music, Plus, Send, SlidersHorizontal, Sparkles, Square, X } from "lucide-react";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { ClickSpark, MOTION_TAB_SPRING } from "@workbench/components/ui/react-bits";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@infinite-canvas/plugin-sdk/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@infinite-canvas/plugin-sdk/ui/tooltip";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { CiyuanAgentSkillPicker } from "@workbench/ciyuan/agent-skill-picker";
import type { AgentSkillId } from "@workbench/ciyuan/agent-skills";
import { clampMusicDuration, CiyuanAudioSettingsPanel, formatCiyuanAudioSummary } from "@workbench/ciyuan/audio-settings-panel";
import {
    getCiyuanAudioMode,
    getCiyuanModel,
    getImageMaxReferences,
    getImageMinReferences,
    getImageOutputsPerRequest,
    getModel3DMaxImages,
    getModel3DMinImages,
    isImagePromptOptional,
    isModel3DPromptOptional,
    usesSourceVideoDuration,
    type CiyuanVideoSpec,
} from "@workbench/ciyuan/catalog";
import { CiyuanImageSettingsPanel, imageSizeLabel } from "@workbench/ciyuan/image-settings-panel";
import { CIYUAN_PRICE_UNIT_LABELS, CiyuanModelPicker, type ModelPickerPricingContext } from "@workbench/ciyuan/model-picker";
import { CiyuanModel3DSettingsPanel, formatCiyuanModel3DSummary } from "@workbench/ciyuan/model3d-settings-panel";
import {
    DEFAULT_MODEL3D_VIEWS,
    MODEL3D_VIEW_LABELS,
    model3DQualityLabel,
    model3DTextureLabel,
    normalizeModel3DQuality,
    normalizeModel3DTexture,
    validateModel3DViews,
} from "@workbench/ciyuan/model3d-spec";
import { formatModelUnitPrice, formatMultiplier, formatRmb, resolveAudioCharTier, resolveModelPrice } from "@workbench/ciyuan/pricing";
import { useCiyuanStore } from "@workbench/ciyuan/store";
import { CiyuanVideoSettingsPanel, normalizeVideoResolutionValue, videoModeLabel, videoResolutionLabel, videoSecondsLabel, videoSizeLabel } from "@workbench/ciyuan/video-settings-panel";
import { ImageThumbnail } from "@workbench/components/image-thumbnail";
import { canvasThemes } from "@workbench/lib/canvas-theme";
import { formatDuration } from "@workbench/lib/image-utils";
import { clampVideoSeconds, imageSizePresets, inferMediaScale } from "@workbench/lib/media-size";
import type { CreateMode } from "@workbench/services/create/logs";
import { modelOptionName, selectableModelsByCapability, type AiConfig } from "@workbench/stores/use-config-store";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import type { ReferenceImage } from "@workbench/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@workbench/types/media";
import { CreateAgentSettings } from "./create-agent-settings";
import { CreationPromptEditor } from "./create-prompt-editor";

const createTypes = [
    ["agent", "Agent 模式", "Agent"],
    ["image", "图片创作", "图片"],
    ["video", "视频创作", "视频"],
    ["music", "音乐创作", "音乐"],
    ["speech", "语音创作", "语音"],
    ["model3d", "3D 创作", "3D"],
] as const;

type UpdateAiConfig = <K extends Exclude<keyof AiConfig, "channels">>(key: K, value: AiConfig[K]) => unknown;

export type VideoReferenceLimits = {
    images: number;
    videos: number;
    audios: number;
    total?: number;
};

export function getVideoReferenceLimits(spec: CiyuanVideoSpec | undefined, framesMode: boolean): VideoReferenceLimits {
    if (!spec) return { images: 10, videos: 0, audios: 0 };
    if (spec.prompt_only || spec.spec_required) return { images: 0, videos: 0, audios: 0 };
    if (framesMode) return { images: Math.min(2, spec.max_images), videos: 0, audios: 0 };
    return { images: spec.max_images, videos: spec.max_videos, audios: spec.max_audios, total: spec.max_total_refs };
}

export function CreateComposer({
    type,
    onTypeChange,
    prompt,
    onPromptChange,
    references,
    videoReferences = [],
    audioReferences = [],
    model3dViews = [],
    onModel3DViewChange,
    running,
    config,
    modelValue,
    unavailableModel,
    updateConfig,
    onSelectModel,
    onGenerate,
    onAddFiles,
    onAddVideoFiles,
    onAddAudioFiles,
    onRejectUnsupportedMedia,
    onRemoveReference,
    onRemoveVideoReference,
    onRemoveAudioReference,
    onPreviewReference,
    onOpenPrompts,
    onOpenPromptOptimizer,
    onOpenAssets,
    openConfigDialog,
    onStop,
    agentSkillId,
    onAgentSkillChange,
    inline = false,
}: {
    type: CreateMode;
    onTypeChange: (type: CreateMode) => void;
    prompt: string;
    onPromptChange: (prompt: string) => void;
    references: ReferenceImage[];
    videoReferences?: ReferenceVideo[];
    audioReferences?: ReferenceAudio[];
    model3dViews?: string[];
    onModel3DViewChange?: (index: number, view: string) => void;
    running: boolean;
    config: AiConfig;
    modelValue?: string;
    unavailableModel?: string;
    updateConfig: UpdateAiConfig;
    onSelectModel?: (model: string) => void;
    onGenerate: () => void;
    onAddFiles: (files: File[]) => void;
    onAddVideoFiles?: (files: File[]) => void;
    onAddAudioFiles?: (files: File[]) => void;
    onRejectUnsupportedMedia?: (message: string) => void;
    onRemoveReference: (id: string) => void;
    onRemoveVideoReference?: (id: string) => void;
    onRemoveAudioReference?: (id: string) => void;
    onPreviewReference: (reference: ReferenceImage, references?: ReferenceImage[]) => void;
    onOpenPrompts: () => void;
    onOpenPromptOptimizer?: () => void;
    onOpenAssets: () => void;
    openConfigDialog: (shouldPromptContinue?: boolean) => void;
    onStop?: () => void;
    agentSkillId?: AgentSkillId | null;
    onAgentSkillChange?: (skillId: AgentSkillId | null) => void;
    inline?: boolean;
}) {
    const fileInput = useRef<HTMLInputElement>(null);
    const videoInput = useRef<HTMLInputElement>(null);
    const audioInput = useRef<HTMLInputElement>(null);
    // 输入框会在空白页和底部之间换位，按实例区分滑动指示条，避免跨位置飞入。
    const typeIndicatorId = useId();
    const [hoveredType, setHoveredType] = useState<CreateMode | null>(null);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    const pricingMap = useCiyuanStore((state) => state.pricing);
    const groupRatios = useCiyuanStore((state) => state.groupRatios);
    const autoGroups = useCiyuanStore((state) => state.autoGroups);
    const userGroup = useCiyuanStore((state) => state.user?.group);

    const audioSelectableModels = useMemo(() => selectableModelsByCapability(config, "audio"), [config]);
    const hasMusicModels = useMemo(
        () => audioSelectableModels.some((id) => getCiyuanAudioMode(modelOptionName(id)) === "music"),
        [audioSelectableModels],
    );
    const hasSpeechModels = useMemo(
        () => audioSelectableModels.some((id) => getCiyuanAudioMode(modelOptionName(id)) === "tts"),
        [audioSelectableModels],
    );
    const hasModel3DModels = useMemo(
        () => selectableModelsByCapability(config, "model3d").length > 0,
        [config],
    );
    const visibleCreateTypes = useMemo(
        () => createTypes.filter(([value]) => (value === "music" ? hasMusicModels : value === "speech" ? hasSpeechModels : value === "model3d" ? hasModel3DModels : true)),
        [hasMusicModels, hasSpeechModels, hasModel3DModels],
    );

    const isAudioType = type === "music" || type === "speech" || type === "audio";
    const isModel3DType = type === "model3d";
    const modelKey = type === "agent"
        ? "textModel"
        : type === "image"
          ? "imageModel"
          : type === "video"
            ? "videoModel"
            : isModel3DType
              ? "model3dModel"
              : "audioModel";
    const activeModelValue = modelValue !== undefined ? modelValue : (type === "agent" ? config.textModel : config[modelKey] || config.model);
    const activeModelName = modelOptionName(activeModelValue || "");
    const ciyuanModel = getCiyuanModel(activeModelName);
    const imageSpec = type === "image" ? ciyuanModel?.image : undefined;
    const videoSpec = type === "video" ? ciyuanModel?.video : undefined;
    const audioSpec = isAudioType ? ciyuanModel?.audio : undefined;
    const model3dSpec = isModel3DType ? ciyuanModel?.model3d : undefined;

    const supportsImageEdit = type !== "image" || imageSpec?.supports_edit !== false;
    const framesMode = Boolean(type === "video" && videoSpec?.frames && config.videoMode !== "reference");
    const videoLimits = useMemo(() => getVideoReferenceLimits(videoSpec, framesMode), [videoSpec, framesMode]);
    const hasReferenceVideo = Boolean(type === "video" && !framesMode && videoReferences.length > 0);
    const activeResolution = normalizeVideoResolutionValue(config.vquality) || videoSpec?.default_resolution || "";
    const model3dQuality = isModel3DType ? normalizeModel3DQuality(config.model3dQuality, model3dSpec) : undefined;
    const model3dTexture = isModel3DType ? normalizeModel3DTexture(config.model3dTexture, model3dSpec) : undefined;

    const isOminiFrames = Boolean(type === "video" && /^omini-/i.test(activeModelName) && videoSpec?.frames && config.videoMode !== "reference");
    const maxVideoSeconds = isOminiFrames && videoSpec ? Math.min(10, videoSpec.max_seconds) : videoSpec?.max_seconds;
    const sourceDurationSeconds =
        type === "video" && videoSpec && usesSourceVideoDuration(videoSpec) && videoReferences[0]?.durationMs
            ? Math.min(videoSpec.max_seconds, Math.max(Math.max(1, Math.round(videoSpec.min_seconds)), Math.round(videoReferences[0].durationMs / 1000)))
            : undefined;
    const billedSeconds =
        type !== "video"
            ? undefined
            : usesSourceVideoDuration(videoSpec)
              ? sourceDurationSeconds
              : videoSpec?.prompt_only
                ? undefined
                : Number(clampVideoSeconds(config.videoSeconds || "6", videoSpec?.min_seconds, maxVideoSeconds)) || undefined;

    const imageCount = Math.max(1, Math.min(10, imageSpec?.max_count ?? 10, Number(config.count) || 1));
    const imageOutputsPerRequest = type === "image" ? getImageOutputsPerRequest(activeModelName, imageSpec) : 1;
    const activeImageScale = useMemo(() => {
        if (type !== "image") return undefined;
        const scale = inferMediaScale(config.size || "");
        return scale && scale !== "auto" ? scale : undefined;
    }, [type, config.size]);
    const imagePricingParams = useMemo(() => {
        if (type !== "image") return undefined;
        const rawSize = (config.size || "").trim();
        const resolvedSize = imageSizePresets["1k"][rawSize] || rawSize;
        const quality = (config.quality || "").trim().toLowerCase();
        const background = (config.background || "").trim().toLowerCase() === "transparent" ? "transparent" : (config.background || "").trim();
        return {
            ...(resolvedSize ? { size: resolvedSize } : {}),
            ...(quality ? { quality } : {}),
            ...(background ? { background } : {}),
            n: imageCount,
        };
    }, [type, config.size, config.quality, config.background, imageCount]);

    const promptCharCount = prompt.trim().length;
    const audioCharTier = isAudioType ? resolveAudioCharTier(prompt) : undefined;

    const pricingContext: ModelPickerPricingContext | undefined = useMemo(() => {
        if (type === "image") return { showTriggerPrice: false, showDropdownPrice: true, resolution: activeImageScale, params: imagePricingParams };
        if (type === "video") return { showTriggerPrice: false, showDropdownPrice: true, hasReferenceVideo, resolution: activeResolution };
        if (isAudioType) return { showTriggerPrice: false, showDropdownPrice: true, charTier: audioCharTier };
        if (isModel3DType) return { showTriggerPrice: false, showDropdownPrice: true, quality: model3dQuality, texture: model3dTexture, hasImage: references.length > 0 };
        return undefined;
    }, [type, isAudioType, isModel3DType, activeImageScale, imagePricingParams, hasReferenceVideo, activeResolution, audioCharTier, model3dQuality, model3dTexture, references.length]);

    const activeModelPrice = useMemo(() => {
        if ((type !== "image" && type !== "video" && !isAudioType && !isModel3DType) || !activeModelName) return null;
        return resolveModelPrice(pricingMap[activeModelName], {
            capability: isAudioType ? "audio" : isModel3DType ? "model3d" : type,
            count: type === "image" ? imageCount : undefined,
            hasReferenceVideo: type === "video" ? hasReferenceVideo : undefined,
            resolution: type === "image" ? activeImageScale : type === "video" ? activeResolution : undefined,
            seconds: type === "video" ? billedSeconds : undefined,
            charTier: isAudioType ? audioCharTier : undefined,
            quality: isModel3DType ? model3dQuality : undefined,
            texture: isModel3DType ? model3dTexture : undefined,
            hasImage: isModel3DType ? references.length > 0 : undefined,
            userGroup,
            groupRatios,
            autoGroups,
            params: type === "image" ? imagePricingParams : undefined,
            spec: ciyuanModel,
        });
    }, [type, isAudioType, isModel3DType, activeModelName, pricingMap, imageCount, hasReferenceVideo, activeImageScale, activeResolution, billedSeconds, audioCharTier, model3dQuality, model3dTexture, references.length, userGroup, groupRatios, autoGroups, imagePricingParams, ciyuanModel]);

    const pickerFilter = useMemo(() => {
        if (type === "music") return (name: string) => getCiyuanAudioMode(name) === "music";
        if (type === "speech") return (name: string) => getCiyuanAudioMode(name) === "tts";
        return undefined;
    }, [type]);

    const imageMinRefs = type === "image" ? getImageMinReferences(activeModelName, imageSpec) : 0;
    const imageMaxRefs = type === "image" ? getImageMaxReferences(activeModelName, imageSpec) : undefined;
    const model3dMinRefs = isModel3DType ? getModel3DMinImages(activeModelName, model3dSpec) : 0;
    const model3dMaxRefs = isModel3DType ? getModel3DMaxImages(activeModelName, model3dSpec) : undefined;
    const totalVideoRefs = references.length + videoReferences.length + audioReferences.length;
    const totalRoomLeft = type === "video" && videoLimits.total ? Math.max(0, videoLimits.total - totalVideoRefs) : Number.POSITIVE_INFINITY;
    const canAddImages =
        type === "video"
            ? videoLimits.images > references.length && totalRoomLeft > 0
            : type === "image"
              ? supportsImageEdit && (!imageMaxRefs || references.length < imageMaxRefs)
              : isModel3DType
                ? references.length < (model3dMaxRefs ?? 6)
                : true;
    const canAddVideos = Boolean(type === "video" && onAddVideoFiles && videoLimits.videos > videoReferences.length && totalRoomLeft > 0);
    const canAddAudios = Boolean(type === "video" && onAddAudioFiles && videoLimits.audios > audioReferences.length && totalRoomLeft > 0);
    const showMediaStrip = (type === "image" || type === "video" || isModel3DType) && (type !== "video" || videoLimits.images > 0 || videoLimits.videos > 0 || videoLimits.audios > 0 || references.length > 0 || videoReferences.length > 0 || audioReferences.length > 0);

    const framesMissing = Boolean(type === "video" && framesMode && references.length !== 2);
    const omniReferenceMissing = Boolean(type === "video" && videoSpec?.requires_all_refs && (!references.length || !videoReferences.length || !audioReferences.length));
    const minImagesRequired = videoSpec?.min_images ?? 0;
    const minVideosRequired = videoSpec ? (videoSpec.min_videos ?? (videoSpec.prompt_optional ? 1 : 0)) : 0;
    const requiredVideoRefsMissing = Boolean(
        type === "video" && videoSpec && (references.length < minImagesRequired || videoReferences.length < minVideosRequired),
    );
    const requiredImageRefsMissing = Boolean(type === "image" && imageMinRefs > 0 && references.length < imageMinRefs);
    const tooManyImageRefs = Boolean(type === "image" && imageMaxRefs !== undefined && references.length > imageMaxRefs);
    const requiredModel3DRefsMissing = Boolean(isModel3DType && references.length < model3dMinRefs);
    const tooManyModel3DRefs = Boolean(isModel3DType && model3dMaxRefs !== undefined && references.length > model3dMaxRefs);
    const model3dViewError = isModel3DType && !(model3dSpec?.views && model3dSpec.views.length === 0)
        ? validateModel3DViews(model3dViews, references.length, model3dSpec?.views).error || ""
        : "";
    const editUnsupportedConflict = Boolean(type === "image" && !supportsImageEdit && references.length > 0);
    const specBlocked = Boolean(type === "video" && videoSpec?.spec_required);
    const hideVideoPrompt = Boolean(type === "video" && videoSpec?.prompt_optional);
    const hideImagePrompt = Boolean(type === "image" && isImagePromptOptional(activeModelName, imageSpec));
    const hideModel3DPrompt = Boolean(isModel3DType && isModel3DPromptOptional(activeModelName, model3dSpec, references.length));
    const hidePrompt = hideVideoPrompt || hideImagePrompt || hideModel3DPrompt;
    const promptRequired = !hidePrompt;

    const missingVideoRefHint =
        minImagesRequired > 0 && minVideosRequired > 0
            ? `当前模型至少需要 ${minImagesRequired} 张参考图和 ${minVideosRequired} 个参考视频。`
            : minVideosRequired > 0
              ? `当前模型需要上传至少 ${minVideosRequired} 个源视频。`
              : `当前模型至少需要 ${minImagesRequired} 张参考图。`;

    const validationHint = unavailableModel
        ? `当前账号无法使用模型「${unavailableModel}」，请先重新选择其他模型后再生成。`
        : specBlocked
          ? "当前视频模型待补充画布规格，暂不可提交。"
          : editUnsupportedConflict
            ? "当前图片模型不支持参考图编辑，请移除参考图或更换模型。"
            : requiredImageRefsMissing
              ? `当前模型至少需要上传 ${imageMinRefs} 张图片。`
              : tooManyImageRefs
                ? `当前模型最多支持 ${imageMaxRefs} 张参考图。`
                : requiredModel3DRefsMissing
                  ? `当前 3D 模型至少需要上传 ${model3dMinRefs} 张图片（支持 1–${model3dMaxRefs ?? 6} 张多视角图，不支持视频或音频）。`
                  : tooManyModel3DRefs
                    ? `当前 3D 模型最多支持 ${model3dMaxRefs ?? 6} 张图片。`
                    : model3dViewError
                      ? model3dViewError
                      : omniReferenceMissing
                        ? "当前模型需要同时提供参考图、参考视频和参考音频。"
                        : framesMissing
                          ? "首尾帧模式需要上传正好 2 张参考图（首帧和尾帧）。"
                          : requiredVideoRefsMissing
                            ? missingVideoRefHint
                            : "";

    const disabled =
        running ||
        Boolean(unavailableModel) ||
        !activeModelValue ||
        (promptRequired && !prompt.trim()) ||
        editUnsupportedConflict ||
        requiredImageRefsMissing ||
        tooManyImageRefs ||
        requiredModel3DRefsMissing ||
        tooManyModel3DRefs ||
        Boolean(model3dViewError) ||
        specBlocked ||
        omniReferenceMissing ||
        framesMissing ||
        requiredVideoRefsMissing;

    const summary =
        type === "agent"
            ? ""
            : type === "image"
              ? `${imageSizeLabel(config.size).replace(/^(\d+)k/i, "$1K")} · ${imageOutputsPerRequest > 1 ? `${imageCount} 组(${imageCount * imageOutputsPerRequest}张)` : `${imageCount} 张`}`
              : type === "video"
                ? videoSpec?.spec_required
                    ? "待补充规格"
                    : videoSpec?.prompt_only
                      ? "默认参数"
                      : [
                            videoResolutionLabel(config.vquality),
                            videoSpec?.aspect_ratios?.length ? videoSizeLabel(config.videoSize) : "",
                            usesSourceVideoDuration(videoSpec) ? "按源视频时长" : videoSecondsLabel(billedSeconds ? String(billedSeconds) : config.videoSeconds),
                            videoSpec && !videoSpec.frames && videoSpec.prompt_optional ? "" : videoModeLabel(videoSpec && !videoSpec.frames ? "reference" : config.videoMode),
                        ]
                            .filter(Boolean)
                            .join(" · ")
                : isModel3DType
                  ? formatCiyuanModel3DSummary(config, activeModelValue)
                  : isAudioType
                    ? formatCiyuanAudioSummary(config, activeModelValue)
                    : "";

    const handleModelChange = (model: string) => {
        if (onSelectModel) onSelectModel(model);
        else updateConfig(modelKey, model);
    };

    const showPromptOptimizer = Boolean(onOpenPromptOptimizer && (type === "image" || type === "video") && !hidePrompt);

    return (
        <div className={inline ? "relative w-full" : "pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background to-transparent px-3 pb-3 pt-12 sm:px-6 sm:pb-5"}>
            <div className="pointer-events-auto mx-auto max-w-[1000px] rounded-[24px] border bg-card px-3 pb-3 pt-3 sm:px-4 shadow-[0_16px_50px_rgba(0,0,0,0.09)]">
                {showMediaStrip ? (
                    <div
                        className="flex min-h-[84px] items-center gap-3 overflow-x-auto px-1 py-2"
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={(event) => {
                            event.preventDefault();
                            const dropped = Array.from(event.dataTransfer.files);
                            const images = dropped.filter((file) => file.type.startsWith("image/"));
                            const videos = dropped.filter((file) => file.type.startsWith("video/"));
                            const audios = dropped.filter((file) => file.type.startsWith("audio/"));
                            if (images.length) {
                                if (canAddImages) onAddFiles(images);
                                else if (type === "video" && videoLimits.images === 0) onAddFiles(images);
                            }
                            if (videos.length && canAddVideos) onAddVideoFiles?.(videos);
                            else if (videos.length && isModel3DType) onRejectUnsupportedMedia?.("当前 3D 模型仅支持上传 1–6 张图片，不支持上传视频。");
                            if (audios.length && canAddAudios) onAddAudioFiles?.(audios);
                            else if (audios.length && isModel3DType) onRejectUnsupportedMedia?.("当前 3D 模型仅支持上传 1–6 张图片，不支持上传音频。");
                        }}
                    >
                        {type !== "video" || videoLimits.images > 0 ? (
                            <button
                                type="button"
                                disabled={!canAddImages}
                                title={
                                    !supportsImageEdit
                                        ? "当前模型不支持参考图编辑"
                                        : isModel3DType && !canAddImages
                                          ? `参考图已达上限 (${references.length}/${model3dMaxRefs ?? 6})`
                                          : type === "video" && !canAddImages
                                            ? `参考图已达上限 (${references.length}/${videoLimits.images})`
                                            : isModel3DType
                                              ? `上传图片 (${references.length}/${model3dMaxRefs ?? 6})`
                                              : "添加参考图"
                                }
                                className="grid h-[72px] w-14 shrink-0 -rotate-6 place-items-center rounded-sm border border-dashed bg-muted/60 text-muted-foreground transition hover:rotate-0 hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:rotate-[-6deg]"
                                onClick={() => fileInput.current?.click()}
                            >
                                <Plus className="size-5" />
                                <span className="sr-only">添加参考图</span>
                            </button>
                        ) : null}
                        {type === "video" && onAddVideoFiles && videoLimits.videos > 0 ? (
                            <button
                                type="button"
                                disabled={!canAddVideos}
                                title={!canAddVideos ? `参考视频已达上限 (${videoReferences.length}/${videoLimits.videos})` : "添加参考视频"}
                                className="flex h-[72px] w-14 shrink-0 flex-col items-center justify-center gap-1 rounded-sm border border-dashed bg-muted/60 text-[10px] text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                                onClick={() => videoInput.current?.click()}
                            >
                                <Film className="size-4" />
                                <span>视频</span>
                            </button>
                        ) : null}
                        {type === "video" && onAddAudioFiles && videoLimits.audios > 0 ? (
                            <button
                                type="button"
                                disabled={!canAddAudios}
                                title={!canAddAudios ? `参考音频已达上限 (${audioReferences.length}/${videoLimits.audios})` : "添加参考音频"}
                                className="flex h-[72px] w-14 shrink-0 flex-col items-center justify-center gap-1 rounded-sm border border-dashed bg-muted/60 text-[10px] text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                                onClick={() => audioInput.current?.click()}
                            >
                                <Music className="size-4" />
                                <span>音频</span>
                            </button>
                        ) : null}
                        <TooltipProvider delayDuration={120}>
                            {references.map((item, index) => (
                                <div key={item.id} className="flex shrink-0 flex-col items-center gap-1">
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <div className="group relative h-[72px] w-14 shrink-0 overflow-hidden rounded-sm border">
                                                <button type="button" className="block size-full cursor-zoom-in" aria-label={`查看${item.name}`} onClick={() => onPreviewReference(item, references)}>
                                                    {item.storageKey
                                                        ? <ImageThumbnail storageKey={item.storageKey} alt={item.name} className="size-full" />
                                                        : item.url || item.dataUrl ? <img src={item.url || item.dataUrl} alt={item.name} className="size-full object-cover" /> : null}
                                                </button>
                                                {framesMode ? (
                                                    <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/65 px-1 py-0.5 text-[10px] leading-none text-white">
                                                        {index === 0 ? "首帧" : index === 1 ? "尾帧" : index + 1}
                                                    </span>
                                                ) : null}
                                                <button type="button" className="absolute right-1 top-1 rounded-full bg-background/90 p-1 text-foreground opacity-0 shadow-sm transition group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => onRemoveReference(item.id)}>
                                                    <X className="size-3" />
                                                    <span className="sr-only">移除参考图</span>
                                                </button>
                                            </div>
                                        </TooltipTrigger>
                                        <TooltipContent side="top" sideOffset={8} className="border-0 bg-transparent p-0 text-inherit shadow-none [&>svg]:hidden">
                                            <div className="overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl">
                                                {item.storageKey
                                                    ? <ImageThumbnail storageKey={item.storageKey} alt={item.name} className="size-32" />
                                                    : item.url || item.dataUrl ? <img src={item.url || item.dataUrl} alt={item.name} className="size-32 object-cover" /> : null}
                                                <div className="max-w-32 truncate border-t px-2 py-1 text-[11px]">图片{index + 1} · {item.name}</div>
                                            </div>
                                        </TooltipContent>
                                    </Tooltip>
                                    {isModel3DType && onModel3DViewChange && (model3dSpec?.views ? model3dSpec.views.length > 0 : true) ? (
                                        <select
                                            aria-label={`图片 ${index + 1} 视角`}
                                            value={model3dViews[index] || "auto"}
                                            onChange={(event) => onModel3DViewChange(index, event.target.value)}
                                            className="h-5 w-14 rounded border bg-background px-0.5 text-[10px] text-foreground outline-none"
                                        >
                                            <option value="auto">自动</option>
                                            {(model3dSpec?.views ?? DEFAULT_MODEL3D_VIEWS).map((viewKey) => (
                                                <option key={viewKey} value={viewKey}>
                                                    {MODEL3D_VIEW_LABELS[viewKey] || viewKey}
                                                </option>
                                            ))}
                                        </select>
                                    ) : null}
                                </div>
                            ))}
                        </TooltipProvider>
                        {videoReferences.map((item, index) => (
                            <div key={item.id} className="group relative h-[72px] w-24 shrink-0 overflow-hidden rounded-sm border bg-black">
                                {item.url ? <video src={item.url} className="size-full object-cover" muted playsInline preload="metadata" /> : null}
                                <span className="pointer-events-none absolute left-1 top-1 rounded bg-black/65 px-1 py-0.5 text-[10px] leading-none text-white">
                                    视频{index + 1}
                                </span>
                                {item.durationMs ? (
                                    <span className="pointer-events-none absolute bottom-1 right-1 rounded bg-black/65 px-1 py-0.5 text-[10px] leading-none text-white">
                                        {formatDuration(item.durationMs)}
                                    </span>
                                ) : null}
                                {onRemoveVideoReference ? (
                                    <button type="button" className="absolute right-1 top-1 rounded-full bg-background/90 p-1 text-foreground opacity-0 shadow-sm transition group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => onRemoveVideoReference(item.id)}>
                                        <X className="size-3" />
                                        <span className="sr-only">移除参考视频</span>
                                    </button>
                                ) : null}
                            </div>
                        ))}
                        {audioReferences.map((item) => (
                            <div key={item.id} className="group relative flex h-[72px] w-36 shrink-0 flex-col justify-between rounded-sm border bg-muted/50 p-2">
                                <div className="flex min-w-0 items-center gap-1 text-xs">
                                    <Music className="size-3.5 shrink-0 text-muted-foreground" />
                                    <span className="truncate">{item.name}</span>
                                </div>
                                <span className="text-[10px] text-muted-foreground">{item.durationMs ? formatDuration(item.durationMs) : "参考音频"}</span>
                                {onRemoveAudioReference ? (
                                    <button type="button" className="absolute right-1 top-1 rounded-full bg-background/90 p-1 text-foreground opacity-0 shadow-sm transition group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => onRemoveAudioReference(item.id)}>
                                        <X className="size-3" />
                                        <span className="sr-only">移除参考音频</span>
                                    </button>
                                ) : null}
                            </div>
                        ))}
                    </div>
                ) : null}
                {hidePrompt ? (
                    <div className="px-1 py-2 text-sm text-muted-foreground">
                        {hideModel3DPrompt
                            ? model3dMinRefs === 0
                                ? `已上传参考图（${activeModelName} 支持单图生成 3D），选择模型质量与贴图精度后即可生成，无需输入提示词。`
                                : `请上传 ${model3dMinRefs || 1}–${model3dMaxRefs ?? 6} 张图片（支持单图或多视角图：正面/背面/左侧/右侧/顶视/底视），选择模型质量与贴图精度后即可生成 3D 模型，无需输入提示词。`
                            : hideImagePrompt
                              ? `请上传 ${imageMinRefs || 1} 张需要超清放大的图片并选择清晰度，无需输入提示词。`
                              : videoLimits.images === 0
                                ? "请上传 1 个源视频并选择输出清晰度，无需输入提示词。"
                                : "请上传参考图和源视频并选择参数，无需输入提示词。"}
                    </div>
                ) : (
                    <CreationPromptEditor
                        value={prompt}
                        references={references}
                        placeholder={
                            type === "agent"
                                ? "描述你想完成的任务，Agent 会先给出生成卡片，确认后再生成…"
                                : type === "image"
                                  ? "描述画面主体、风格、构图、光线和用途，输入 @ 引用参考图…"
                                  : type === "video"
                                    ? "描述镜头运动、主体动作、场景氛围和画面风格，输入 @ 引用参考图…"
                                    : isModel3DType
                                      ? "描述想生成的 3D 模型主体、造型、材质与风格，或上传 1 张参考图按图生 3D…"
                                      : "描述要生成的声音内容、语气和用途，例如温暖自然的中文旁白…"
                        }
                        onChange={onPromptChange}
                        onSubmit={disabled ? () => undefined : onGenerate}
                    />
                )}
                {validationHint ? (
                    <div role="status" className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="size-3.5 shrink-0" />
                        <span>{validationHint}</span>
                    </div>
                ) : null}
                {activeModelPrice && (type === "image" || type === "video" || isAudioType || isModel3DType) ? (
                    <div
                        className={cn(
                            "mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg border px-3 py-1.5 text-xs",
                            type === "video" && activeModelPrice.videoInputSurcharge
                                ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                : "border-border bg-muted/40 text-muted-foreground",
                        )}
                    >
                        <span className="font-medium tabular-nums">
                            {activeModelPrice.totalPrice !== undefined
                                ? `预估本次费用 ${formatRmb(activeModelPrice.totalPrice)}`
                                : `当前单价 ${formatModelUnitPrice(activeModelPrice, CIYUAN_PRICE_UNIT_LABELS)}`}
                        </span>
                        <span className="tabular-nums opacity-90">
                            {type === "image"
                                ? imageOutputsPerRequest > 1
                                    ? `${activeModelPrice.resolution ? `${activeModelPrice.resolution} · ` : ""}每次固定出 ${imageOutputsPerRequest} 张 · ${formatRmb(activeModelPrice.unitPrice)}/组 × ${imageCount}组（共 ${imageCount * imageOutputsPerRequest} 张）`
                                    : `${activeModelPrice.resolution ? `${activeModelPrice.resolution} · ` : ""}${formatModelUnitPrice(activeModelPrice, CIYUAN_PRICE_UNIT_LABELS)} × ${imageCount}张`
                                : isModel3DType
                                  ? `${model3DQualityLabel(model3dQuality)} · ${model3DTextureLabel(model3dTexture)} · 按次计费`
                                  : isAudioType
                                    ? audioSpec?.mode === "music"
                                        ? `${clampMusicDuration(config.audioDuration, audioSpec)}秒 · 按首计费`
                                        : (pricingMap[activeModelName]?.billing_expr?.includes("char_tier") || activeModelName === "Seed-Audio-1.5" || activeModelName.startsWith("MiniMax-Speech-2.8")) && audioCharTier
                                          ? `${promptCharCount > 0 ? `${promptCharCount} 字（${audioCharTier} 字档）` : `${audioCharTier} 字档`} · 按次计费`
                                          : "按条计费"
                                    : activeModelPrice.unit === "second"
                                      ? billedSeconds
                                          ? activeModelPrice.hasBaseFee || (activeModelPrice.totalPrice !== undefined && Math.abs(activeModelPrice.unitPrice * billedSeconds - activeModelPrice.totalPrice) > 1e-4)
                                              ? `含起步价 · ${billedSeconds}秒`
                                              : `${formatModelUnitPrice(activeModelPrice, CIYUAN_PRICE_UNIT_LABELS)} × ${billedSeconds}秒`
                                          : "按源视频时长计费"
                                      : activeModelPrice.resolution
                                        ? `${activeModelPrice.resolution} · 按条计费`
                                        : "按条计费"}
                            {type === "video" && activeModelPrice.videoInputSurcharge
                                ? ` · 含参考视频${formatMultiplier(activeModelPrice.videoInputMultiplier)}`
                                : ""}
                        </span>
                    </div>
                ) : null}
                <div className="mt-2 flex items-center gap-1.5 sm:flex-wrap sm:gap-2">
                    <Select value={type} onValueChange={(value) => onTypeChange(value as CreateMode)}>
                        <SelectTrigger size="sm" aria-label="创作类型" className="shrink-0 rounded-lg sm:hidden"><SelectValue /></SelectTrigger>
                        <SelectContent>{visibleCreateTypes.map(([value, , short]) => <SelectItem key={value} value={value}>{short}</SelectItem>)}</SelectContent>
                    </Select>
                    <LayoutGroup id={`create-type-${typeIndicatorId}`}>
                        <div className="relative hidden shrink-0 sm:flex items-center rounded-[10px] border bg-muted/60 p-0.5" role="tablist" aria-label="创作类型" onMouseLeave={() => setHoveredType(null)}>
                            {visibleCreateTypes.map(([value, label]) => {
                                const active = type === value;
                                return (
                                    <button
                                        key={value}
                                        type="button"
                                        role="tab"
                                        aria-selected={active}
                                        className={cn(
                                            "relative h-7 rounded-[7px] px-3 text-sm transition-colors duration-150",
                                            active ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                                        )}
                                        onMouseEnter={() => setHoveredType(value)}
                                        onClick={() => onTypeChange(value)}
                                    >
                                        <AnimatePresence>
                                            {hoveredType === value && !active ? (
                                                <motion.span
                                                    layoutId={`hover-${typeIndicatorId}`}
                                                    initial={{ opacity: 0 }}
                                                    animate={{ opacity: 1 }}
                                                    exit={{ opacity: 0 }}
                                                    transition={{ layout: MOTION_TAB_SPRING, opacity: { duration: 0.14 } }}
                                                    aria-hidden="true"
                                                    className="pointer-events-none absolute inset-0 rounded-[7px] bg-foreground/[0.06]"
                                                />
                                            ) : null}
                                        </AnimatePresence>
                                        {active ? <motion.span layoutId={typeIndicatorId} className="pointer-events-none absolute inset-0 rounded-[7px] bg-background shadow-sm dark:bg-input/80" transition={MOTION_TAB_SPRING} /> : null}
                                        <span className="relative z-10">{label}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </LayoutGroup>
                    <CiyuanModelPicker
                        config={config}
                        value={activeModelValue}
                        capability={type === "agent" ? "text" : isAudioType ? "audio" : type}
                        filter={pickerFilter}
                        onChange={handleModelChange}
                        className="min-w-0 flex-1 sm:max-w-[240px] sm:min-w-[9rem] sm:flex-none"
                        onMissingConfig={() => openConfigDialog(false)}
                        pricingContext={pricingContext}
                    />
                    {type === "agent" ? (
                        <>
                            <CreateAgentSettings />
                            <CiyuanAgentSkillPicker
                                surface="create"
                                value={agentSkillId ?? null}
                                onChange={(next) => onAgentSkillChange?.(next)}
                                disabled={running}
                            />
                        </>
                    ) : <Popover>
                        <PopoverTrigger asChild>
                            <Button type="button" variant="outline" aria-label="生成参数" className="h-8 shrink-0 rounded-lg px-2.5 font-normal sm:px-3">
                                <SlidersHorizontal data-icon="inline-start" />
                                <span className="hidden truncate sm:inline">{summary}</span>
                            </Button>
                        </PopoverTrigger>
                        <PopoverContent align="start" side="top" collisionPadding={12} onOpenAutoFocus={(event) => event.preventDefault()}
                            className={cn("thin-scrollbar overflow-y-auto overscroll-contain p-4", type === "image" ? "max-h-[min(680px,var(--radix-popover-content-available-height,70dvh))] w-[min(520px,calc(100vw-24px))]" : "max-h-[min(560px,var(--radix-popover-content-available-height,70dvh))] w-[min(360px,calc(100vw-24px))]")}>
                            {type === "image"
                                ? <CiyuanImageSettingsPanel config={config} model={activeModelValue} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="w-full space-y-4" />
                                : type === "video"
                                    ? <CiyuanVideoSettingsPanel config={config} model={activeModelValue} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="w-full space-y-4" />
                                    : isModel3DType
                                      ? <CiyuanModel3DSettingsPanel config={config} model={activeModelValue} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="w-full space-y-4" />
                                      : <CiyuanAudioSettingsPanel config={config} model={activeModelValue} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="w-full space-y-4" />}
                        </PopoverContent>
                    </Popover>}
                    <TooltipProvider>
                        {showPromptOptimizer ? <ComposerTool label="AI 生成提示词" icon={<Sparkles className="size-4" />} onClick={onOpenPromptOptimizer!} /> : null}
                        {hidePrompt ? null : <ComposerTool label="提示词库" icon={<BookOpen className="size-4" />} onClick={onOpenPrompts} />}
                        <ComposerTool label="我的资产" icon={<FolderPlus className="size-4" />} onClick={onOpenAssets} />
                    </TooltipProvider>
                    <ClickSpark className="ml-auto shrink-0">
                        <Button type="button" size="icon" className="shrink-0 rounded-full" disabled={running ? !onStop : disabled} aria-busy={running} onClick={running && onStop ? onStop : onGenerate}>
                            {running && onStop ? <Square className="size-4 fill-current" /> : running ? <LoaderCircle className="animate-spin" /> : <Send />}
                            <span className="sr-only">{running && onStop ? "停止" : "生成"}</span>
                        </Button>
                    </ClickSpark>
                </div>
            </div>
            <input
                ref={fileInput}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                    if (event.target.files) onAddFiles(Array.from(event.target.files));
                    event.target.value = "";
                }}
            />
            <input
                ref={videoInput}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                multiple
                className="hidden"
                onChange={(event) => {
                    if (event.target.files) onAddVideoFiles?.(Array.from(event.target.files));
                    event.target.value = "";
                }}
            />
            <input
                ref={audioInput}
                type="file"
                accept="audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/ogg"
                multiple
                className="hidden"
                onChange={(event) => {
                    if (event.target.files) onAddAudioFiles?.(Array.from(event.target.files));
                    event.target.value = "";
                }}
            />
        </div>
    );
}

function ComposerTool({ label, icon, onClick }: { label: string; icon: ReactNode; onClick: () => void }) {
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}>{icon}</Button>
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
        </Tooltip>
    );
}
