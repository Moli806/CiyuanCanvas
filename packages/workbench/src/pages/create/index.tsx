import { History, Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { saveAs } from "file-saver";
import mime from "mime";
import { toast } from "sonner";
import { useLocation, useSearchParams } from "react-router-dom";

import type { CanvasAssetInput } from "@infinite-canvas/plugin-sdk";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import type { StoredOutputAudio, StoredOutputImage, StoredOutputVideo } from "@infinite-canvas/shared/sync-records";
import { CiyuanCreateShortcuts } from "@workbench/ciyuan/create-shortcuts";
import { getCiyuanModel, usesSourceVideoDuration } from "@workbench/ciyuan/catalog";
import { resumeImageAttempts } from "@workbench/ciyuan/image-attempts";
import { CiyuanPromptOptimizerDialog } from "@workbench/ciyuan/prompt-optimizer-dialog";
import { isSameOriginUrl } from "@workbench/ciyuan/session";
import { extractShowcasePrompt, type CiyuanShowcaseItem } from "@workbench/ciyuan/showcase";
import { CiyuanShowcaseFeed } from "@workbench/ciyuan/showcase-feed";
import { useWorkbenchModel } from "@workbench/ciyuan/use-workbench-model";
import { matchWorkbenchModelOption } from "@workbench/ciyuan/workbench-handoff";
import { GenerationWorkspaceSheet } from "@workbench/components/generation-history";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ImagePreviewGroup } from "@workbench/components/ui/image-preview-group";
import { PromptSelectDialog } from "@workbench/components/prompts/prompt-select-dialog";
import { AssetPickerModal } from "@workbench/components/canvas/asset-picker-modal";
import { useGroupedImagePreview } from "@workbench/hooks/use-grouped-image-preview";
import { useReferenceImages } from "@workbench/hooks/use-reference-images";
import { useReferencePaste } from "@workbench/hooks/use-reference-paste";
import { isRuntimeOptionKey, type RuntimeOptions } from "./create-runtime-config";
import { GenerationRecordDeletion, readGenerationRecords } from "@workbench/services/generation-records";
import { storage } from "@workbench/services/storage/runtime";
import { readImageBlob } from "@workbench/services/image-storage";
import { mediaBlobMetadata, readMediaBlob, uploadMediaFile } from "@workbench/services/file-storage";
import { saveGeneratedAsset } from "@workbench/stores/use-asset-store";
import { findGroupModel, modelOptionName, selectableModelsByCapability, useConfigStore, useEffectiveConfig, type AiConfig } from "@workbench/stores/use-config-store";
import { nanoid } from "nanoid";
import { takeCreateDraft } from "@workbench/services/create/draft";
import type { ReferenceImage } from "@workbench/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@workbench/types/media";
import { greeting } from "@workbench/lib/greeting";
import { createSessionId, createSessions, mergeSessions, sessionIdOf, sessionLogs, type AudioLog, type CreateKind, type CreateLog, type CreateMode, type ImageLog, type VideoLog } from "@workbench/services/create/logs";
import { agentSession, type CreateAgentItem } from "@workbench/services/create/agent-logs";
import { useCreateGeneration } from "./use-create-generation";
import { useCreateAgent } from "./use-create-agent";
import { CreateAgentConversation } from "./components/create-agent-conversation";
import { CreateComposer, getVideoReferenceLimits } from "./components/create-composer";
import { CreateEntry, type CreateEntryActions } from "./components/create-entry";
import { CreateHistory } from "./components/create-history";

const PRESET_PROMPTS = [
    "画一张赛博朋克城市夜景海报，霓虹灯与雨后街道",
    "设计一张极简风格的音乐节海报，大面积留白",
    "生成一个 10 秒的产品展示短片，镜头缓慢推进",
    "写一段温暖自然的中文旁白，介绍一杯手冲咖啡",
    "为我的咖啡品牌设计一套视觉方案，先出 4 张方向图",
    "规划一个三幕短片的故事大纲和分镜清单",
];

const VIDEO_REFERENCE_MAX_BYTES = 50 << 20;
const AUDIO_REFERENCE_MAX_BYTES = 20 << 20;
const VIDEO_REFERENCE_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);
const AUDIO_REFERENCE_TYPES = new Set(["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/wave", "audio/mp4", "audio/x-m4a", "audio/m4a", "audio/ogg", "application/ogg"]);

function parseCreateMode(raw: string | null, hasAudio: boolean): CreateMode | null {
    if (raw === "image" || raw === "video" || raw === "agent") return raw;
    if (raw === "audio") return hasAudio ? "audio" : "image";
    return null;
}

