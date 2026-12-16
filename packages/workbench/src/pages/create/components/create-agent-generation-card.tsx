import { AlertTriangle, AudioLines, Box, CheckCircle2, Clock3, Image as ImageIcon, LoaderCircle, Music, SlidersHorizontal, Video, XCircle } from "lucide-react";
import { useState } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@infinite-canvas/plugin-sdk/ui/popover";
import type { ModelCapability } from "@infinite-canvas/shared/models";
import { clampMusicDuration, CiyuanAudioSettingsPanel, formatCiyuanAudioSummary, normalizeCiyuanAudioFormat, normalizeCiyuanSampleRate, sanitizeCiyuanVoice } from "@workbench/ciyuan/audio-settings-panel";
import { getCiyuanAudioMode, getCiyuanModel, getModel3DMaxImages, getModel3DMinImages } from "@workbench/ciyuan/catalog";
import { CiyuanImageSettingsPanel, imageQualityLabel, imageSizeLabel } from "@workbench/ciyuan/image-settings-panel";
import { CIYUAN_PRICE_UNIT_LABELS, CiyuanModelPicker } from "@workbench/ciyuan/model-picker";
import { CiyuanModel3DSettingsPanel, formatCiyuanModel3DSummary } from "@workbench/ciyuan/model3d-settings-panel";
import {
    model3DQualityLabel,
    model3DTextureLabel,
    normalizeModel3DFormat,
    normalizeModel3DQuality,
    normalizeModel3DSmoothness,
    normalizeModel3DTexture,
    validateModel3DViews,
} from "@workbench/ciyuan/model3d-spec";
import { formatModelUnitPrice, formatRmb, resolveModelPrice } from "@workbench/ciyuan/pricing";
import { useCiyuanStore } from "@workbench/ciyuan/store";
import { formatTaskProgressLabel, useTaskProgressStore } from "@workbench/ciyuan/task-progress-store";
import { CiyuanVideoSettingsPanel, videoResolutionLabel, videoSecondsLabel, videoSizeLabel } from "@workbench/ciyuan/video-settings-panel";
import { ImageThumbnail } from "@workbench/components/image-thumbnail";
import { canvasThemes } from "@workbench/lib/canvas-theme";
import { modelOptionName, selectableModelsByCapability, useConfigStore, type AiConfig } from "@workbench/stores/use-config-store";
import { clampVideoSeconds, computeMediaSize, computeVideoSize } from "@workbench/lib/media-size";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import type { CreateAgentItem } from "@workbench/services/create/agent-logs";
import type { CreateLog } from "@workbench/services/create/logs";
import { CreateEntry, type CreateEntryActions } from "./create-entry";

type GenerationKind = "image" | "video" | "music" | "speech" | "audio" | "model3d";
type ToolItem = Extract<CreateAgentItem, { role: "tool" }>;

const kindMeta: Record<GenerationKind, { label: string; icon: typeof ImageIcon; capability: ModelCapability; modelKey: "imageModel" | "videoModel" | "audioModel" | "model3dModel" }> = {
    image: { label: "生成图片", icon: ImageIcon, capability: "image", modelKey: "imageModel" },
    video: { label: "生成视频", icon: Video, capability: "video", modelKey: "videoModel" },
    music: { label: "生成音乐", icon: Music, capability: "audio", modelKey: "audioModel" },
    speech: { label: "生成语音", icon: AudioLines, capability: "audio", modelKey: "audioModel" },
    audio: { label: "生成音频", icon: Music, capability: "audio", modelKey: "audioModel" },
    model3d: { label: "生成 3D 模型", icon: Box, capability: "model3d", modelKey: "model3dModel" },
};

const statusMeta = {
    running: { label: "准备中…", className: "border-border bg-background text-muted-foreground", icon: LoaderCircle, spin: true },
    waiting: { label: "待确认", className: "border-amber-600/30 bg-amber-500/10 text-amber-700 dark:text-amber-400", icon: Clock3, spin: false },
    generating: { label: "生成中…", className: "border-border bg-background text-muted-foreground", icon: LoaderCircle, spin: true },
    done: { label: "已完成", className: "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400", icon: CheckCircle2, spin: false },
    failed: { label: "失败", className: "border-destructive/30 bg-destructive/10 text-destructive", icon: XCircle, spin: false },
    rejected: { label: "已拒绝", className: "border-border bg-background text-muted-foreground", icon: XCircle, spin: false },
} as const;

