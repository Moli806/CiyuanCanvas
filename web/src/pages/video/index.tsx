import { ArrowLeft, ArrowRight, CheckSquare, ClipboardPaste, Download, FolderPlus, History, LoaderCircle, Music, Plus, SlidersHorizontal, Sparkles, Trash2, Upload, VideoIcon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from "react";
import { App, Button, Checkbox, Drawer, Empty, Input, Modal, Tag, Typography } from "antd";
import localforage from "localforage";
import { nanoid } from "nanoid";
import { saveAs } from "file-saver";
import { useTranslation } from "react-i18next";

import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { ModelPicker, type ModelPickerPricingContext } from "@/components/model-picker";
import { PromptOptimizerDialog } from "@/components/prompt-optimizer-dialog";
import { VideoSettingsPanel, normalizeVideoResolutionValue, normalizeVideoSizeValue, videoModeLabel, videoResolutionLabel, videoSizeLabel } from "@/components/video-settings-panel";
import { canvasThemes } from "@/lib/canvas-theme";
import { clampVideoSeconds } from "@/lib/media-size";
import { formatModelUnitPrice, formatMultiplier, formatRmb, resolveModelPrice, type ModelPriceUnit } from "@/lib/model-pricing";
import { useWorkbenchModel } from "@/hooks/use-workbench-model";
import { formatBytes, formatDuration } from "@/lib/image-utils";
import { deleteStoredMedia, resolveMediaUrl, uploadMediaFile } from "@/services/file-storage";
import { getCanvasLocalSessionEpoch } from "@/services/image-attempts";
import { resolveImageUrl, ensureImagePreview, getImagePreviewRevision, previewUrlFor, subscribeImagePreviews, uploadImage } from "@/services/image-storage";
import { createVideoGenerationTask, isVideoTaskFailed, storeGeneratedVideo, waitForVideoGenerationTask, type VideoGenerationTask } from "@/services/api/video";
import { CiyuanUnauthorizedError, getCiyuanModel, usesSourceVideoDuration, type CiyuanVideoSpec } from "@/services/ciyuan";
import { useAssetStore } from "@/stores/use-asset-store";
import { useCiyuanStore } from "@/stores/use-ciyuan-store";
import { useWorkbenchAgentStore } from "@/stores/use-workbench-agent-store";
import { boolConfig, modelOptionLabel, modelOptionName, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/types/media";
import i18n from "@/i18n";

type GeneratedVideo = {
    id: string;
    url: string;
    serverUrl?: string;
    storageKey: string;
    durationMs: number;
    width: number;
    height: number;
    bytes: number;
    mimeType: string;
};

type GenerationResult = {
    id: string;
    status: "pending" | "success" | "failed" | "interrupted";
    video?: GeneratedVideo;
    error?: string;
    resumeLog?: GenerationLog;
};

type GenerationLog = {
    id: string;
    createdAt: number;
    title: string;
    prompt: string;
    time: string;
    model: string;
    config: GenerationLogConfig;
    references: ReferenceImage[];
    videoReferences?: ReferenceVideo[];
    audioReferences?: ReferenceAudio[];
    durationMs: number;
    size: string;
    resolution: string;
    seconds: string;
    status: GenerationResult["status"];
    task?: VideoGenerationTask;
    terminalFailure?: boolean;
    video?: GeneratedVideo;
    error?: string;
};

type GenerationLogConfig = Pick<AiConfig, "model" | "videoModel" | "size" | "vquality" | "videoSeconds" | "videoGenerateAudio" | "videoWatermark" | "videoMode">;

type UpdateAiConfig = <K extends keyof AiConfig>(key: K, value: AiConfig[K]) => void;

const LOG_STORE_KEY = "infinite-canvas:video_generation_logs";
const CANVAS_OWNER_KEY = "ciyuan-canvas-owner";
const logStore = localforage.createInstance({ name: "infinite-canvas", storeName: "video_generation_logs" });

type VideoSessionGuard = {
    signal: AbortSignal;
    localEpoch: number;
    isStale: () => boolean;
    dispose: () => void;
};

function createVideoSessionGuard(mountSignal: AbortSignal): VideoSessionGuard {
    const state = useCiyuanStore.getState();
    const ownerId = state.user?.id;
    const localEpoch = getCanvasLocalSessionEpoch();
    const controller = new AbortController();
    const abort = () => {
        if (!controller.signal.aborted) {
            controller.abort(new DOMException("Session changed", "AbortError"));
        }
    };
    if (mountSignal.aborted) abort();
    else mountSignal.addEventListener("abort", abort, { once: true });
    const unsubscribe = useCiyuanStore.subscribe((next) => {
        if (next.user?.id !== ownerId || next.status === "unauthenticated") abort();
    });
    const onStorage = (event: StorageEvent) => {
        if ((!event.key || event.key === CANVAS_OWNER_KEY) && ownerId !== undefined && localStorage.getItem(CANVAS_OWNER_KEY) !== String(ownerId)) {
            abort();
        }
    };
    if (typeof window !== "undefined") {
        window.addEventListener("storage", onStorage);
    }
    const isStale = () =>
        controller.signal.aborted ||
        mountSignal.aborted ||
        getCanvasLocalSessionEpoch() !== localEpoch ||
        useCiyuanStore.getState().user?.id !== ownerId ||
        (ownerId !== undefined && typeof localStorage !== "undefined" && localStorage.getItem(CANVAS_OWNER_KEY) !== null && localStorage.getItem(CANVAS_OWNER_KEY) !== String(ownerId));
    const dispose = () => {
        mountSignal.removeEventListener("abort", abort);
        unsubscribe();
        if (typeof window !== "undefined") {
            window.removeEventListener("storage", onStorage);
        }
    };
    return { signal: controller.signal, localEpoch, isStale, dispose };
}

const VIDEO_REFERENCE_MAX_BYTES = 50 << 20;
const AUDIO_REFERENCE_MAX_BYTES = 20 << 20;
const VIDEO_REFERENCE_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);
const AUDIO_REFERENCE_TYPES = new Set(["audio/mpeg", "audio/wav", "audio/x-wav", "audio/mp4", "audio/ogg"]);

type ReferenceLimits = { images: number; videos: number; audios: number; total?: number };

function videoReferenceLimits(spec: CiyuanVideoSpec | undefined, framesMode: boolean): ReferenceLimits {
    if (!spec || spec.prompt_only || spec.spec_required) return { images: 0, videos: 0, audios: 0 };
    if (framesMode) return { images: Math.min(2, spec.max_images), videos: 0, audios: 0 };
    return { images: spec.max_images, videos: spec.max_videos, audios: spec.max_audios, total: spec.max_total_refs };
}


export default function VideoPage() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const videoInputRef = useRef<HTMLInputElement>(null);
    const audioInputRef = useRef<HTMLInputElement>(null);
    const dragDepthRef = useRef(0);
    const activeLogIdsRef = useRef<Set<string>>(new Set());
    const pageController = useRef(new AbortController());
    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addAsset = useAssetStore((state) => state.addAsset);
    const [prompt, setPrompt] = useState("");
    const [references, setReferences] = useState<ReferenceImage[]>([]);
    const [videoReferences, setVideoReferences] = useState<ReferenceVideo[]>([]);
    const [audioReferences, setAudioReferences] = useState<ReferenceAudio[]>([]);
    const [results, setResults] = useState<GenerationResult[]>([]);
    const [logs, setLogs] = useState<GenerationLog[]>([]);
    const [running, setRunning] = useState(false);
    const [logsOpen, setLogsOpen] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [promptOptimizerOpen, setPromptOptimizerOpen] = useState(false);
    const [startedAt, setStartedAt] = useState(0);
    const [elapsedMs, setElapsedMs] = useState(0);
    const [now, setNow] = useState(() => Date.now());
    const [selectedLogIds, setSelectedLogIds] = useState<string[]>([]);
    const [previewLog, setPreviewLog] = useState<GenerationLog | null>(null);
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const [referenceDragTarget, setReferenceDragTarget] = useState<"image" | "video" | "audio" | null>(null);
    const [autoRunToken, setAutoRunToken] = useState(0);
    const videoCommand = useWorkbenchAgentStore((state) => state.videoCommand);
    const clearVideoCommand = useWorkbenchAgentStore((state) => state.clearVideoCommand);
    const updateAgentTask = useWorkbenchAgentStore((state) => state.updateTask);
    const processedCommandRef = useRef(0);
    const agentTaskIdRef = useRef<string | undefined>(undefined);

    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { model, unavailableModel, selectModel } = useWorkbenchModel("video", (value) => {
        setPrompt(value);
        updateConfig("videoMode", "reference");
        if (!running) {
            setPreviewLog(null);
            setResults([]);
            setReferences([]);
            setVideoReferences([]);
            setAudioReferences([]);
        }
    });
    const activeModelName = modelOptionName(model);
    const spec = getCiyuanModel(activeModelName)?.video;
    const framesMode = Boolean(spec?.frames && effectiveConfig.videoMode === "frames");
    const hasReferenceVideo = !framesMode && videoReferences.length > 0;
    const activeResolution = normalizeResolution(effectiveConfig.vquality) || spec?.default_resolution || "";
    const pricingMap = useCiyuanStore((state) => state.pricing);
    const groupRatios = useCiyuanStore((state) => state.groupRatios);
    const autoGroups = useCiyuanStore((state) => state.autoGroups);
    const userGroup = useCiyuanStore((state) => state.user?.group);
    const activeUserId = useCiyuanStore((state) => state.user?.id);
    const sourceDurationSeconds =
        spec && usesSourceVideoDuration(spec) && videoReferences[0]?.durationMs
            ? Math.min(spec.max_seconds, Math.max(Math.max(1, Math.round(spec.min_seconds)), Math.round(videoReferences[0].durationMs / 1000)))
            : undefined;
    const billedSeconds = usesSourceVideoDuration(spec)
        ? sourceDurationSeconds
        : spec?.prompt_only
          ? undefined
          : Number(normalizeVideoSeconds(effectiveConfig.videoSeconds, spec, activeModelName, effectiveConfig.videoMode)) || undefined;
    const videoPricingContext: ModelPickerPricingContext = {
        hasReferenceVideo,
        resolution: activeResolution,
        showTriggerPrice: true,
    };
    const activeModelPrice = resolveModelPrice(pricingMap[activeModelName], {
        capability: "video",
        hasReferenceVideo,
        resolution: activeResolution,
        seconds: billedSeconds,
        userGroup,
        groupRatios,
        autoGroups,
        spec: getCiyuanModel(activeModelName),
    });
    const priceUnitLabels: Record<ModelPriceUnit, string> = {
        second: t("workbench.priceUnitSecond"),
        clip: t("workbench.priceUnitClip"),
        image: t("workbench.priceUnitImage"),
        request: t("workbench.priceUnitRequest"),
    };
    const limits = videoReferenceLimits(spec, framesMode);
    const totalReferences = references.length + videoReferences.length + audioReferences.length;
    const omniReferenceMissing = Boolean(spec?.requires_all_refs) && (!references.length || !videoReferences.length || !audioReferences.length);
    const framesMissing = framesMode && references.length !== 2;
    const requiredReferencesMissing = references.length < (spec?.min_images ?? 0) || videoReferences.length < (spec?.min_videos ?? (spec?.prompt_optional ? 1 : 0));
    const canGenerate = Boolean(model && spec && !spec.spec_required && isAiConfigReady(effectiveConfig, model)) && (Boolean(prompt.trim()) || Boolean(spec?.prompt_optional)) && !omniReferenceMissing && !framesMissing && !requiredReferencesMissing;

    useEffect(() => {
        if (!running || !startedAt) return;
        const timer = window.setInterval(() => setElapsedMs(performance.now() - startedAt), 1000);
        return () => window.clearInterval(timer);
    }, [running, startedAt]);

    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        pageController.current = controller;
        return () => controller.abort();
    }, []);

    useEffect(() => {
        if (!activeUserId) {
            activeLogIdsRef.current.clear();
            setLogs([]);
            setResults([]);
            setPreviewLog(null);
            setRunning(false);
            return;
        }
        void refreshLogs();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeUserId]);

    useEffect(() => {
        const onVisible = () => {
            if (document.visibilityState === "visible") void refreshLogs();
        };
        document.addEventListener("visibilitychange", onVisible);
        return () => document.removeEventListener("visibilitychange", onVisible);
    }, []);

    const limitsKeyRef = useRef(`${model}|${framesMode}`);
    useEffect(() => {
        const key = `${model}|${framesMode}`;
        const previous = limitsKeyRef.current;
        limitsKeyRef.current = key;
        if (previous === key) return;
        const next = videoReferenceLimits(spec, framesMode);
        let refs = references.slice(0, next.images);
        let videos = videoReferences.slice(0, next.videos);
        let audios = audioReferences.slice(0, next.audios);
        if (next.total) {
            let budget = next.total;
            refs = refs.slice(0, budget);
            budget -= refs.length;
            videos = videos.slice(0, budget);
            budget -= videos.length;
            audios = audios.slice(0, budget);
        }
        const trimmed = refs.length !== references.length || videos.length !== videoReferences.length || audios.length !== audioReferences.length;
        setReferences(refs);
        setVideoReferences(videos);
        setAudioReferences(audios);
        if (trimmed) message.warning(t("videoWorkbench.modelLimitsChanged"));
    }, [model, framesMode, spec, references, videoReferences, audioReferences, message, t]);

    const referenceRoom = (kind: "image" | "video" | "audio") => {
        const used = kind === "image" ? references.length : kind === "video" ? videoReferences.length : audioReferences.length;
        const cap = kind === "image" ? limits.images : kind === "video" ? limits.videos : limits.audios;
        const typeRoom = cap - used;
        const totalRoom = limits.total ? limits.total - totalReferences : Number.POSITIVE_INFINITY;
        return Math.max(0, Math.min(typeRoom, totalRoom));
    };

    const warnDropped = (accepted: number, total: number) => {
        if (accepted >= total) return;
        message.warning(t("videoWorkbench.referenceLimit"));
    };

    const addReferences = async (files?: FileList | null) => {
        const selectedFiles = Array.from(files || []);
        const unsupported = selectedFiles.filter((file) => !file.type.startsWith("image/"));
        if (unsupported.length) message.warning(t("videoWorkbench.unsupportedFiles"));
        const imageFiles = selectedFiles.filter((file) => file.type.startsWith("image/"));
        const room = referenceRoom("image");
        warnDropped(room, imageFiles.length);
        const oversized = imageFiles.filter((file) => file.size > 20 << 20);
        if (oversized.length) message.warning(t("videoWorkbench.imageTooLarge"));
        const accepted = imageFiles.filter((file) => file.size <= 20 << 20).slice(0, room);
        const nextReferences = await Promise.all(
            accepted.map(async (file) => {
                const image = await uploadImage(file);
                return { id: nanoid(), name: file.name, type: image.mimeType, dataUrl: image.url, storageKey: image.storageKey };
            }),
        );
        setReferences((value) => [...value, ...nextReferences]);
    };

    const addVideoReferences = async (files?: FileList | null) => {
        const selectedFiles = Array.from(files || []);
        const videos = selectedFiles.filter((file) => VIDEO_REFERENCE_TYPES.has(file.type));
        if (videos.length !== selectedFiles.length) message.warning(t("videoWorkbench.unsupportedFiles"));
        const room = referenceRoom("video");
        warnDropped(room, videos.length);
        const oversized = videos.filter((file) => file.size > VIDEO_REFERENCE_MAX_BYTES);
        if (oversized.length) message.warning(t("videoWorkbench.videoTooLarge"));
        const accepted = videos.filter((file) => file.size <= VIDEO_REFERENCE_MAX_BYTES).slice(0, room);
        const nextReferences = await Promise.all(
            accepted.map(async (file) => {
                const stored = await uploadMediaFile(file, "video-ref");
                return { id: nanoid(), name: file.name, type: stored.mimeType, url: stored.url, storageKey: stored.storageKey, bytes: stored.bytes, width: stored.width, height: stored.height, durationMs: stored.durationMs };
            }),
        );
        if (spec && usesSourceVideoDuration(spec) && nextReferences[0]?.durationMs) {
            const sourceSeconds = Math.min(spec.max_seconds, Math.max(Math.max(1, Math.round(spec.min_seconds)), Math.round(nextReferences[0].durationMs / 1000)));
            updateConfig("videoSeconds", String(sourceSeconds));
        }
        setVideoReferences((value) => [...value, ...nextReferences]);
    };

    const addAudioReferences = async (files?: FileList | null) => {
        const selectedFiles = Array.from(files || []);
        const audios = selectedFiles.filter((file) => AUDIO_REFERENCE_TYPES.has(file.type));
        if (audios.length !== selectedFiles.length) message.warning(t("videoWorkbench.unsupportedFiles"));
        const room = referenceRoom("audio");
        warnDropped(room, audios.length);
        const oversized = audios.filter((file) => file.size > AUDIO_REFERENCE_MAX_BYTES);
        if (oversized.length) message.warning(t("videoWorkbench.audioTooLarge"));
        const accepted = audios.filter((file) => file.size <= AUDIO_REFERENCE_MAX_BYTES).slice(0, room);
        const nextReferences = await Promise.all(
            accepted.map(async (file) => {
                const stored = await uploadMediaFile(file, "audio-ref");
                return { id: nanoid(), name: file.name, type: stored.mimeType, url: stored.url, storageKey: stored.storageKey, durationMs: stored.durationMs };
            }),
        );
        setAudioReferences((value) => [...value, ...nextReferences]);
    };

    const dragHandlers = (kind: "image" | "video" | "audio", add: (files?: FileList | null) => Promise<void>) => ({
        onDragEnter: (event: DragEvent<HTMLDivElement>) => {
            event.preventDefault();
            dragDepthRef.current += 1;
            if (event.dataTransfer.types.includes("Files")) setReferenceDragTarget(kind);
        },
        onDragOver: (event: DragEvent<HTMLDivElement>) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
        },
        onDragLeave: (event: DragEvent<HTMLDivElement>) => {
            event.preventDefault();
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (!dragDepthRef.current) setReferenceDragTarget(null);
        },
        onDrop: (event: DragEvent<HTMLDivElement>) => {
            event.preventDefault();
            dragDepthRef.current = 0;
            setReferenceDragTarget(null);
            void add(event.dataTransfer.files);
        },
    });

    const addReferencesFromClipboard = async () => {
        try {
            const items = await navigator.clipboard.read();
            const blobs = await Promise.all(items.flatMap((item) => item.types.filter((type) => type.startsWith("image/")).map((type) => item.getType(type))));
            if (!blobs.length) {
                message.error(t("videoWorkbench.clipboardEmpty"));
                return;
            }
            const room = referenceRoom("image");
            const nextReferences = await Promise.all(
                blobs.slice(0, room).map(async (blob, index) => {
                    const image = await uploadImage(blob);
                    return { id: nanoid(), name: `clipboard-${index + 1}.png`, type: image.mimeType, dataUrl: image.url, storageKey: image.storageKey };
                }),
            );
            setReferences((value) => [...value, ...nextReferences]);
            message.success(t("videoWorkbench.clipboardAdded", { count: nextReferences.length }));
        } catch {
            message.error(t("videoWorkbench.clipboardEmpty"));
        }
    };
    const generate = async () => {
        const { signal } = pageController.current;
        const agentTaskId = agentTaskIdRef.current;
        agentTaskIdRef.current = undefined;
        const snapshot = buildRequestSnapshot();
        if (!snapshot) {
            if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: t("videoWorkbench.invalidParams") });
            return;
        }
        setElapsedMs(0);
        setRunning(true);
        if (agentTaskId) updateAgentTask(agentTaskId, { status: "running", error: undefined });
        setPreviewLog(null);
        setResults([{ id: nanoid(), status: "pending" }]);
        const batchStartedAt = performance.now();
        setStartedAt(batchStartedAt);
        const guard = createVideoSessionGuard(pageController.current.signal);
        try {
            const task = await createVideoGenerationTask(snapshot.config, snapshot.text, snapshot.references, { videos: snapshot.videos, audios: snapshot.audios, signal: guard.signal });
            if (guard.isStale()) return;
            const log = buildLog({ prompt: snapshot.text, model, config: snapshot.config, references: snapshot.references, videoReferences: snapshot.videos, audioReferences: snapshot.audios, durationMs: 0, status: "pending", task });
            await saveLog(log, false, guard.localEpoch).catch(() => message.warning(t("videoWorkbench.logWriteFailed")));
            if (!guard.isStale()) void pollGenerationLog(log, snapshot.config, agentTaskId);
        } catch (error) {
            if (guard.isStale() || error instanceof CiyuanUnauthorizedError || (error instanceof DOMException && error.name === "AbortError")) return;
            const errorMessage = error instanceof Error ? error.message : t("workbench.generationFailed");
            setResults([{ id: nanoid(), status: "failed", error: errorMessage }]);
            if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", successCount: 0, failCount: 1, error: errorMessage });
            await saveLog(buildLog({ prompt: snapshot.text, model, config: snapshot.config, references: snapshot.references, videoReferences: snapshot.videos, audioReferences: snapshot.audios, durationMs: performance.now() - batchStartedAt, status: "failed", error: errorMessage }), true, guard.localEpoch);
            message.error(errorMessage);
            setRunning(false);
        } finally {
            guard.dispose();
        }
    };

    // Handle video-generation commands from the Agent panel by setting the prompt and optionally starting generation.
    useEffect(() => {
        if (!videoCommand || videoCommand.nonce === processedCommandRef.current) return;
        processedCommandRef.current = videoCommand.nonce;
        clearVideoCommand();
        if (typeof videoCommand.prompt === "string") setPrompt(videoCommand.prompt);
        if (videoCommand.run && running) {
            if (videoCommand.taskId) updateAgentTask(videoCommand.taskId, { status: "failed", error: t("videoWorkbench.busy") });
            return;
        }
        if (videoCommand.run) {
            agentTaskIdRef.current = videoCommand.taskId;
            setAutoRunToken((value) => value + 1);
        }
    }, [videoCommand, clearVideoCommand, running, updateAgentTask]);

    useEffect(() => {
        if (!autoRunToken) return;
        void generate();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoRunToken]);

    const buildRequestSnapshot = () => {
        const text = prompt.trim();
        if (!text && !spec?.prompt_optional) {
            message.error(t("videoWorkbench.promptRequired"));
            return null;
        }
        if (spec?.requires_all_refs && omniReferenceMissing) {
            message.error(t("videoWorkbench.omniReferenceRequired"));
            return null;
        }
        if (!model || !spec || spec.spec_required || !isAiConfigReady(effectiveConfig, model)) {
            message.warning(t("workbench.configFirst"));
            openConfigDialog(true);
            return null;
        }
        if (requiredReferencesMissing) {
            message.warning(t("workbench.requiredVideoReferences", { images: spec.min_images ?? 0, videos: spec.min_videos ?? 1 }));
            return null;
        }
        const config = buildVideoConfig(effectiveConfig, model);
        if (usesSourceVideoDuration(spec) && videoReferences[0]?.durationMs) {
            const sourceSeconds = Math.min(spec.max_seconds, Math.max(Math.max(1, Math.round(spec.min_seconds)), Math.round(videoReferences[0].durationMs / 1000)));
            config.videoSeconds = String(sourceSeconds);
        }
        return { text, config, references: [...references], videos: [...videoReferences], audios: [...audioReferences] };
    };

    const downloadVideo = (video: GeneratedVideo) => {
        saveAs(video.url || video.serverUrl || "", "video.mp4");
    };

    const saveResultToAssets = (video: GeneratedVideo) => {
        const serverUrl = video.serverUrl;
        const displayUrl = video.url || serverUrl || "";
        addAsset({
            kind: "video",
            title: t("videoWorkbench.resultTitle"),
            coverUrl: "",
            tags: [],
            source: t("videoWorkbench.source"),
            data: {
                url: displayUrl,
                ...(serverUrl ? { serverUrl } : {}),
                storageKey: video.storageKey,
                width: video.width,
                height: video.height,
                bytes: video.bytes,
                mimeType: video.mimeType,
            },
            metadata: { source: "video-page", prompt, ...(serverUrl ? { serverUrl } : {}) },
        });
        message.success(t("common.addedToAssets"));
    };

    const insertPickedAsset = async (payload: InsertAssetPayload) => {
        if (payload.kind === "text") {
            setPrompt(payload.content);
        } else if (payload.kind === "image") {
            const stored = await uploadImage(payload.dataUrl);
            setReferences((value) => [...value, { id: nanoid(), name: payload.title, type: stored.mimeType, dataUrl: stored.url, storageKey: stored.storageKey }].slice(0, limits.images));
        }
        setAssetPickerOpen(false);
    };

    const createSession = () => {
        setPrompt("");
        setReferences([]);
        setVideoReferences([]);
        setAudioReferences([]);
        setResults([]);
        setElapsedMs(0);
        setStartedAt(0);
        setSelectedLogIds([]);
        setPreviewLog(null);
    };

    const deleteSelectedLogs = () => {
        const mediaKeys = logs
            .filter((log) => selectedLogIds.includes(log.id))
            .map((log) => log.video?.storageKey)
            .filter((key): key is string => Boolean(key));
        void Promise.all([deleteStoredMedia(mediaKeys), ...selectedLogIds.map((id) => logStore.removeItem(id))]).then(() => refreshLogs());
        if (previewLog && selectedLogIds.includes(previewLog.id)) {
            setPreviewLog(null);
            setResults([]);
        }
        setSelectedLogIds([]);
        setDeleteConfirmOpen(false);
    };

    const saveLog = async (log: GenerationLog, resumePending = true, expectedEpoch = getCanvasLocalSessionEpoch()) => {
        if (pageController.current.signal.aborted || expectedEpoch !== getCanvasLocalSessionEpoch()) return;
        await logStore.setItem(log.id, serializeLog(log));
        if (pageController.current.signal.aborted || expectedEpoch !== getCanvasLocalSessionEpoch()) return;
        await refreshLogs(resumePending);
    };

    const refreshLogs = async (resumePending = true) => {
        const { signal } = pageController.current;
        const epoch = getCanvasLocalSessionEpoch();
        const nextLogs = await readStoredLogs();
        if (signal.aborted || epoch !== getCanvasLocalSessionEpoch()) return [];
        setLogs(nextLogs);
        if (resumePending) resumePendingLogs(nextLogs);
        return nextLogs;
    };

    const resumePendingLogs = (items: GenerationLog[]) => {
        for (const log of items) {
            if ((log.status === "pending" || log.status === "interrupted") && log.task) void pollGenerationLog(log);
        }
    };

    const pollGenerationLog = async (log: GenerationLog, configOverride?: AiConfig, agentTaskId?: string) => {
        if (!log.task || activeLogIdsRef.current.has(log.id)) return;
        const guard = createVideoSessionGuard(pageController.current.signal);
        activeLogIdsRef.current.add(log.id);
        setRunning(true);
        setStartedAt((value) => value || performance.now());
        setResults([{ id: log.id, status: "pending" }]);
        const taskConfig = buildVideoConfig({ ...effectiveConfig, ...log.config }, log.task.model || log.model);
        try {
            const result = await waitForVideoGenerationTask(configOverride || taskConfig, log.task, { signal: guard.signal });
            if (guard.isStale()) return;
            const stored = await storeGeneratedVideo(result, guard.signal);
            if (guard.isStale()) return;
            const nextVideo: GeneratedVideo = {
                id: nanoid(),
                url: stored.url || stored.serverUrl || "",
                ...(stored.serverUrl ? { serverUrl: stored.serverUrl } : {}),
                storageKey: stored.storageKey,
                durationMs: Date.now() - log.createdAt,
                width: stored.width || 1280,
                height: stored.height || 720,
                bytes: stored.bytes,
                mimeType: stored.mimeType,
            };
            setResults([{ id: nextVideo.id, status: "success", video: nextVideo }]);
            if (agentTaskId) updateAgentTask(agentTaskId, { status: "succeeded", successCount: 1, failCount: 0, error: undefined });
            await saveLog({ ...log, status: "success", durationMs: nextVideo.durationMs, video: nextVideo, error: undefined }, false, guard.localEpoch).catch(() => message.warning(t("videoWorkbench.logWriteFailed")));
            if (!guard.isStale()) message.success(t("videoWorkbench.generated"));
        } catch (error) {
            if (guard.isStale() || (error instanceof DOMException && error.name === "AbortError")) return;
            if (error instanceof CiyuanUnauthorizedError) {
                void useCiyuanStore.getState().refresh(true);
                return;
            }
            const errorMessage = error instanceof Error ? error.message : t("workbench.generationFailed");
            const terminalFailure = isVideoTaskFailed(error);
            const next: GenerationLog = { ...log, status: terminalFailure ? "failed" : "interrupted", terminalFailure, durationMs: Date.now() - log.createdAt, error: errorMessage };
            setResults([{ id: log.id, status: next.status, error: errorMessage, resumeLog: terminalFailure ? undefined : next }]);
            if (agentTaskId && terminalFailure) updateAgentTask(agentTaskId, { status: "failed", successCount: 0, failCount: 1, error: errorMessage });
            await saveLog(next, false, guard.localEpoch).catch(() => message.warning(t("videoWorkbench.logWriteFailed")));
            if (terminalFailure && !guard.isStale()) message.error(errorMessage);
        } finally {
            guard.dispose();
            activeLogIdsRef.current.delete(log.id);
            if (!activeLogIdsRef.current.size && !pageController.current.signal.aborted) {
                setRunning(false);
                setStartedAt(0);
            }
        }
    };

    const previewGenerationLog = (log: GenerationLog) => {
        setPreviewLog(log);
        setLogsOpen(false);
        setPrompt(log.prompt);
        setReferences(log.references || []);
        setVideoReferences(log.videoReferences || []);
        setAudioReferences(log.audioReferences || []);
        if (log.config.videoModel || log.model) selectModel(log.config.videoModel || log.model);
        if (log.config.size) updateConfig("size", log.config.size);
        if (log.config.vquality) updateConfig("vquality", log.config.vquality);
        if (log.config.videoSeconds) updateConfig("videoSeconds", log.config.videoSeconds);
        if (log.config.videoGenerateAudio) updateConfig("videoGenerateAudio", log.config.videoGenerateAudio);
        if (log.config.videoWatermark) updateConfig("videoWatermark", log.config.videoWatermark);
        if (log.config.videoMode) updateConfig("videoMode", log.config.videoMode);
        setResults([{ id: log.id, status: log.status, video: log.video, error: log.error, resumeLog: log.status === "interrupted" ? log : undefined }]);
    };

    return (
        <div className="flex h-full flex-col overflow-hidden bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100">
            <main className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 lg:grid-cols-[300px_minmax(0,1fr)] lg:overflow-hidden xl:grid-cols-[320px_minmax(0,1fr)]">
                <aside className="thin-scrollbar hidden min-h-0 overflow-y-auto rounded-lg border border-stone-200 bg-card p-4 shadow-sm dark:border-stone-800 lg:block">
                    <LogPanel logs={logs} now={now} selectedLogIds={selectedLogIds} activeLogId={previewLog?.id} onSelectedLogIdsChange={setSelectedLogIds} onCreateSession={createSession} onDeleteSelected={() => setDeleteConfirmOpen(true)} onPreviewLog={previewGenerationLog} />
                </aside>

                <section className="grid gap-3 lg:min-h-0 lg:overflow-hidden xl:grid-cols-[420px_minmax(0,1fr)]">
                    <div className="thin-scrollbar flex flex-col rounded-lg border border-stone-200 bg-card p-4 shadow-sm dark:border-stone-800 lg:min-h-0 lg:overflow-y-auto">
                        <div className="flex items-start justify-between gap-3">
                            <h1 className="text-2xl font-semibold text-stone-950 dark:text-stone-100">{t("videoWorkbench.title")}</h1>
                            {unavailableModel ? <p role="alert">{t("workbench.handoffUnavailable", { model: unavailableModel })}</p> : null}
                            <div className="flex shrink-0 gap-2 lg:hidden">
                                <Button icon={<History className="size-4" />} onClick={() => setLogsOpen(true)}>
                                    {t("workbench.logs")}
                                </Button>
                                <Button icon={<SlidersHorizontal className="size-4" />} onClick={() => setSettingsOpen(true)}>
                                    {t("workbench.settings")}
                                </Button>
                            </div>
                        </div>

                        <div className="mt-6 space-y-5">
                            <label className="block min-w-0">
                                <span className="mb-1.5 block text-sm font-semibold sm:mb-2 sm:text-base">{t("workbench.model")}</span>
                                <ModelPicker config={effectiveConfig} value={model} onChange={selectModel} capability="video" fullWidth onMissingConfig={() => openConfigDialog(false)} pricingContext={videoPricingContext} />
                            </label>

                            {spec?.prompt_optional ? null : (
                                <div>
                                    <div className="mb-2 flex items-center justify-between gap-3">
                                        <div className="flex min-w-0 items-center gap-2">
                                            <span className="text-base font-semibold">{t("workbench.prompt")}</span>
                                            <Button size="small" icon={<Sparkles className="size-3.5" />} onClick={() => setPromptOptimizerOpen(true)}>
                                                {t("promptOptimizer.open")}
                                            </Button>
                                        </div>
                                        <div className="flex gap-2">
                                            <Button size="small" icon={<FolderPlus className="size-3.5" />} onClick={() => setAssetPickerOpen(true)}>
                                                {t("workbench.viewAssets")}
                                            </Button>
                                        </div>
                                    </div>
                                    <Input.TextArea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={6} placeholder={t("videoWorkbench.promptPlaceholder")} />
                                </div>
                            )}

                            {limits.images > 0 ? (
                                <div className="min-w-0">
                                    <div className="mb-2 flex items-center justify-between gap-3">
                                        <span className="text-base font-semibold">{t("videoWorkbench.references")} <span className="ml-1 text-xs font-normal text-stone-500">{references.length}/{limits.images}</span></span>
                                        <div className="flex gap-2">
                                            <Button size="small" icon={<ClipboardPaste className="size-3.5" />} onClick={() => void addReferencesFromClipboard()}>
                                                {t("workbench.clipboard")}
                                            </Button>
                                            <Button size="small" icon={<Upload className="size-3.5" />} onClick={() => fileInputRef.current?.click()}>
                                                {t("workbench.upload")}
                                            </Button>
                                        </div>
                                    </div>
                                    <div
                                        className={`hover-scrollbar hover-scrollbar-hint flex min-h-24 w-full min-w-0 max-w-full gap-2 overflow-x-scroll overflow-y-hidden rounded-lg border border-dashed p-2 pb-3 overscroll-x-contain transition-colors ${referenceDragTarget === "image" ? "border-stone-900 bg-stone-100/80 dark:border-stone-100 dark:bg-stone-900/80" : "border-stone-300 dark:border-stone-700"}`}
                                        {...dragHandlers("image", addReferences)}
                                    >
                                        {references.map((item, index) => (
                                            <div key={item.id} className="group relative size-20 shrink-0 overflow-hidden rounded-md border border-stone-200 dark:border-stone-800">
                                                <img src={previewUrlFor(item.storageKey) || item.dataUrl} alt={item.name} className="size-full object-cover" />
                                                <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">{index + 1}</span>
                                                <ReferenceOrderButtons index={index} total={references.length} onMove={(offset) => setReferences((value) => moveListItem(value, index, offset))} />
                                                <button type="button" className="absolute right-1 top-1 hidden size-6 items-center justify-center rounded bg-black/60 text-white group-hover:flex" onClick={() => setReferences((value) => value.filter((ref) => ref.id !== item.id))} aria-label={t("videoWorkbench.removeImage")}>
                                                    <Trash2 className="size-3.5" />
                                                </button>
                                            </div>
                                        ))}
                                        {!references.length ? <div className="flex min-w-full items-center justify-center text-sm text-stone-500">{referenceDragTarget === "image" ? t("videoWorkbench.dropReferences") : t("videoWorkbench.noImages", { count: limits.images })}</div> : null}
                                    </div>
                                </div>
                            ) : null}

                            {limits.videos > 0 ? (
                                <div className="min-w-0">
                                    <div className="mb-2 flex items-center justify-between gap-3">
                                        <span className="text-base font-semibold">{t("videoWorkbench.videoReferences")} <span className="ml-1 text-xs font-normal text-stone-500">{videoReferences.length}/{limits.videos}</span></span>
                                        <Button size="small" icon={<Upload className="size-3.5" />} onClick={() => videoInputRef.current?.click()}>
                                            {t("workbench.upload")}
                                        </Button>
                                    </div>
                                    <div
                                        className={`hover-scrollbar hover-scrollbar-hint flex min-h-24 w-full min-w-0 max-w-full gap-2 overflow-x-scroll overflow-y-hidden rounded-lg border border-dashed p-2 pb-3 overscroll-x-contain transition-colors ${referenceDragTarget === "video" ? "border-stone-900 bg-stone-100/80 dark:border-stone-100 dark:bg-stone-900/80" : "border-stone-300 dark:border-stone-700"}`}
                                        {...dragHandlers("video", addVideoReferences)}
                                    >
                                        {videoReferences.map((item, index) => (
                                            <div key={item.id} className="group relative h-20 w-32 shrink-0 overflow-hidden rounded-md border border-stone-200 bg-black dark:border-stone-800">
                                                <video src={item.url} className="size-full object-cover" muted playsInline preload="metadata" />
                                                <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">{index + 1}</span>
                                                {item.durationMs ? <span className="absolute bottom-1 right-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">{formatDuration(item.durationMs)}</span> : null}
                                                <button type="button" className="absolute right-1 top-1 hidden size-6 items-center justify-center rounded bg-black/60 text-white group-hover:flex" onClick={() => setVideoReferences((value) => value.filter((ref) => ref.id !== item.id))} aria-label={t("videoWorkbench.removeVideo")}>
                                                    <Trash2 className="size-3.5" />
                                                </button>
                                            </div>
                                        ))}
                                        {!videoReferences.length ? <div className="flex min-w-full items-center justify-center text-sm text-stone-500">{referenceDragTarget === "video" ? t("videoWorkbench.dropReferences") : t("videoWorkbench.noVideos", { count: limits.videos })}</div> : null}
                                    </div>
                                </div>
                            ) : null}

                            {limits.audios > 0 ? (
                                <div className="min-w-0">
                                    <div className="mb-2 flex items-center justify-between gap-3">
                                        <span className="text-base font-semibold">{t("videoWorkbench.audioReferences")} <span className="ml-1 text-xs font-normal text-stone-500">{audioReferences.length}/{limits.audios}</span></span>
                                        <Button size="small" icon={<Upload className="size-3.5" />} onClick={() => audioInputRef.current?.click()}>
                                            {t("workbench.upload")}
                                        </Button>
                                    </div>
                                    <div
                                        className={`hover-scrollbar hover-scrollbar-hint flex min-h-24 w-full min-w-0 max-w-full gap-2 overflow-x-scroll overflow-y-hidden rounded-lg border border-dashed p-2 pb-3 overscroll-x-contain transition-colors ${referenceDragTarget === "audio" ? "border-stone-900 bg-stone-100/80 dark:border-stone-100 dark:bg-stone-900/80" : "border-stone-300 dark:border-stone-700"}`}
                                        {...dragHandlers("audio", addAudioReferences)}
                                    >
                                        {audioReferences.map((item) => (
                                            <div key={item.id} className="group relative flex h-20 w-44 shrink-0 flex-col justify-between rounded-md border border-stone-200 bg-stone-50 p-2 dark:border-stone-800 dark:bg-stone-900">
                                                <div className="flex min-w-0 items-center gap-1.5 text-xs">
                                                    <Music className="size-3.5 shrink-0 text-stone-500" />
                                                    <span className="truncate">{item.name}</span>
                                                </div>
                                                <span className="text-[10px] text-stone-500">{item.durationMs ? formatDuration(item.durationMs) : t("videoWorkbench.audioReferences")}</span>
                                                <button type="button" className="absolute right-1 top-1 hidden size-6 items-center justify-center rounded bg-black/60 text-white group-hover:flex" onClick={() => setAudioReferences((value) => value.filter((ref) => ref.id !== item.id))} aria-label={t("videoWorkbench.removeAudio")}>
                                                    <Trash2 className="size-3.5" />
                                                </button>
                                            </div>
                                        ))}
                                        {!audioReferences.length ? <div className="flex min-w-full items-center justify-center text-sm text-stone-500">{referenceDragTarget === "audio" ? t("videoWorkbench.dropReferences") : t("videoWorkbench.noAudio", { count: limits.audios })}</div> : null}
                                    </div>
                                </div>
                            ) : null}

                            {limits.total ? <div className="text-xs text-stone-500">{t("videoWorkbench.totalReferences", { count: totalReferences, limit: limits.total })}</div> : null}
                            {spec?.requires_all_refs ? <div className="text-xs text-stone-500">{t("videoWorkbench.omniReferenceHint")}</div> : null}
                            {spec?.min_images && requiredReferencesMissing ? <p className="text-sm text-muted-foreground">{t("workbench.requiredVideoReferences", { images: spec.min_images, videos: spec.min_videos ?? 0 })}</p> : null}

                            <VideoSettingsPanel config={effectiveConfig} model={model} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="space-y-4" />
                        </div>

                        <div className="mt-auto pt-6">
                            {activeModelPrice ? (
                                <div
                                    className={`mb-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg border px-3 py-2 text-xs ${
                                        activeModelPrice.videoInputSurcharge
                                            ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                            : "border-border bg-muted/40 text-muted-foreground"
                                    }`}
                                >
                                    <span className="font-medium tabular-nums">
                                        {activeModelPrice.totalPrice !== undefined
                                            ? t("workbench.priceEstimated", { total: formatRmb(activeModelPrice.totalPrice) })
                                            : t("workbench.priceUnitOnly", { unit: formatModelUnitPrice(activeModelPrice, priceUnitLabels) })}
                                    </span>
                                    <span className="tabular-nums opacity-90">
                                        {activeModelPrice.unit === "second"
                                            ? billedSeconds
                                                ? activeModelPrice.hasBaseFee || (activeModelPrice.totalPrice !== undefined && Math.abs(activeModelPrice.unitPrice * billedSeconds - activeModelPrice.totalPrice) > 1e-4)
                                                    ? t("workbench.priceWithBaseFee", { seconds: billedSeconds })
                                                    : t("workbench.priceBreakdownSeconds", { unit: formatModelUnitPrice(activeModelPrice, priceUnitLabels), seconds: billedSeconds })
                                                : t("workbench.priceBySourceDuration")
                                            : activeModelPrice.resolution
                                              ? `${activeModelPrice.resolution} · ${t("workbench.priceByClip")}`
                                              : t("workbench.priceByClip")}
                                        {activeModelPrice.videoInputSurcharge
                                            ? ` · ${t("workbench.priceRefVideoSurcharge", { multiplier: formatMultiplier(activeModelPrice.videoInputMultiplier) })}`
                                            : ""}
                                    </span>
                                </div>
                            ) : null}
                            <Button type="primary" size="large" block icon={<Sparkles className="size-4" />} loading={running} disabled={!canGenerate || running} onClick={() => void generate()}>
                                {t("workbench.generate")}
                            </Button>
                        </div>
                    </div>

                    <div className="thin-scrollbar rounded-lg border border-stone-200 bg-card p-4 shadow-sm dark:border-stone-800 lg:min-h-0 lg:overflow-y-auto lg:p-5">
                        <div className="mb-4 flex items-center justify-between gap-3">
                            <h2 className="text-xl font-semibold">{t("workbench.results")}</h2>
                        </div>
                        {results.length ? (
                            <div className="grid gap-4">
                                {results.map((result) => {
                                    if (result.status === "success" && result.video) return <ResultVideoCard key={result.id} video={result.video} onDownload={downloadVideo} onSaveAsset={saveResultToAssets} />;
                                    if (result.status === "pending") return <PendingVideoCard key={result.id} elapsedMs={elapsedMs} />;
                                    const resumable = result.resumeLog;
                                    return <FailedVideoCard key={result.id} error={result.error || t("workbench.generationFailed")} interrupted={Boolean(resumable)} onRetry={() => resumable ? void pollGenerationLog(resumable) : void generate()} />;
                                })}
                            </div>
                        ) : (
                            <div className="flex min-h-[320px] flex-col items-center justify-center rounded-lg border border-dashed border-stone-300 text-center dark:border-stone-700 lg:min-h-[560px]">
                                <VideoIcon className="mb-4 size-11 text-stone-400" />
                                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("videoWorkbench.empty")} />
                            </div>
                        )}
                    </div>
                </section>
            </main>
            <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                    void addReferences(event.target.files);
                    event.target.value = "";
                }}
            />
            <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                multiple
                className="hidden"
                onChange={(event) => {
                    void addVideoReferences(event.target.files);
                    event.target.value = "";
                }}
            />
            <input
                ref={audioInputRef}
                type="file"
                accept="audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/ogg"
                multiple
                className="hidden"
                onChange={(event) => {
                    void addAudioReferences(event.target.files);
                    event.target.value = "";
                }}
            />
            <Drawer title={t("workbench.logs")} placement="bottom" size="large" open={logsOpen} onClose={() => setLogsOpen(false)}>
                <LogPanel logs={logs} now={now} selectedLogIds={selectedLogIds} activeLogId={previewLog?.id} onSelectedLogIdsChange={setSelectedLogIds} onCreateSession={createSession} onDeleteSelected={() => setDeleteConfirmOpen(true)} onPreviewLog={previewGenerationLog} />
            </Drawer>
            <Drawer title={t("workbench.settings")} placement="bottom" height="82vh" open={settingsOpen} onClose={() => setSettingsOpen(false)}>
                <div className="grid grid-cols-2 gap-3 pb-4">
                    <GenerationSettings config={effectiveConfig} model={model} onModelChange={selectModel} updateConfig={updateConfig} openConfigDialog={openConfigDialog} pricingContext={videoPricingContext} />
                </div>
            </Drawer>
            <AssetPickerModal open={assetPickerOpen} defaultTab="my-assets" onInsert={(payload) => void insertPickedAsset(payload)} onClose={() => setAssetPickerOpen(false)} />
            <PromptOptimizerDialog open={promptOptimizerOpen} kind="video" initialPrompt={prompt} onClose={() => setPromptOptimizerOpen(false)} onApply={setPrompt} />
            <Modal title={t("workbench.deleteLogs")} open={deleteConfirmOpen} onCancel={() => setDeleteConfirmOpen(false)} onOk={deleteSelectedLogs} okText={t("common.delete")} okButtonProps={{ danger: true }} cancelText={t("common.cancel")}>
                {t("workbench.deleteLogsConfirm", { count: selectedLogIds.length })}
            </Modal>
        </div>
    );
}