export default function CreatePage() {
    const effectiveConfig = useEffectiveConfig();
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const location = useLocation();
    const [searchParams, setSearchParams] = useSearchParams();
    const hasAudioModels = selectableModelsByCapability(effectiveConfig, "audio").length > 0;
    const modeParam = searchParams.get("mode") ?? searchParams.get("type");
    const sessionParam = searchParams.get("session");
    const promptParam = searchParams.get("prompt");
    const runParam = searchParams.get("run");

    const [logs, setLogs] = useState<CreateLog[]>([]);
    const [activeSessionId, setActiveSessionId] = useState<string>(() => sessionParam || createSessionId());
    const [type, setType] = useState<CreateMode>(() => parseCreateMode(modeParam, hasAudioModels) ?? "image");
    const [prompt, setPrompt] = useState("");
    const [videoReferences, setVideoReferences] = useState<ReferenceVideo[]>([]);
    const [audioReferences, setAudioReferences] = useState<ReferenceAudio[]>([]);
    const [loaded, setLoaded] = useState(false);
    const appliedPrompt = useRef<string | null>(null);
    const appliedModeParam = useRef<string | null>(null);
    const [referenceFilesReady, setReferenceFilesReady] = useState(true);
    const [promptDialogOpen, setPromptDialogOpen] = useState(false);
    const [promptOptimizerOpen, setPromptOptimizerOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(false);
    const feed = useRef<HTMLDivElement>(null);
    const blankScrollRef = useRef<HTMLDivElement>(null);
    const touched = useRef(false);
    const pageSignal = useRef(new AbortController());
    const pageAbort = () => pageSignal.current.signal;
    const { references, setReferences, acceptReferences, addReferenceFiles, pasteReferenceImages, readReference } = useReferenceImages(undefined, { registerAssets: true });
    const { preview, open: openPreview } = useGroupedImagePreview();
    const addVideoReferenceFiles = (files: File[]) => {
        if (!files.length) return;
        if (type === "video" && videoLimits.images === 0) {
            toast.warning("当前模型不支持上传图片，请上传视频。", workbenchMessageOptions.warning);
            return;
        }
        void addReferenceFiles(files, pageAbort());
    };
    useReferencePaste(addVideoReferenceFiles, () => {
        if (type === "video" && videoLimits.images === 0) {
            toast.warning("当前模型不支持上传图片，请上传视频。", workbenchMessageOptions.warning);
            return;
        }
        void pasteReferenceImages(pageAbort());
    });

    const upsert = useCallback((log: CreateLog) => setLogs((items) => [log, ...items.filter((item) => item.id !== log.id)]), []);
    const update = useCallback((id: string, updater: (log: CreateLog) => CreateLog) => setLogs((items) => items.map((item) => item.id === id ? updater(item) : item)), []);
    const remove = useCallback((ids: string[]) => setLogs((items) => items.filter((item) => !ids.includes(item.id))), []);
    const [runtimeOptions, setRuntimeOptions] = useState<RuntimeOptions>({});
    const generationConfig = useMemo(() => ({ ...effectiveConfig, ...runtimeOptions }), [effectiveConfig, runtimeOptions]);
    const updateCreateConfig = useCallback(<K extends Exclude<keyof AiConfig, "channels">>(key: K, value: AiConfig[K]) => {
        if (isRuntimeOptionKey(key)) setRuntimeOptions((current) => ({ ...current, [key]: value }));
        else updateConfig(key, value);
    }, [updateConfig]);

    const handleHandoffPrompt = useCallback((handoffPrompt: string) => {
        setPrompt(handoffPrompt);
        if (type === "video") {
            updateCreateConfig("videoMode", "reference");
        }
    }, [type, updateCreateConfig]);

    const { model: workbenchModel, unavailableModel, selectModel } = useWorkbenchModel(type, handleHandoffPrompt);
    const generation = useCreateGeneration({ upsert, update, remove }, pageSignal, generationConfig);
    const agent = useCreateAgent({ config: generationConfig, openConfigDialog });
    const agentThread = agent.threads.find((thread) => thread.id === activeSessionId);
    const sessions = useMemo(() => mergeSessions(createSessions(logs), agent.threads.map(agentSession)), [logs, agent.threads]);
    const entries = useMemo(() => sessionLogs(logs, activeSessionId), [logs, activeSessionId]);
    const agentRunning = agent.runningSession === activeSessionId;
    const contextWindow = findGroupModel(effectiveConfig, effectiveConfig.textModel)?.model?.agentSettings?.contextWindow;
    const running = Boolean(generation.runningSessions[activeSessionId]) || Boolean(agent.runningSession);

    const activeVideoModelName = modelOptionName((type === "video" ? workbenchModel : "") || generationConfig.videoModel || generationConfig.model);
    const videoSpec = getCiyuanModel(activeVideoModelName)?.video;
    const framesMode = Boolean(type === "video" && videoSpec?.frames && generationConfig.videoMode !== "reference");
    const videoLimits = useMemo(() => getVideoReferenceLimits(videoSpec, framesMode), [videoSpec, framesMode]);

    const applySessionMode = useCallback((id: string) => {
        if (agent.threads.some((thread) => thread.id === id)) setType("agent");
        else {
            const target = sessionLogs(logs, id)[0];
            if (target) setType(target.kind === "audio" && !hasAudioModels ? "image" : target.kind);
        }
    }, [agent.threads, hasAudioModels, logs]);

    useLayoutEffect(() => {
        const controller = new AbortController();
        pageSignal.current = controller;
        return () => controller.abort();
    }, []);

    useEffect(() => {
        void resumeImageAttempts().then((recovered) => {
            if (recovered > 0) {
                toast.success(`已恢复 ${recovered} 张中断的生成图片到「我的资产」`, workbenchMessageOptions.success);
            }
        });
    }, []);

    useEffect(() => {
        if (!hasAudioModels && type === "audio") {
            setType("image");
        }
    }, [hasAudioModels, type]);

    useEffect(() => {
        if (!modeParam) {
            appliedModeParam.current = null;
            return;
        }
        const parsed = parseCreateMode(modeParam, hasAudioModels);
        const modeKey = `${location.key}|${modeParam}`;
        if (parsed && appliedModeParam.current !== modeKey) {
            appliedModeParam.current = modeKey;
            setType(parsed);
        }
    }, [location.key, modeParam, hasAudioModels]);

    useEffect(() => {
        const pending = takeCreateDraft();
        if (!pending) return;
        if (pending.type) setType(pending.type === "audio" && !hasAudioModels ? "image" : pending.type);
        if (!pending.files.length) return;
        setReferenceFilesReady(false);
        void addReferenceFiles(pending.files, pageAbort()).finally(() => {
            if (!pageAbort().aborted) setReferenceFilesReady(true);
        });
        // 首页带入的参考图只消费一次。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (!loaded) return;
        for (const log of logs) generation.resume(log);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loaded]);

    useEffect(() => {
        feed.current?.scrollTo({ top: feed.current.scrollHeight, behavior: "smooth" });
    }, [entries.length, agentThread?.updatedAt]);

    useEffect(() => {
        const controller = new AbortController();
        void Promise.all([
            readGenerationRecords<ImageLog>("image", controller.signal),
            readGenerationRecords<VideoLog>("video", controller.signal),
            readGenerationRecords<AudioLog>("audio", controller.signal),
        ]).then(([images, videos, audios]) => {
            if (controller.signal.aborted) return;
            const merged: CreateLog[] = [
                ...images.map((log) => ({ ...log, kind: "image" as const })),
                ...videos.map((log) => ({ ...log, kind: "video" as const })),
                ...audios.map((log) => ({ ...log, kind: "audio" as const })),
            ];
            setLogs((current) => {
                const next = new Map<string, CreateLog>();
                for (const log of merged) next.set(log.id, log);
                for (const log of current) if (!next.has(log.id)) next.set(log.id, log);
                return [...next.values()];
            });
            setLoaded(true);
        }).catch((error) => {
            if (controller.signal.aborted) return;
            console.error("[create] read records", error);
            toast.error("暂时无法读取创作记录。", workbenchMessageOptions.error);
            setLoaded(true);
        });
        return () => controller.abort();
    }, []);

    useEffect(() => {
        if (!promptParam || !runParam) { appliedPrompt.current = null; return; }
        if (appliedPrompt.current === promptParam) return;
        appliedPrompt.current = promptParam;
        setPrompt(promptParam);
        const requestedType = searchParams.get("mode") ?? searchParams.get("type");
        const nextMode = parseCreateMode(requestedType, hasAudioModels);
        if (nextMode) setType(nextMode);
        const next = new URLSearchParams(searchParams);
        next.delete("prompt");
        next.delete("type");
        if (!next.has("session")) {
            touched.current = true;
            next.set("session", activeSessionId);
        }
        setSearchParams(next, { replace: true });
        // 首页提交的提示词只消费一次，避免刷新后覆盖当前输入。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [promptParam, runParam]);

    useEffect(() => {
        if (sessionParam || promptParam || runParam) return;
        const id = createSessionId();
        setActiveSessionId(id);
        if (!searchParams.has("handoff")) {
            setPrompt("");
        }
        const next = new URLSearchParams(searchParams);
        next.set("session", id);
        if (next.get("mode") === "audio" && !hasAudioModels) next.set("mode", "image");
        setSearchParams(next, { replace: true });
        // 创作页没有指定对话时保留地址栏中的 mode/model/handoff 参数，只补全 session。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sessionParam, promptParam, runParam, location.key]);

    useEffect(() => {
        if (!sessionParam || !loaded || !agent.ready || sessionParam === activeSessionId) return;
        touched.current = true;
        preview?.close();
        setActiveSessionId(sessionParam);
        applySessionMode(sessionParam);
        // 侧栏切换对话时只按地址中的会话加载，不重新挑选最近记录。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sessionParam, loaded, agent.ready, activeSessionId, applySessionMode]);

    const limitsKeyRef = useRef(`${type}|${activeVideoModelName}|${framesMode}`);
    useEffect(() => {
        const key = `${type}|${activeVideoModelName}|${framesMode}`;
        const previous = limitsKeyRef.current;
        limitsKeyRef.current = key;
        if (previous === key || type !== "video") return;
        let nextImages = references.slice(0, videoLimits.images);
        let nextVideos = videoReferences.slice(0, videoLimits.videos);
        let nextAudios = audioReferences.slice(0, videoLimits.audios);
        if (videoLimits.total) {
            let budget = videoLimits.total;
            nextImages = nextImages.slice(0, budget);
            budget -= nextImages.length;
            nextVideos = nextVideos.slice(0, budget);
            budget -= nextVideos.length;
            nextAudios = nextAudios.slice(0, budget);
        }
        const trimmed = nextImages.length !== references.length || nextVideos.length !== videoReferences.length || nextAudios.length !== audioReferences.length;
        if (trimmed) {
            setReferences(nextImages);
            setVideoReferences(nextVideos);
            setAudioReferences(nextAudios);
            toast.warning("已按当前模型的参考素材上限自动裁剪多余素材。", workbenchMessageOptions.warning);
        }
    }, [type, activeVideoModelName, framesMode, videoLimits, references, videoReferences, audioReferences, setReferences]);

    const addVideoFiles = async (files: File[]) => {
        if (type !== "video") return;
        const valid = files.filter((file) => VIDEO_REFERENCE_TYPES.has(file.type) || /\.(mp4|webm|mov)$/i.test(file.name));
        if (valid.length !== files.length) toast.warning("仅支持 MP4、WebM 或 MOV 格式的参考视频。", workbenchMessageOptions.warning);
        const totalRoom = videoLimits.total ? videoLimits.total - (references.length + videoReferences.length + audioReferences.length) : Number.POSITIVE_INFINITY;
        const room = Math.max(0, Math.min(videoLimits.videos - videoReferences.length, totalRoom));
        if (valid.length > room) toast.warning("部分参考视频超过当前模型数量上限，已跳过。", workbenchMessageOptions.warning);
        const oversized = valid.filter((file) => file.size > VIDEO_REFERENCE_MAX_BYTES);
        if (oversized.length) toast.warning("单个参考视频不能超过 50 MB。", workbenchMessageOptions.warning);
        const accepted = valid.filter((file) => file.size <= VIDEO_REFERENCE_MAX_BYTES).slice(0, room);
        if (!accepted.length) return;
        const added = await Promise.all(
            accepted.map(async (file) => {
                const stored = await uploadMediaFile(file, "video-ref", pageAbort());
                const previewUrl = URL.createObjectURL(file);
                return {
                    id: nanoid(),
                    name: file.name,
                    type: stored.mimeType,
                    url: previewUrl,
                    storageKey: stored.storageKey,
                    bytes: stored.bytes,
                    width: stored.width,
                    height: stored.height,
                    durationMs: stored.durationMs,
                } satisfies ReferenceVideo;
            }),
        );
        if (videoSpec && usesSourceVideoDuration(videoSpec) && added[0]?.durationMs) {
            const minSec = Math.max(1, Math.round(videoSpec.min_seconds));
            const sourceSeconds = Math.min(videoSpec.max_seconds, Math.max(minSec, Math.round(added[0].durationMs / 1000)));
            updateCreateConfig("videoSeconds", String(sourceSeconds));
        }
        setVideoReferences((current) => [...current, ...added]);
    };

    const addAudioFiles = async (files: File[]) => {
        if (type !== "video") return;
        const valid = files.filter((file) => AUDIO_REFERENCE_TYPES.has(file.type) || /\.(mp3|wav|m4a|ogg)$/i.test(file.name));
        if (valid.length !== files.length) toast.warning("仅支持 MP3、WAV、M4A 或 OGG 格式的参考音频。", workbenchMessageOptions.warning);
        const totalRoom = videoLimits.total ? videoLimits.total - (references.length + videoReferences.length + audioReferences.length) : Number.POSITIVE_INFINITY;
        const room = Math.max(0, Math.min(videoLimits.audios - audioReferences.length, totalRoom));
        if (valid.length > room) toast.warning("部分参考音频超过当前模型数量上限，已跳过。", workbenchMessageOptions.warning);
        const oversized = valid.filter((file) => file.size > AUDIO_REFERENCE_MAX_BYTES);
        if (oversized.length) toast.warning("单个参考音频不能超过 20 MB。", workbenchMessageOptions.warning);
        const accepted = valid.filter((file) => file.size <= AUDIO_REFERENCE_MAX_BYTES).slice(0, room);
        if (!accepted.length) return;
        const added = await Promise.all(
            accepted.map(async (file) => {
                const stored = await uploadMediaFile(file, "audio-ref", pageAbort());
                return {
                    id: nanoid(),
                    name: file.name,
                    type: stored.mimeType,
                    storageKey: stored.storageKey,
                    durationMs: stored.durationMs,
                } satisfies ReferenceAudio;
            }),
        );
        setAudioReferences((current) => [...current, ...added]);
    };

    const runGeneration = async (kind: CreateKind, text: string, onStarted?: () => void) => {
        touched.current = true;
        if (kind === "image") {
            await generation.generateImage({ prompt: text, sessionId: activeSessionId, references, onStarted });
        } else if (kind === "video") {
            await generation.generateVideo({
                prompt: text,
                sessionId: activeSessionId,
                references,
                videos: videoReferences,
                audios: audioReferences,
                onStarted,
            });
        } else {
            await generation.generateAudio({ prompt: text, sessionId: activeSessionId, references: [], onStarted });
        }
    };

    const confirmAgentGeneration = async (item: Extract<CreateAgentItem, { role: "tool" }>, overrides: Partial<AiConfig>) => {
        if (!agentThread) return;
        const input = item.input && typeof item.input === "object" && "prompt" in item.input ? (item.input as { prompt?: unknown }).prompt : "";
        const text = typeof input === "string" ? input.trim() : "";
        if (!text) return;
        const kind = item.toolName === "generate_video" ? "video" : item.toolName === "generate_audio" ? "audio" : "image";
        touched.current = true;
        const patch = (updater: (current: Extract<CreateAgentItem, { role: "tool" }>) => Extract<CreateAgentItem, { role: "tool" }>) => agent.patchItem(agentThread.id, item.id, (current) => current.role === "tool" ? updater(current) : current);
        patch((current) => ({ ...current, status: "generating" }));
        let logId: string | undefined;
        const options = {
            prompt: text, sessionId: agentThread.id, references: item.references ?? [], overrides,
            onLog: (log: CreateLog) => { logId = log.id; patch((current) => ({ ...current, logId: log.id })); },
        };
        try {
            if (kind === "image") await generation.generateImage(options);
            else if (kind === "video") await generation.generateVideo(options);
            else await generation.generateAudio(options);
            if (!logId) {
                patch((current) => ({ ...current, status: "waiting" }));
                return;
            }
            const stored = pageSignal.current.signal.aborted ? null : kind === "image" ? await storage.imageRecords.getItem<ImageLog>(logId)
                : kind === "video" ? await storage.videoRecords.getItem<VideoLog>(logId)
                    : await storage.audioRecords.getItem<AudioLog>(logId);
            const image = kind === "image" ? (stored as ImageLog | null)?.images?.[0] : undefined;
            const label = kind === "image" ? "图片" : kind === "video" ? "视频" : "音频";
            const imageLog = stored as ImageLog | null;
            const videoLog = stored as VideoLog | null;
            const audioLog = stored as AudioLog | null;
            const completed = kind === "image" ? Boolean(imageLog?.images.length) : kind === "video" ? Boolean(videoLog?.video) : Boolean(audioLog?.audio);
            const failureMessage = kind === "image"
                ? imageLog?.slots.flatMap((slot) => slot.error ? [slot.error] : [])[0]
                : kind === "video" ? videoLog?.error : audioLog?.error;
            const failed = kind === "image" ? imageLog?.status === "failed" || (Boolean(failureMessage) && !imageLog?.images.length) : videoLog?.status === "failed" || audioLog?.status === "failed";
            // 先把卡片状态落盘，再启动续跑；续跑会以当前会话为快照，晚到的状态更新会被旧快照覆盖。
            patch((current) => ({ ...current, status: "done" }));
            if (!pageSignal.current.signal.aborted && (completed || failed)) {
                const nextRefs = completed && image ? [{ id: image.id, name: "生成结果.png", type: image.mimeType, storageKey: image.storageKey, ...(image.storageKey ? {} : { dataUrl: image.dataUrl }) }] : item.references ?? [];
                const note = completed
                    ? `用户已确认并完成了这次${label}生成，结果已写入创作记录${image ? "，生成结果已作为参考图带入" : ""}。请继续执行规划中的后续步骤；需要继续生成时直接创建新的待确认卡片。`
                    : `用户确认了这次${label}生成，但生成失败了${failureMessage ? `：${failureMessage}` : ""}。请向用户说明原因并给出可执行的下一步（调整参数、更换模型或重试）；需要重试时重新创建待确认卡片，不要声称已经生成。`;
                void agent.continueGeneration(agentThread.id, note, { references: nextRefs });
            }
        } catch (error) {
            console.error("[create-agent] confirm generation", error);
            patch((current) => ({ ...current, status: logId ? "done" : "failed" }));
        }
    };

    const rejectAgentGeneration = (item: Extract<CreateAgentItem, { role: "tool" }>) => {
        if (!agentThread) return;
        const patch = (updater: (current: Extract<CreateAgentItem, { role: "tool" }>) => Extract<CreateAgentItem, { role: "tool" }>) => agent.patchItem(agentThread.id, item.id, (current) => current.role === "tool" ? updater(current) : current);
        const note = "用户拒绝了这个生成卡片，没有生成任何内容。请根据用户意图调整提示词、参数或方式；需要时可以重新创建待确认卡片，或先询问用户。";
        // 先写入拒绝状态，避免续跑用旧快照把卡片覆盖回待确认。
        patch((current) => ({ ...current, status: "rejected" }));
        void agent.continueGeneration(agentThread.id, note, { references: item.references ?? [] });
    };

    // 发送成功后输入框整体清空；本次生成使用清空前的参考素材。
    const clearComposer = () => {
        setPrompt("");
        setReferences([]);
        setVideoReferences([]);
        setAudioReferences([]);
    };

    const generate = () => {
        if (running || unavailableModel) return;
        const promptOptional = type === "video" && Boolean(videoSpec?.prompt_optional);
        if (!prompt.trim() && !promptOptional) return;
        const effectivePrompt = promptOptional ? "" : prompt;
        if (type === "agent") {
            touched.current = true;
            const text = prompt;
            const sent = references;
            clearComposer();
            void agent.send(activeSessionId, text, { references: sent });
            return;
        }
        void runGeneration(type, effectivePrompt, clearComposer);
    };

    const autoRun = useRef(false);
    useEffect(() => {
        if (!runParam || autoRun.current || !loaded || !agent.ready || !prompt || !referenceFilesReady) return;
        autoRun.current = true;
        const next = new URLSearchParams(searchParams);
        next.delete("run");
        setSearchParams(next, { replace: true });
        generate();
        // 首页发送后直接提交，只执行一次。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [runParam, loaded, agent.ready, prompt, referenceFilesReady]);

    const saveImage = async (log: ImageLog, image: StoredOutputImage) => {
        try {
            const saved = await saveGeneratedAsset({
                kind: "image", title: log.title || "生成结果", coverUrl: image.storageKey ? "" : (image.dataUrl || ""), source: "创作",
                data: { dataUrl: image.dataUrl, storageKey: image.storageKey, width: image.width, height: image.height, bytes: image.bytes, mimeType: image.mimeType },
                metadata: { source: "create-page", prompt: log.prompt },
            });
            if (saved) toast.success("已加入我的资产", workbenchMessageOptions.success);
            else toast.error("资产已发生变化，请重新确认。", workbenchMessageOptions.error);
        } catch {
            toast.error("图片尚未保存到我的资产，请重试。", workbenchMessageOptions.error);
        }
    };

    const saveVideo = async (log: VideoLog, video: StoredOutputVideo) => {
        try {
            const saved = await saveGeneratedAsset({
                kind: "video", title: log.title || "生成视频", coverUrl: "", source: "创作",
                data: { url: video.url, storageKey: video.storageKey, width: video.width, height: video.height, bytes: video.bytes, mimeType: video.mimeType },
                metadata: { source: "create-page", prompt: log.prompt },
            });
            if (saved) toast.success("已加入我的资产", workbenchMessageOptions.success);
            else toast.error("资产已发生变化，请重新确认。", workbenchMessageOptions.error);
        } catch {
            toast.error("视频尚未保存到我的资产，请重试。", workbenchMessageOptions.error);
        }
    };

    const downloadImage = async (image: StoredOutputImage) => {
        const signal = pageAbort();
        try {
            const blob = await readImageBlob(image.storageKey, image.dataUrl, { signal });
            signal.throwIfAborted();
            saveAs(blob, `image-${image.id.slice(0, 8)}.png`);
        } catch {
            if (!signal.aborted) toast.error("图片暂时无法下载，请重试。", workbenchMessageOptions.error);
        }
    };

    const downloadAudio = async (audio: StoredOutputAudio) => {
        const signal = pageAbort();
        try {
            const blob = await readMediaBlob(audio.storageKey, audio.url, { signal });
            signal.throwIfAborted();
            const extension = mime.getExtension(blob.type || audio.mimeType) || "mp3";
            saveAs(blob, `audio-${audio.id.slice(0, 8)}.${extension}`);
        } catch {
            if (!signal.aborted) toast.error("音频暂时无法下载，请重试。", workbenchMessageOptions.error);
        }
    };

    const downloadVideo = async (video: StoredOutputVideo) => {
        if (!video.storageKey && video.url && isSameOriginUrl(video.url)) {
            const extension = mime.getExtension(video.mimeType || "") || "mp4";
            const link = document.createElement("a");
            link.href = video.url;
            link.download = `video-${video.id.slice(0, 8)}.${extension}`;
            link.rel = "noopener";
            document.body.appendChild(link);
            link.click();
            link.remove();
            return;
        }
        const signal = pageAbort();
        try {
            const blob = await readMediaBlob(video.storageKey, video.url, { signal });
            signal.throwIfAborted();
            const extension = mime.getExtension(blob.type || video.mimeType);
            saveAs(blob, extension ? `video-${video.id.slice(0, 8)}.${extension}` : "video");
        } catch {
            if (!signal.aborted) toast.error("视频暂时无法下载，请重试。", workbenchMessageOptions.error);
        }
    };

    const addReference = async (image: StoredOutputImage) => {
        const accepted = await acceptReferences([{ id: nanoid(), name: "生成结果.png", type: image.mimeType || "image/png", dataUrl: image.dataUrl, storageKey: image.storageKey }], pageAbort(), "append");
        if (accepted) toast.success("已加入参考图", workbenchMessageOptions.success);
    };

    const insertPickedAsset = async (payload: CanvasAssetInput, signal: AbortSignal) => {
        if (payload.kind === "text") {
            if (type === "video" && videoSpec?.prompt_optional) {
                toast.warning("当前模型无需输入提示词，请上传或选择视频资产。", workbenchMessageOptions.warning);
                return false;
            }
            setPrompt(payload.content);
            return;
        }
        if (payload.kind === "image") {
            if (type === "video" && videoLimits.images === 0) {
                toast.warning("当前模型不支持上传图片，请上传或选择视频资产。", workbenchMessageOptions.warning);
                return false;
            }
            await acceptReferences([{ id: nanoid(), name: payload.title, type: payload.mimeType, dataUrl: payload.url, storageKey: payload.storageKey }], pageAbort(), "append");
            return;
        }
        if (payload.kind === "video") {
            if (type !== "video" || videoLimits.videos <= 0) {
                toast.warning("请先切换到支持参考视频的模型，再插入视频资产。", workbenchMessageOptions.warning);
                return false;
            }
            if (videoReferences.length >= videoLimits.videos) {
                toast.warning(`参考视频已达当前模型上限（${videoLimits.videos} 个）。`, workbenchMessageOptions.warning);
                return false;
            }
            let previewUrl: string | undefined = payload.url;
            let bytes: number | undefined = payload.bytes;
            let width: number | undefined = payload.width;
            let height: number | undefined = payload.height;
            let durationMs: number | undefined = "durationMs" in payload && typeof payload.durationMs === "number" ? payload.durationMs : undefined;
            if ((!previewUrl || !durationMs) && (payload.storageKey || payload.url)) {
                const blob = await readMediaBlob(payload.storageKey, payload.url, { signal });
                signal.throwIfAborted();
                if (!previewUrl) previewUrl = URL.createObjectURL(blob);
                bytes ||= blob.size;
                if (!durationMs || !width || !height) {
                    const meta = await mediaBlobMetadata(blob, signal).catch(() => ({} as { width?: number; height?: number; durationMs?: number }));
                    width ||= meta.width;
                    height ||= meta.height;
                    durationMs ??= meta.durationMs;
                }
            }
            const nextVideo: ReferenceVideo = {
                id: nanoid(),
                name: payload.title || "视频资产.mp4",
                type: payload.mimeType || "video/mp4",
                url: previewUrl,
                storageKey: payload.storageKey,
                bytes,
                width,
                height,
                durationMs,
            };
            if (videoSpec && usesSourceVideoDuration(videoSpec) && durationMs) {
                const minSec = Math.max(1, Math.round(videoSpec.min_seconds));
                const sourceSeconds = Math.min(videoSpec.max_seconds, Math.max(minSec, Math.round(durationMs / 1000)));
                updateCreateConfig("videoSeconds", String(sourceSeconds));
            }
            setVideoReferences((current) => [...current, nextVideo]);
            return;
        }
        toast.warning("创作页暂不支持直接使用音频资产。", workbenchMessageOptions.warning);
        return false;
    };

    const reuse = async (log: CreateLog) => {
        setType(log.kind === "audio" && !hasAudioModels ? "image" : log.kind);
        setPrompt(log.prompt);
        await acceptReferences(log.references, pageAbort(), "replace");
        if (log.kind === "video") {
            setVideoReferences(log.videoReferences ?? []);
            setAudioReferences(log.audioReferences ?? []);
        } else {
            setVideoReferences([]);
            setAudioReferences([]);
        }
    };

    const regenerate = async (log: CreateLog) => {
        if (running) return;
        touched.current = true;
        setType(log.kind === "audio" && !hasAudioModels ? "image" : log.kind);
        setPrompt(log.prompt);
        if (log.kind === "image") {
            await generation.generateImage({ prompt: log.prompt, sessionId: activeSessionId, references: log.references });
        } else if (log.kind === "video") {
            await generation.generateVideo({
                prompt: log.prompt,
                sessionId: activeSessionId,
                references: log.references,
                videos: log.videoReferences,
                audios: log.audioReferences,
            });
        } else {
            await generation.generateAudio({ prompt: log.prompt, sessionId: activeSessionId, references: [] });
        }
    };

    const createSession = () => {
        touched.current = true;
        preview?.close();
        const id = createSessionId();
        setActiveSessionId(id);
        setPrompt("");
        setReferences([]);
        setVideoReferences([]);
        setAudioReferences([]);
        setSearchParams({ session: id }, { replace: true });
    };

    const openSession = (id: string) => {
        touched.current = true;
        preview?.close();
        setActiveSessionId(id);
        applySessionMode(id);
        setSearchParams({ session: id }, { replace: true });
    };

    const deleteSession = async (id: string) => {
        const targets = logs.filter((log) => sessionIdOf(log) === id);
        try {
            for (const kind of ["image", "video", "audio"] as const) {
                const ids = targets.filter((log) => log.kind === kind).map((log) => log.id);
                if (ids.length) await new GenerationRecordDeletion(kind, ids).remove(pageAbort());
            }
            remove(targets.map((log) => log.id));
            await agent.remove(id);
            if (activeSessionId === id) createSession();
        } catch (error) {
            console.error("[create] delete session", error);
            toast.error("创作记录暂时无法删除，请稍后重试。", workbenchMessageOptions.error);
        }
    };

    const actions: CreateEntryActions = {
        signal: pageSignal.current.signal,
        onPreviewImage: (image, images = [image]) => {
            // 预览覆盖当前会话的全部生成图片，单张结果也能继续看上一张或下一张。
            const sessionImages = sessionLogs(logs, activeSessionId).flatMap((log) => log.kind === "image" ? log.images : []);
            const list = sessionImages.length ? sessionImages : images.length ? images : [image];
            const index = Math.max(0, list.findIndex((item) => item.id === image.id));
            void openPreview(list.map((item, order) => ({ id: `result:${item.id}`, alt: `生成结果 ${order + 1}`, storageKey: item.storageKey, url: item.dataUrl, signal: pageAbort() })), index);
        },
        onPreviewReference: (reference, refs = [reference]) => {
            const list = refs.length ? refs : [reference];
            const index = Math.max(0, list.findIndex((item) => item.id === reference.id));
            void openPreview(list.map((item, order) => ({ id: `log-reference:${item.id}`, alt: `参考图 ${order + 1}`, storageKey: item.storageKey, url: item.url || item.dataUrl, signal: pageAbort() })), index);
        },
        onAddReference: addReference,
        onSaveImage: saveImage,
        onDownloadImage: downloadImage,
        onSaveVideo: saveVideo,
        onDownloadVideo: downloadVideo,
        onDownloadAudio: downloadAudio,
        onReuse: (log) => void reuse(log),
        onRegenerate: (log) => void regenerate(log),
        onWaitVideo: (log) => generation.waitVideoResult(log),
    };

    const session = sessions.find((item) => item.id === activeSessionId);
    const blank = !agentThread && !entries.length;
    const composerProps = {
        type,
        onTypeChange: setType,
        prompt,
        onPromptChange: setPrompt,
        references,
        videoReferences,
        audioReferences,
        running,
        config: generationConfig,
        modelValue: workbenchModel,
        unavailableModel,
        updateConfig: updateCreateConfig,
        onSelectModel: selectModel,
        onGenerate: generate,
        onAddFiles: addVideoReferenceFiles,
        onAddVideoFiles: (files: File[]) => void addVideoFiles(files),
        onAddAudioFiles: (files: File[]) => void addAudioFiles(files),
        onRemoveReference: (id: string) => setReferences((items) => items.filter((item) => item.id !== id)),
        onRemoveVideoReference: (id: string) => setVideoReferences((items) => items.filter((item) => item.id !== id)),
        onRemoveAudioReference: (id: string) => setAudioReferences((items) => items.filter((item) => item.id !== id)),
        onPreviewReference: (item: ReferenceImage, items: ReferenceImage[] = references) => {
            const list = items.length ? items : [item];
            const index = Math.max(0, list.findIndex((reference) => reference.id === item.id));
            void openPreview(list.map((reference, order) => ({
                id: `reference:${reference.id}`,
                alt: `参考图 ${order + 1}`,
                storageKey: reference.storageKey,
                url: reference.url || reference.dataUrl,
                signal: pageAbort(),
                read: (signal: AbortSignal) => readReference(reference, signal),
            })), index);
        },
        onOpenPrompts: () => setPromptDialogOpen(true),
        onOpenPromptOptimizer: () => setPromptOptimizerOpen(true),
        onOpenAssets: () => setAssetPickerOpen(true),
        openConfigDialog,
        onStop: agentRunning ? agent.stop : undefined,
    };
    const handleUseShowcaseItem = useCallback((item: CiyuanShowcaseItem) => {
        const targetMode: "image" | "video" = item.category === "video" ? "video" : "image";
        const nextPrompt = extractShowcasePrompt(item.description);
        setType(targetMode);
        setPrompt(nextPrompt);
        if (targetMode === "video") {
            updateCreateConfig("videoMode", "reference");
        }
        const matched = matchWorkbenchModelOption(item.model_name, selectableModelsByCapability(effectiveConfig, targetMode));
        if (matched) {
            selectModel(matched);
            toast.success(`已填入「${item.title}」的同款模型与提示词`, workbenchMessageOptions.success);
        } else {
            toast.info(
                item.model_name
                    ? `原模型「${item.model_name}」暂不可用，已填入提示词，可直接使用当前模型创作`
                    : `已填入「${item.title}」的提示词`,
                workbenchMessageOptions.info,
            );
        }
        blankScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }, [effectiveConfig, selectModel, updateCreateConfig]);

    const composer = <CreateComposer {...composerProps} />;

    return (
        <main className="flex h-full min-w-0 overflow-hidden bg-background text-foreground">
            <section className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-background bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] [background-size:16px_16px] dark:bg-[radial-gradient(rgba(245,245,244,.16)_1px,transparent_1px)]">
                {blank ? <div ref={blankScrollRef} className="thin-scrollbar relative min-h-0 flex-1 overflow-y-auto px-5 pb-16 pt-8 sm:px-8 lg:px-10 lg:pt-10">
                    <Button type="button" variant="ghost" size="sm" className="absolute right-4 top-4 lg:hidden" onClick={() => setHistoryOpen(true)}><History data-icon="inline-start" />创作记录</Button>
                    <div className="mx-auto flex w-full max-w-[1000px] flex-col items-center">
                        <h2 className="text-balance text-center text-3xl font-semibold tracking-tight sm:text-[38px]">{greeting()}，今天想要创作什么？</h2>
                        <div className="mt-7 w-full"><CreateComposer {...composerProps} inline /></div>
                        {type === "video" && videoSpec?.prompt_optional ? null : (
                            <div className="mt-5 flex w-full flex-wrap items-center justify-center gap-2">
                                {PRESET_PROMPTS.map((preset) => (
                                    <button key={preset} type="button" title="点击填入输入框" aria-label={`填入提示词：${preset}`} onClick={() => setPrompt(preset)}
                                        className="rounded-full border border-border/70 bg-card px-3.5 py-1.5 text-xs text-muted-foreground shadow-xs transition-colors hover:border-foreground/20 hover:text-foreground sm:text-sm">
                                        {preset}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="mx-auto mt-8 w-full max-w-[1280px]">
                        <CiyuanCreateShortcuts />
                    </div>
                    <div className="mx-auto mt-10 w-full max-w-[1280px]">
                        <div className="mb-4 flex items-baseline justify-between gap-2">
                            <h3 className="text-base font-semibold text-foreground">精选作品灵感</h3>
                            <span className="text-xs text-muted-foreground">点击作品看细节，点「做同款」一键带入模型与提示词</span>
                        </div>
                        <CiyuanShowcaseFeed mode="home" onUseSameStyle={handleUseShowcaseItem} />
                    </div>
                </div> : <>
                    <div ref={feed} className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-6 pb-72 pt-8 lg:px-10 lg:pt-10">
                        <div className="mx-auto w-full max-w-[1000px]">
                            <div className="mb-10 flex items-center justify-between gap-4">
                                <h2 className="min-w-0 truncate text-[26px] font-semibold tracking-[-0.03em]">{session?.title || "新对话"}</h2>
                                <div className="flex shrink-0 items-center gap-2">
                                    <Button variant="outline" size="sm" onClick={createSession}><Plus data-icon="inline-start" />新建对话</Button>
                                    <Button variant="outline" size="sm" onClick={() => setHistoryOpen(true)}><History data-icon="inline-start" />创作记录</Button>
                                </div>
                            </div>
                            {agentThread ? (
                                <CreateAgentConversation thread={agentThread} logs={entries} actions={actions} running={agentRunning} agentMode={type === "agent"} compacting={agent.compacting} contextWindow={contextWindow} config={generationConfig} onConfirmGeneration={confirmAgentGeneration} onRejectGeneration={rejectAgentGeneration} />
                            ) : (
                                <div className="flex flex-col gap-10">
                                    {entries.map((log) => <CreateEntry key={log.id} log={log} actions={actions} />)}
                                </div>
                            )}
                        </div>
                    </div>
                    {composer}
                </>}
            </section>
            <GenerationWorkspaceSheet title="创作记录" open={historyOpen} onOpenChange={setHistoryOpen} height="min(736px, 100dvh)">
                <CreateHistory sessions={sessions} activeId={activeSessionId} onSelect={(id) => { openSession(id); setHistoryOpen(false); }} onCreate={() => { createSession(); setHistoryOpen(false); }} onDelete={(id) => void deleteSession(id)} className="border-r-0 p-0" />
            </GenerationWorkspaceSheet>
            <PromptSelectDialog open={promptDialogOpen} onOpenChange={setPromptDialogOpen} onSelect={setPrompt} />
            <CiyuanPromptOptimizerDialog
                open={promptOptimizerOpen}
                kind={type === "video" ? "video" : "image"}
                initialPrompt={prompt}
                onOpenChange={setPromptOptimizerOpen}
                onApply={setPrompt}
            />
            <AssetPickerModal open={assetPickerOpen} parentSignal={pageSignal.current.signal} onInsert={insertPickedAsset} onClose={() => setAssetPickerOpen(false)} />
            {preview ? <ImagePreviewGroup items={preview.items} current={preview.index} open onChange={preview.select} onOpenChange={(open) => { if (!open) preview.close(); }} /> : null}
        </main>
    );
}