function kindOf(toolName: string): GenerationKind | null {
    return toolName === "generate_image"
        ? "image"
        : toolName === "generate_video"
          ? "video"
          : toolName === "generate_music"
            ? "music"
            : toolName === "generate_speech"
              ? "speech"
              : toolName === "generate_audio"
                ? "audio"
                : toolName === "generate_3d"
                  ? "model3d"
                  : null;
}

function draftValues(kind: GenerationKind | null, input: unknown, config: AiConfig): Partial<AiConfig> {
    if (!kind) return {};
    const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    const values: Partial<AiConfig> = {};
    const capability = kindMeta[kind].capability;
    const available = selectableModelsByCapability(config, capability);
    const targetAudioMode = kind === "music" ? "music" : kind === "speech" ? "tts" : undefined;
    const model = typeof raw.model === "string" ? raw.model.trim() : "";
    const matchedRequested = available.find((id) => id === model || modelOptionName(id) === model);
    if (matchedRequested && (!targetAudioMode || getCiyuanAudioMode(modelOptionName(matchedRequested)) === targetAudioMode)) {
        if (kind === "image") values.imageModel = matchedRequested;
        else if (kind === "video") values.videoModel = matchedRequested;
        else if (kind === "model3d") values.model3dModel = matchedRequested;
        else values.audioModel = matchedRequested;
    } else if (targetAudioMode) {
        const currentAudio = config.audioModel && getCiyuanAudioMode(modelOptionName(config.audioModel)) === targetAudioMode && available.includes(config.audioModel)
            ? config.audioModel
            : undefined;
        const firstSubModel = currentAudio || available.find((id) => getCiyuanAudioMode(modelOptionName(id)) === targetAudioMode);
        if (firstSubModel) values.audioModel = firstSubModel;
    }
    if (kind === "image") {
        if (typeof raw.quality === "string" && raw.quality) values.quality = raw.quality;
        if (typeof raw.ratio === "string" && raw.ratio) values.size = computeMediaSize(typeof raw.scale === "string" ? raw.scale : "auto", raw.ratio);
        if (typeof raw.count === "number" && Number.isFinite(raw.count)) values.count = String(Math.max(1, Math.min(10, Math.floor(raw.count))));
    } else if (kind === "video") {
        const resolution = typeof raw.resolution === "string" ? raw.resolution : undefined;
        if (resolution) values.vquality = resolution;
        if (typeof raw.ratio === "string" && raw.ratio) values.videoSize = computeVideoSize(resolution ?? "720", raw.ratio);
        if (typeof raw.seconds === "number" && Number.isFinite(raw.seconds)) values.videoSeconds = clampVideoSeconds(String(raw.seconds));
        if (typeof raw.generateAudio === "boolean") values.videoGenerateAudio = String(raw.generateAudio);
        if (typeof raw.watermark === "boolean") values.videoWatermark = String(raw.watermark);
        if (raw.mode === "frames" || raw.mode === "reference") values.videoMode = raw.mode;
    } else if (kind === "model3d") {
        const spec = getCiyuanModel(modelOptionName(values.model3dModel || config.model3dModel || ""))?.model3d;
        values.model3dQuality = normalizeModel3DQuality(raw.quality, spec);
        values.model3dSmoothness = normalizeModel3DSmoothness(raw.smoothness, spec);
        values.model3dTexture = normalizeModel3DTexture(raw.texture, spec);
        values.model3dFormat = normalizeModel3DFormat(raw.outputFormat, spec);
    } else {
        const spec = getCiyuanModel(modelOptionName(values.audioModel || config.audioModel || ""))?.audio;
        if (typeof raw.duration === "number" && Number.isFinite(raw.duration)) {
            values.audioDuration = String(clampMusicDuration(raw.duration, spec));
        } else if (typeof raw.duration === "string" && raw.duration.trim()) {
            values.audioDuration = String(clampMusicDuration(raw.duration, spec));
        }
        const voiceRaw = typeof raw.voiceId === "string" ? raw.voiceId : typeof raw.voice === "string" ? raw.voice : "";
        const sanitizedVoice = sanitizeCiyuanVoice(voiceRaw);
        if (sanitizedVoice) values.audioVoice = sanitizedVoice;
        const formatRaw = typeof raw.outputFormat === "string" ? raw.outputFormat : typeof raw.format === "string" ? raw.format : "";
        if (formatRaw && spec?.supports_format) values.audioFormat = normalizeCiyuanAudioFormat(formatRaw, spec);
        if ((typeof raw.sampleRate === "number" || typeof raw.sampleRate === "string") && spec?.supports_format) {
            values.audioSampleRate = String(normalizeCiyuanSampleRate(raw.sampleRate, spec));
        }
        if (typeof raw.speed === "string" && raw.speed) values.audioSpeed = raw.speed;
    }
    return values;
}