function GenerationSettings({ config, model, onModelChange, updateConfig, openConfigDialog, pricingContext }: { config: AiConfig; model: string; onModelChange: (value: string) => void; updateConfig: UpdateAiConfig; openConfigDialog: (shouldPromptContinue?: boolean) => void; pricingContext: ModelPickerPricingContext }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { t } = useTranslation();

    return (
        <>
            <label className="col-span-2 block min-w-0">
                <span className="mb-1.5 block text-sm font-semibold sm:mb-2 sm:text-base">{t("workbench.model")}</span>
                <ModelPicker config={config} value={model} onChange={onModelChange} capability="video" fullWidth onMissingConfig={() => openConfigDialog(false)} pricingContext={pricingContext} />
            </label>
            <div className="col-span-2">
                <VideoSettingsPanel config={config} model={model} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="space-y-4" />
            </div>
        </>
    );
}

function ResultVideoCard({ video, onDownload, onSaveAsset }: { video: GeneratedVideo; onDownload: (video: GeneratedVideo) => void; onSaveAsset: (video: GeneratedVideo) => void }) {
    const { t } = useTranslation();
    return (
        <div className="overflow-hidden rounded-lg border border-stone-200 bg-background dark:border-stone-800">
            <video src={video.url} controls className="aspect-video w-full bg-black object-contain" />
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-stone-200 px-3 py-2.5 dark:border-stone-800">
                <div className="flex min-w-0 flex-wrap gap-x-2 gap-y-1 text-xs text-stone-500 dark:text-stone-400">
                    <span>
                        {video.width}x{video.height}
                    </span>
                    <span>{formatBytes(video.bytes)}</span>
                    <span>{formatDuration(video.durationMs)}</span>
                </div>
                <div className="flex shrink-0 gap-1">
                    <Button size="small" icon={<FolderPlus className="size-3.5" />} onClick={() => onSaveAsset(video)}>
                        {t("common.addToAssets")}
                    </Button>
                    <Button size="small" icon={<Download className="size-3.5" />} onClick={() => onDownload(video)}>
                        {t("common.download")}
                    </Button>
                </div>
            </div>
        </div>
    );
}

function PendingVideoCard({ elapsedMs }: { elapsedMs: number }) {
    const { t } = useTranslation();
    return (
        <div className="relative aspect-video overflow-hidden rounded-lg border border-dashed border-stone-300 bg-stone-50 dark:border-stone-700 dark:bg-stone-900">
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-stone-500 dark:text-stone-400">
                <LoaderCircle className="size-6 animate-spin" />
                <span>{t("workbench.generating")}</span>
                <span className="text-xs text-stone-400 dark:text-stone-500">{t("workbench.generatingElapsed", { time: formatDuration(elapsedMs) })}</span>
            </div>
        </div>
    );
}

function FailedVideoCard({ error, interrupted, onRetry }: { error: string; interrupted: boolean; onRetry: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="overflow-hidden rounded-lg border border-red-200 bg-red-50 dark:border-red-950 dark:bg-red-950/20">
            <div className="flex aspect-video flex-col items-center justify-center gap-3 p-5 text-center">
                <div className="text-sm font-medium text-red-600 dark:text-red-300">{t(interrupted ? "videoWorkbench.interrupted" : "workbench.failed")}</div>
                <Typography.Paragraph ellipsis={{ rows: 4 }} className="!mb-0 !text-xs !text-red-500 dark:!text-red-300">
                    {error}
                </Typography.Paragraph>
            </div>
            <div className="flex justify-end border-t border-red-200 p-3 dark:border-red-950">
                <Button size="small" danger onClick={onRetry}>
                    {t(interrupted ? "videoWorkbench.resumeTask" : "videoWorkbench.generateAgain")}
                </Button>
            </div>
        </div>
    );
}