function readPrompt(input: unknown) {
    if (!input || typeof input !== "object" || !("prompt" in input)) return "";
    const prompt = (input as { prompt?: unknown }).prompt;
    return typeof prompt === "string" ? prompt.trim() : "";
}

function summary(kind: GenerationKind, config: AiConfig) {
    if (kind === "image") return `${imageQualityLabel(config.quality || "auto")} · ${imageSizeLabel(config.size || "auto")} · ${Math.max(1, Number(config.count) || 1)} 张`;
    if (kind === "video") return `${videoResolutionLabel(config.vquality)} · ${videoSizeLabel(config.videoSize)} · ${videoSecondsLabel(config.videoSeconds)}`;
    if (kind === "model3d") return formatCiyuanModel3DSummary(config, config.model3dModel);
    return formatCiyuanAudioSummary(config, config.audioModel);
}

export function CreateAgentGenerationCard({ item, config, log, actions, onConfirm, onReject }: {
    item: ToolItem;
    config: AiConfig;
    log?: CreateLog;
    actions: CreateEntryActions;
    onConfirm: (overrides: Partial<AiConfig>) => Promise<void>;
    onReject: () => void;
}) {
    const kind = kindOf(item.toolName);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const pricingMap = useCiyuanStore((state) => state.pricing);
    const groupRatios = useCiyuanStore((state) => state.groupRatios);
    const autoGroups = useCiyuanStore((state) => state.autoGroups);
    const userGroup = useCiyuanStore((state) => state.user?.group);
    const [values, setValues] = useState<Partial<AiConfig>>(() => draftValues(kind, item.input, config));
    const [busy, setBusy] = useState(false);
    if (!kind) return null;
    const meta = kindMeta[kind];
    const panelConfig = { ...config, ...values };
    const prompt = readPrompt(item.input);
    // 有生成记录时以记录状态为准，避免旧会话快照把已生成的卡片显示成「失败」或一直「生成中」。
    const displayStatus = log ? (log.status === "success" ? "done" : log.status === "failed" || log.status === "interrupted" ? "failed" : "generating") : item.status;
    const status = statusMeta[displayStatus];
    const progressKey = displayStatus === "generating" && log
        ? (log.kind === "video"
              ? `video:${log.id}`
              : log.kind === "audio"
                ? `audio:${log.id}`
                : log.kind === "model3d"
                  ? `model3d:${log.id}`
                  : log.kind === "image" && log.slots[0]?.id
                    ? `image:${log.id}:${log.slots[0].id}`
                    : "")
        : "";
    const modelFilter = kind === "music"
        ? (name: string) => getCiyuanAudioMode(name) === "music"
        : kind === "speech"
          ? (name: string) => getCiyuanAudioMode(name) === "tts"
          : undefined;
    const model3dModelName = kind === "model3d" ? modelOptionName(panelConfig.model3dModel || config.model || "") : "";
    const model3dCiyuanModel = model3dModelName ? getCiyuanModel(model3dModelName) : undefined;
    const model3dSpec = model3dCiyuanModel?.model3d;
    const model3dQuality = kind === "model3d" ? normalizeModel3DQuality(panelConfig.model3dQuality, model3dSpec) : undefined;
    const model3dTexture = kind === "model3d" ? normalizeModel3DTexture(panelConfig.model3dTexture, model3dSpec) : undefined;
    const model3dMinRefs = kind === "model3d" ? getModel3DMinImages(model3dModelName, model3dSpec) : 0;
    const model3dMaxRefs = kind === "model3d" ? getModel3DMaxImages(model3dModelName, model3dSpec) : undefined;
    const refCount = item.references?.length ?? 0;
    const rawModel3dViews =
        kind === "model3d" && item.input && typeof item.input === "object" && Array.isArray((item.input as { views?: unknown }).views)
            ? ((item.input as { views?: unknown[] }).views ?? []).map((view) => (typeof view === "string" ? view : "auto"))
            : [];
    const model3dRefError =
        kind !== "model3d"
            ? ""
            : refCount < model3dMinRefs
              ? `当前 3D 模型至少需要 ${model3dMinRefs} 张参考图（仅支持 1–${model3dMaxRefs ?? 6} 张图片），请先上传或由助手先生成图片。`
              : refCount === 0 && model3dMinRefs === 0 && !prompt.trim()
                ? "当前 3D 模型在无参考图时需填写文字描述，或先上传 1 张参考图。"
                : model3dMaxRefs !== undefined && refCount > model3dMaxRefs
                  ? `当前 3D 模型最多支持 ${model3dMaxRefs} 张参考图。`
                  : (model3dSpec?.views && model3dSpec.views.length === 0 ? "" : validateModel3DViews(rawModel3dViews, refCount, model3dSpec?.views).error || "");
    const model3dPrice =
        kind === "model3d" && model3dModelName
            ? resolveModelPrice(pricingMap[model3dModelName], {
                  capability: "model3d",
                  quality: model3dQuality,
                  texture: model3dTexture,
                  hasImage: refCount > 0,
                  userGroup,
                  groupRatios,
                  autoGroups,
                  spec: model3dCiyuanModel,
              })
            : null;
    const progressEntry = useTaskProgressStore((state) => (progressKey ? state.entries[progressKey] : undefined));
    const statusLabel = displayStatus === "generating" && progressEntry ? formatTaskProgressLabel(progressEntry, { compact: true }).text : status.label;
    const compact = Boolean(log) || item.status === "rejected";
    const StatusIcon = status.icon;
    const Icon = meta.icon;
    const disabled = busy || item.status === "running" || item.status === "generating";
    const update = (key: keyof AiConfig, value: string) => setValues((current) => ({ ...current, [key]: value }));

    return (
        <div className="space-y-4">
        <section className="not-prose w-full overflow-hidden rounded-xl border bg-card">
            <div className="flex items-center justify-between gap-3 border-b bg-muted/30 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="truncate text-sm font-medium">{meta.label}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">由 Agent 发起</span>
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-5 tabular-nums ${status.className}`}>
                    <StatusIcon className={`size-3${status.spin ? " animate-spin" : ""}`} aria-hidden="true" />
                    {statusLabel}
                </span>
            </div>
            <div className={compact ? "space-y-2 p-3" : "space-y-3 p-3"}>
                {prompt ? (compact
                    ? <div className="rounded-lg bg-muted/40 px-3 py-2"><p className="line-clamp-2 overflow-hidden break-words text-sm leading-6 text-muted-foreground" style={{ maxHeight: "3rem" }} title={prompt}>{prompt.replace(/\s+/g, " ")}</p></div>
                    : <p className="whitespace-pre-wrap break-words rounded-lg bg-muted/40 px-3 py-2 text-sm leading-6">{prompt}</p>) : null}
                {item.references?.length ? <div className="flex flex-wrap items-center gap-2">
                    {item.references.map((reference) => <div key={reference.id} className={`${compact ? "size-10" : "size-12"} shrink-0 overflow-hidden rounded-lg border bg-muted`} title={reference.name}>
                        {reference.storageKey ? <ImageThumbnail storageKey={reference.storageKey} alt={reference.name} className="size-full" /> : reference.url || reference.dataUrl ? <img src={reference.url || reference.dataUrl} alt={reference.name} className="size-full object-cover" /> : null}
                    </div>)}
                </div> : null}
                {compact ? (item.status === "rejected" ? <p className="text-xs text-muted-foreground">已拒绝这张生成卡片，等 Agent 调整后续操作。</p> : null) : <>
                {kind === "model3d" && model3dRefError ? (
                    <div role="status" className="flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="size-3.5 shrink-0" />
                        <span>{model3dRefError}</span>
                    </div>
                ) : null}
                {kind === "model3d" && model3dPrice ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
                        <span className="font-medium tabular-nums">
                            {model3dPrice.totalPrice !== undefined
                                ? `预估本次费用 ${formatRmb(model3dPrice.totalPrice)}`
                                : `当前单价 ${formatModelUnitPrice(model3dPrice, CIYUAN_PRICE_UNIT_LABELS)}`}
                        </span>
                        <span className="tabular-nums opacity-90">
                            {model3DQualityLabel(model3dQuality)} · {model3DTextureLabel(model3dTexture)} · 按次计费
                        </span>
                    </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                    <CiyuanModelPicker config={config} value={panelConfig[meta.modelKey]} capability={meta.capability} filter={modelFilter} className="max-w-[220px]"
                        onChange={(model) => update(meta.modelKey, model)} onMissingConfig={() => openConfigDialog(true, "builtin:channels")} />
                    <Popover>
                        <PopoverTrigger asChild>
                            <Button type="button" variant="outline" className="h-8 min-w-0 rounded-full px-3 font-normal">
                                <SlidersHorizontal data-icon="inline-start" />
                                <span className="truncate">{summary(kind, panelConfig)}</span>
                            </Button>
                        </PopoverTrigger>
                        <PopoverContent align="start" side="top" collisionPadding={12} onOpenAutoFocus={(event) => event.preventDefault()}
                            className="thin-scrollbar max-h-[min(560px,var(--radix-popover-content-available-height,70dvh))] w-[min(520px,calc(100vw-24px))] overflow-y-auto overscroll-contain p-4">
                            {kind === "image" ? <CiyuanImageSettingsPanel config={panelConfig} model={panelConfig.imageModel} onConfigChange={update} theme={theme} showTitle={false} className="w-full space-y-4" />
                                : kind === "video" ? <CiyuanVideoSettingsPanel config={panelConfig} model={panelConfig.videoModel} onConfigChange={update} theme={theme} showTitle={false} className="w-full space-y-4" />
                                    : kind === "model3d" ? <CiyuanModel3DSettingsPanel config={panelConfig} model={panelConfig.model3dModel} onConfigChange={update} theme={theme} showTitle={false} className="w-full space-y-4" />
                                        : <CiyuanAudioSettingsPanel config={panelConfig} model={panelConfig.audioModel} onConfigChange={update} theme={theme} showTitle={false} className="w-full space-y-4" />}
                        </PopoverContent>
                    </Popover>
                    <div className="ml-auto flex items-center gap-2">
                        <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => { if (!busy) onReject(); }}>拒绝</Button>
                        <Button type="button" size="sm" disabled={disabled || (kind === "model3d" ? Boolean(model3dRefError) : !prompt)} aria-busy={disabled} onClick={async () => {
                            if (busy) return;
                            setBusy(true);
                            try { await onConfirm(values); } finally { setBusy(false); }
                        }}>
                            {disabled ? <LoaderCircle className="size-4 animate-spin" /> : null}
                            {item.status === "generating" ? "生成中…" : "确认生成"}
                        </Button>
                    </div>
                </div>
                </>}
            </div>
        </section>
        {log ? <CreateEntry log={log} actions={actions} hidePrompt /> : null}
        </div>
    );
}