function LogPanel({
    logs,
    now,
    selectedLogIds,
    activeLogId,
    onSelectedLogIdsChange,
    onCreateSession,
    onDeleteSelected,
    onPreviewLog,
}: {
    logs: GenerationLog[];
    now: number;
    selectedLogIds: string[];
    activeLogId?: string;
    onSelectedLogIdsChange: (ids: string[]) => void;
    onCreateSession: () => void;
    onDeleteSelected: () => void;
    onPreviewLog: (log: GenerationLog) => void;
}) {
    const { t } = useTranslation();
    const allSelected = Boolean(logs.length) && selectedLogIds.length === logs.length;
    const toggleAll = () => onSelectedLogIdsChange(allSelected ? [] : logs.map((log) => log.id));

    return (
        <>
            <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold">{t("workbench.logs")}</h2>
                <Tag className="m-0">{logs.length}</Tag>
            </div>
            <div className="mb-4 flex flex-wrap gap-2">
                <Button size="small" icon={<Plus className="size-3.5" />} onClick={onCreateSession}>
                    {t("workbench.new")}
                </Button>
                <Button size="small" icon={<CheckSquare className="size-3.5" />} disabled={!logs.length} onClick={toggleAll}>
                    {allSelected ? t("common.cancel") : t("workbench.selectAll")}
                </Button>
                <Button size="small" danger icon={<Trash2 className="size-3.5" />} disabled={!selectedLogIds.length} onClick={onDeleteSelected}>
                    {t("common.delete")}
                </Button>
            </div>
            <div className="space-y-3">
                {logs.map((log) => (
                    <LogCard key={log.id} log={log} now={now} selected={selectedLogIds.includes(log.id)} active={activeLogId === log.id} onSelectedChange={(checked) => onSelectedLogIdsChange(checked ? [...selectedLogIds, log.id] : selectedLogIds.filter((id) => id !== log.id))} onClick={() => onPreviewLog(log)} />
                ))}
                {!logs.length ? <div className="flex min-h-48 items-center justify-center rounded-lg border border-dashed border-stone-300 text-center text-sm text-stone-500 dark:border-stone-700">{t("workbench.noLogs")}</div> : null}
            </div>
        </>
    );
}

function LogCard({ log, now, selected, active, onSelectedChange, onClick }: { log: GenerationLog; now: number; selected: boolean; active: boolean; onSelectedChange: (checked: boolean) => void; onClick: () => void }) {
    const { t } = useTranslation();
    return (
        <button type="button" className={`block w-full rounded-lg border p-2 text-left transition ${active ? "border-stone-900 bg-blue-50 dark:border-stone-100 dark:bg-blue-950/20" : "border-stone-200 bg-background hover:bg-stone-50 dark:border-stone-800 dark:hover:bg-stone-900"}`} onClick={onClick}>
            <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2">
                <Checkbox className="mt-0.5" checked={selected} onClick={(event) => event.stopPropagation()} onChange={(event) => onSelectedChange(event.target.checked)} />
                <div className="min-w-0">
                    <div className="truncate text-sm font-semibold leading-5">{log.title}</div>
                    <div className="mt-2 flex flex-wrap gap-1">
                        {log.size && <Tag className="m-0 flex h-6 items-center rounded-md px-1.5 text-xs leading-none">{log.size}</Tag>}
                        {log.resolution && <Tag className="m-0 flex h-6 items-center rounded-md px-1.5 text-xs leading-none">{videoResolutionLabel(log.resolution)}</Tag>}
                        {log.seconds && <Tag className="m-0 flex h-6 items-center rounded-md px-1.5 text-xs leading-none">{log.seconds}s</Tag>}
                    </div>
                </div>
                <div className="grid justify-items-end gap-2">
                    <Tag className="m-0 flex h-6 items-center rounded-md px-1.5 text-xs leading-none" color={log.status === "success" ? "blue" : log.status === "pending" ? "processing" : "red"}>
                        {log.status === "interrupted" ? t("videoWorkbench.interrupted") : t(`workbench.${log.status === "success" ? "success" : log.status === "pending" ? "generating" : "failed"}`)}
                    </Tag>
                    <Tag className="m-0 flex h-6 items-center rounded-md px-1.5 text-xs leading-none" color="green">
                        {formatDuration(log.status === "pending" ? Math.max(0, now - log.createdAt) : log.durationMs)}
                    </Tag>
                    <Tag className="m-0 flex h-6 items-center rounded-md px-1.5 text-xs leading-none">{log.time}</Tag>
                </div>
            </div>
        </button>
    );
}

async function readStoredLogs() {
    if (typeof window === "undefined") return [];
    try {
        const logs: GenerationLog[] = [];
        await logStore.iterate<GenerationLog, void>((value) => {
            logs.push(value);
        });
        return (await Promise.all(logs.map(normalizeLog))).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } catch {
        return [];
    }
}

async function normalizeLog(log: Partial<GenerationLog>): Promise<GenerationLog> {
    const video = log.video
        ? {
              ...log.video,
              ...(log.video.serverUrl ? { serverUrl: log.video.serverUrl } : {}),
              url: await resolveMediaUrl(log.video.storageKey, log.video.serverUrl || log.video.url || ""),
          }
        : log.video;
    const references = await Promise.all(
        (log.references || []).map(async (item) => {
            void ensureImagePreview(item.storageKey);
            return { ...item, dataUrl: await resolveImageUrl(item.storageKey, item.dataUrl) };
        }),
    );
    const videoReferences = await Promise.all(
        (log.videoReferences || []).map(async (item) => ({ ...item, url: await resolveMediaUrl(item.storageKey, item.url) })),
    );
    const audioReferences = await Promise.all(
        (log.audioReferences || []).map(async (item) => ({ ...item, url: await resolveMediaUrl(item.storageKey, item.url) })),
    );
    const config = normalizeLogConfig(log);
    return {
        id: log.id || nanoid(),
        createdAt: log.createdAt || Date.now(),
        title: log.title || log.model || i18n.t("workbench.untitled"),
        prompt: log.prompt || "",
        time: log.time || new Date().toLocaleString(i18n.resolvedLanguage, { hour12: false }),
        model: log.model || config.videoModel || "",
        config,
        references,
        videoReferences,
        audioReferences,
        durationMs: log.durationMs || 0,
        size: log.size || config.size || "",
        resolution: normalizeResolution(log.resolution || config.vquality || ""),
        seconds: log.seconds || config.videoSeconds || "",
        status: log.status === "failed" && log.task && !log.terminalFailure ? "interrupted" : log.status || "success",
        terminalFailure: log.terminalFailure,
        task: log.task,
        video,
        error: log.error,
    };
}

function serializeLog(log: GenerationLog): GenerationLog {
    return {
        ...log,
        references: log.references.map((item) => ({ ...item, dataUrl: item.storageKey ? "" : item.dataUrl })),
        videoReferences: (log.videoReferences || []).map((item) => ({ ...item, url: item.storageKey ? "" : item.url })),
        audioReferences: (log.audioReferences || []).map((item) => ({ ...item, url: item.storageKey ? "" : item.url })),
        video: log.video
            ? {
                  ...log.video,
                  url: log.video.storageKey ? "" : log.video.url,
                  ...(log.video.serverUrl ? { serverUrl: log.video.serverUrl } : {}),
              }
            : log.video,
    };
}

function moveListItem<T>(items: T[], index: number, offset: number) {
    const targetIndex = index + offset;
    if (targetIndex < 0 || targetIndex >= items.length) return items;
    const next = [...items];
    [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
    return next;
}

function ReferenceOrderButtons({ index, total, onMove }: { index: number; total: number; onMove: (offset: number) => void }) {
    if (total <= 1) return null;
    return (
        <div className="absolute inset-x-1 bottom-1 flex justify-between">
            <Button size="small" className="!h-6 !w-6 !min-w-6 !rounded-full !bg-white/85 !p-0 !shadow-sm" icon={<ArrowLeft className="size-3" />} disabled={index <= 0} onClick={() => onMove(-1)} />
            <Button size="small" className="!h-6 !w-6 !min-w-6 !rounded-full !bg-white/85 !p-0 !shadow-sm" icon={<ArrowRight className="size-3" />} disabled={index >= total - 1} onClick={() => onMove(1)} />
        </div>
    );
}

function normalizeLogConfig(log: Partial<GenerationLog>): GenerationLogConfig {
    return {
        model: log.config?.model || log.model || "",
        videoModel: log.config?.videoModel || log.model || "",
        size: log.config?.size || log.size || "",
        vquality: normalizeResolution(log.config?.vquality || log.resolution || ""),
        videoSeconds: log.config?.videoSeconds || log.seconds || "",
        videoGenerateAudio: log.config?.videoGenerateAudio || "true",
        videoWatermark: log.config?.videoWatermark || "false",
        videoMode: log.config?.videoMode === "reference" ? "reference" : "frames",
    };
}

function buildLog({ prompt, model, config, references, videoReferences, audioReferences, durationMs, status, task, video, error }: { prompt: string; model: string; config: AiConfig; references: ReferenceImage[]; videoReferences?: ReferenceVideo[]; audioReferences?: ReferenceAudio[]; durationMs: number; status: GenerationLog["status"]; task?: VideoGenerationTask; video?: GeneratedVideo; error?: string }): GenerationLog {
    const logConfig = {
        model: config.model,
        videoModel: config.videoModel,
        size: config.size,
        vquality: normalizeResolution(config.vquality),
        videoSeconds: config.videoSeconds,
        videoGenerateAudio: config.videoGenerateAudio,
        videoWatermark: config.videoWatermark,
        videoMode: config.videoMode === "reference" ? "reference" : "frames",
    };
    return {
        id: nanoid(),
        createdAt: Date.now(),
        title: prompt.slice(0, 12) || i18n.t("workbench.untitled"),
        prompt,
        time: new Date().toLocaleString(i18n.resolvedLanguage, { hour12: false }),
        model,
        config: logConfig,
        references,
        videoReferences: videoReferences || [],
        audioReferences: audioReferences || [],
        durationMs,
        size: logConfig.size,
        resolution: logConfig.vquality,
        seconds: logConfig.videoSeconds,
        status,
        task,
        video,
        error,
    };
}

function buildVideoConfig(config: AiConfig, model: string): AiConfig {
    const modelName = modelOptionName(model);
    const spec = getCiyuanModel(modelName)?.video;
    const videoMode = spec && !spec.frames ? "reference" : config.videoMode === "reference" ? "reference" : "frames";
    const rawResolution = normalizeResolution(config.vquality);
    const resolvedQuality =
        spec && !spec.resolutions?.length
            ? ""
            : spec?.resolutions?.length && !spec.resolutions.some((value) => value.replace(/p$/i, "").toLowerCase() === rawResolution.toLowerCase())
              ? normalizeResolution(spec.default_resolution)
              : rawResolution;
    return {
        ...config,
        model,
        videoModel: model,
        size: spec?.prompt_only || (spec && !spec.aspect_ratios?.length) ? "" : normalizeVideoSize(config.size),
        videoSeconds: spec?.prompt_only ? "" : normalizeVideoSeconds(config.videoSeconds, spec, modelName, videoMode),
        vquality: resolvedQuality,
        videoGenerateAudio: String(boolConfig(config.videoGenerateAudio, true)),
        videoWatermark: String(boolConfig(config.videoWatermark, false)),
        videoMode,
    };
}

function normalizeVideoSeconds(value: string, spec?: CiyuanVideoSpec, modelName?: string, videoMode?: string) {
    if (String(value).trim() === "-1" && !spec) return "-1";
    const isOminiFrames = Boolean(modelName && /^omini-/i.test(modelName) && spec?.frames && videoMode !== "reference");
    const maxSeconds = isOminiFrames && spec ? Math.min(10, spec.max_seconds) : spec?.max_seconds;
    return clampVideoSeconds(value, spec?.min_seconds, maxSeconds);
}

function normalizeVideoSize(value: string) {
    return normalizeVideoSizeValue(value);
}

function normalizeResolution(value: string) {
    return value ? normalizeVideoResolutionValue(value) : "";
}
