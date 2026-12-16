import { ModelExecutionError, modelAssetUrl, type ModelAsset } from "@infinite-canvas/shared/model-http";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { fetchCanvasImageResult, getCiyuanModel, imageTransport, usesSourceVideoDuration, type CiyuanVideoSpec } from "@workbench/ciyuan/catalog";
import { beginImageAttempt, finishImageAttempt, resolveAttemptAssets } from "@workbench/ciyuan/image-attempts";
import { useTaskProgressStore } from "@workbench/ciyuan/task-progress-store";
import { useCiyuanStore } from "@workbench/ciyuan/store";
import { notifyCreateSessionsChanged } from "@workbench/lib/create-sessions-events";
import { models } from "@workbench/services/api/models/runtime";
import { requestAudioGeneration } from "@workbench/services/api/audio";
import { requestEdit, requestGeneration } from "@workbench/services/api/image";
import { createVideoGenerationTask, isLocalVideoPending, isVideoTaskFailed, videoChannelFingerprint, waitForLocalVideo, waitForVideoGenerationTask } from "@workbench/services/api/video";
import type { ImageTaskHandle, TaskProgressUpdate, VideoGenerationResult, VideoGenerationTask } from "@workbench/services/api/models/types";
import { storage } from "@workbench/services/storage/runtime";
import { hasUnverifiedVideoTask, submittingRecords, updateGenerationRecord } from "@workbench/services/generation-records";
import { registerMediaAsset } from "@workbench/stores/use-asset-store";
import { boolConfig, channelWrites, getModelConfigIssue, modelOptionName, useConfigStore, type AiConfig } from "@workbench/stores/use-config-store";
import { translateCommonUpstreamError } from "@workbench/lib/canvas/canvas-generation-helpers";
import { clampVideoSeconds } from "@workbench/lib/media-size";
import { normalizeVideoResolutionValue, normalizeVideoSizeValue } from "@workbench/ciyuan/video-settings-panel";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import type { ReferenceImage } from "@workbench/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@workbench/types/media";
import { requestCiyuanModel3DGeneration, resumeCiyuanAudioTask, resumeCiyuanImageTask, resumeCiyuanModel3DTask } from "@workbench/ciyuan/model-call";
import { buildAudioLog, buildImageLog, buildModel3DLog, buildVideoLog, serializeLog, type AudioLog, type CreateLog, type ImageLog, type Model3DLog, type VideoLog } from "@workbench/services/create/logs";
import { prepareImageResult } from "./image-result";
import { prepareVideoResult, saveVideoChange, type VideoChange, type VideoDelivery } from "./video-result";
import { prepareAudioResult, saveAudioChange } from "./audio-result";
import { prepareModel3DResult, saveModel3DChange } from "./model3d-result";

type RecordsApi = {
    upsert: (log: CreateLog) => void;
    update: (id: string, updater: (log: CreateLog) => CreateLog) => void;
    remove: (ids: string[]) => void;
};

export type LogOptions = {
    prompt: string;
    sessionId: string;
    references: ReferenceImage[];
    videos?: ReferenceVideo[];
    audios?: ReferenceAudio[];
    views?: string[];
    onStarted?: () => void;
    onLog?: (log: CreateLog) => void;
    overrides?: Partial<AiConfig>;
};
type ImageOutcome = { images: ImageLog["images"][number][] } | { error: string };
const savingVideoResults = new Set<string>();
const IMAGE_REPLAY_MISSING_GRACE_MS = 90_000;
const IMAGE_REPLAY_POLL_INTERVAL_MS = 10_000;

function readExecutionError(error: unknown, fallback: string) {
    if (error instanceof ModelExecutionError) return translateCommonUpstreamError(error.message);
    if (error instanceof Error && error.message && error.name !== "AbortError") {
        return translateCommonUpstreamError(error.message) || fallback;
    }
    return fallback;
}

function abortableWait(ms: number, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
        }
        const timer = window.setTimeout(() => {
            signal.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            window.clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        };
        signal.addEventListener("abort", onAbort, { once: true });
    });
}

function applyImageOutcome(log: ImageLog, slotId: string, outcome: ImageOutcome, durationMs: number): ImageLog {
    const nextSlots: ImageLog["slots"] = [];
    for (const slot of log.slots) {
        if (slot.id !== slotId) {
            nextSlots.push(slot);
            continue;
        }
        if ("error" in outcome) {
            nextSlots.push({ id: slot.id, error: outcome.error });
        } else if (outcome.images.length <= 1) {
            nextSlots.push({ id: slot.id });
        } else {
            for (const item of outcome.images) {
                nextSlots.push({ id: item.id });
            }
        }
    }
    const replacementMap = new Map<string, ImageLog["images"][number]>();
    if ("images" in outcome) {
        for (const item of outcome.images) replacementMap.set(item.id, item);
    }
    const images = nextSlots.flatMap((slot) => {
        const added = replacementMap.get(slot.id);
        if (added) return [added];
        const existing = log.images.find((image) => image.id === slot.id);
        return existing ? [existing] : [];
    });
    const successCount = images.length;
    const failCount = nextSlots.filter((slot) => slot.error).length;
    return {
        ...log,
        slots: nextSlots,
        images,
        imageCount: Math.max(log.imageCount, nextSlots.length),
        successCount,
        failCount,
        durationMs: Math.max(log.durationMs, durationMs),
        status: successCount + failCount < nextSlots.length ? "pending" : successCount ? "success" : "failed",
    };
}

function buildVideoConfig(config: AiConfig, model: string, videos?: ReferenceVideo[]): AiConfig {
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
    const rawSize = config.videoSize || config.size || "auto";
    const size = spec?.prompt_only || (spec && !spec.aspect_ratios?.length) ? "" : normalizeVideoSizeValue(rawSize, resolvedQuality || "720");
    let videoSeconds = spec?.prompt_only ? "" : normalizeVideoSeconds(config.videoSeconds, spec, modelName, videoMode);
    if (spec && usesSourceVideoDuration(spec) && videos?.[0]?.durationMs) {
        const minSec = Math.max(1, Math.round(spec.min_seconds));
        videoSeconds = String(Math.min(spec.max_seconds, Math.max(minSec, Math.round(videos[0].durationMs / 1000))));
    }
    return {
        ...config,
        model,
        videoModel: model,
        size,
        videoSize: size,
        videoSeconds,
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

function normalizeResolution(value: string) {
    return value ? normalizeVideoResolutionValue(value) : "";
}

export function useCreateGeneration(records: RecordsApi, pageSignal: { current: AbortController }, config: AiConfig) {
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const [runningSessions, setRunningSessions] = useState<Record<string, number>>({});
    const unconfirmed = useRef(new Map<string, VideoDelivery>());
    const generating = useRef(false);
    const activeVideoLogs = useRef(new Set<string>());
    const activeImageLogs = useRef(new Set<string>());
    const activeAudioLogs = useRef(new Set<string>());
    const activeModel3DLogs = useRef(new Set<string>());

    const startSession = useCallback((sessionId: string) => setRunningSessions((value) => ({ ...value, [sessionId]: (value[sessionId] || 0) + 1 })), []);
    const finishSession = useCallback((sessionId: string) => setRunningSessions((value) => {
        const count = (value[sessionId] || 0) - 1;
        const next = { ...value };
        if (count > 0) next[sessionId] = count;
        else delete next[sessionId];
        return next;
    }), []);

    const readImageLog = async (id: string) => {
        const stored = await storage.imageRecords.getItem<ImageLog>(id);
        return stored ? { ...stored, kind: "image" as const } : null;
    };
    const readVideoLog = async (id: string) => {
        const stored = await storage.videoRecords.getItem<VideoLog>(id);
        return stored ? { ...stored, kind: "video" as const } : null;
    };
    const readAudioLog = async (id: string) => {
        const stored = await storage.audioRecords.getItem<AudioLog>(id);
        return stored ? { ...stored, kind: "audio" as const } : null;
    };
    const readModel3DLog = async (id: string) => {
        const stored = await storage.model3dRecords?.getItem<Model3DLog>(id);
        return stored ? { ...stored, kind: "model3d" as const } : null;
    };
    const syncLog = async (log: CreateLog) => {
        const stored = log.kind === "image"
            ? await readImageLog(log.id)
            : log.kind === "video"
              ? await readVideoLog(log.id)
              : log.kind === "audio"
                ? await readAudioLog(log.id)
                : await readModel3DLog(log.id);
        if (stored) records.upsert(stored);
        else records.remove([log.id]);
    };

    async function runImageLog(
        log: ImageLog,
        submit:
            | ((
                  slotId: string,
                  requestId: string | undefined,
                  signal: AbortSignal | undefined,
                  onProgress?: (update: TaskProgressUpdate) => void,
                  onTaskCreated?: (handle: ImageTaskHandle) => void,
              ) => Promise<string[]>)
            | undefined,
        onStarted?: () => void,
    ) {
        const signal = pageSignal.current.signal;
        startSession(log.sessionId || "");
        records.upsert(log);
        submittingRecords.add(log.id);
        try {
            try {
                await storage.imageRecords.setItem(log.id, serializeLog(log));
                notifyCreateSessionsChanged();
                onStarted?.();
            } catch {
                if (!signal.aborted) {
                    const error = "生成记录尚未确认，尚未请求生成。请检查存储后重试。";
                    records.update(log.id, (current) => current.kind === "image" ? { ...current, status: "failed", slots: current.slots.map((slot) => ({ ...slot, error: slot.error || error })) } : current);
                    toast.error(error, workbenchMessageOptions.error);
                }
                return;
            }
            await Promise.allSettled(log.slots.map(async (slot) => {
                if (slot.error || log.images.some((image) => image.id === slot.id)) return;
                const started = performance.now();
                const progressKey = `image:${log.id}:${slot.id}`;
                const onProgress = (update: TaskProgressUpdate) => useTaskProgressStore.getState().setProgress(progressKey, update);
                let boundTaskId = slot.taskId;
                const onTaskCreated = (handle: ImageTaskHandle) => {
                    if (handle.kind !== "media-task") return;
                    boundTaskId = handle.taskId;
                    records.update(log.id, (current) =>
                        current.kind === "image"
                            ? { ...current, slots: current.slots.map((item) => (item.id === slot.id ? { ...item, taskId: handle.taskId } : item)) }
                            : current,
                    );
                    void updateGenerationRecord<ImageLog>("image", log.id, log.generationId, (row) => ({
                        ...row,
                        slots: row.slots.map((item) => (item.id === slot.id ? { ...item, taskId: handle.taskId } : item)),
                    })).catch(() => undefined);
                };
                let outcome: ImageOutcome;
                try {
                    const observation = submit ? signal : log.tasks ? signal : undefined;
                    observation?.throwIfAborted();
                    let urls = submit
                        ? await submit(slot.id, slot.requestId, observation, onProgress, onTaskCreated)
                        : [modelAssetUrl(((await models.tasks!.wait(slot.id, { signal, target: { page: "image", recordId: log.id } })).result as ModelAsset[])[0])];
                    if (slot.requestId && submit) {
                        const assets = await resolveAttemptAssets(slot.requestId, Math.max(1, urls.length));
                        if (assets.length) urls = assets;
                        await finishImageAttempt(slot.requestId);
                    }
                    const prepared = await Promise.all(
                        urls.map((itemUrl, idx) => prepareImageResult(idx === 0 ? slot.id : `${slot.id}-${idx + 1}`, itemUrl, started, observation)),
                    );
                    outcome = { images: prepared };
                } catch (error) {
                    if (signal.aborted && (log.tasks || slot.requestId || boundTaskId)) return;
                    if (signal.aborted) {
                        outcome = { error: "生成尚未发送到服务器，请重新生成。" };
                    } else {
                        if (slot.requestId) await finishImageAttempt(slot.requestId);
                        const text = readExecutionError(error, "图片生成未完成，请检查生成设置后重试。");
                        if (log.tasks && error instanceof ModelExecutionError && error.code === "MODEL_UNAVAILABLE") {
                            records.update(log.id, (current) => current.kind === "image" ? applyImageOutcome(current, slot.id, { error: text }, current.durationMs) : current);
                            return;
                        }
                        outcome = { error: text };
                    }
                } finally {
                    useTaskProgressStore.getState().clearProgress(progressKey);
                }
                const durationMs = Date.now() - log.createdAt;
                try {
                    if (!await updateGenerationRecord<ImageLog>("image", log.id, log.generationId, (row) => applyImageOutcome(row, slot.id, outcome, durationMs))) {
                        records.remove([log.id]);
                        return;
                    }
                    await syncLog(log);
                    if ("images" in outcome) {
                        await Promise.all(
                            outcome.images.map((image) =>
                                registerMediaAsset({
                                    kind: "image",
                                    storageKey: image.storageKey,
                                    url: image.dataUrl,
                                    width: image.width,
                                    height: image.height,
                                    bytes: image.bytes,
                                    mimeType: image.mimeType,
                                    title: log.title || "生成图片",
                                    source: "创作",
                                    metadata: { source: "create-page", prompt: log.prompt, recordId: log.id },
                                }).catch((error) => console.error("[assets] register generated image", error)),
                            ),
                        );
                    }
                } catch (error) {
                    console.error("[create] save image result", error);
                    records.update(log.id, (current) => current.kind === "image" ? applyImageOutcome(current, slot.id, { error: "生成结果尚未保存，请重新生成。" }, durationMs) : current);
                }
            }));
            if (signal.aborted) return;
            if (!log.tasks) {
                const stored = await readImageLog(log.id).catch(() => null);
                if (stored?.images.length) toast.success("图片已生成", workbenchMessageOptions.success);
                else toast.error("图片生成未完成。", workbenchMessageOptions.error);
            }
        } finally {
            submittingRecords.delete(log.id);
            finishSession(log.sessionId || "");
        }
    }

    async function saveRecoveredImageOutcome(log: ImageLog, slotId: string, outcome: ImageOutcome) {
        const durationMs = Math.max(0, Date.now() - log.createdAt);
        const updated = await updateGenerationRecord<ImageLog>("image", log.id, log.generationId, (row) =>
            applyImageOutcome(row, slotId, outcome, durationMs),
        );
        if (!updated) return;
        await syncLog(log);
        if ("images" in outcome) {
            await Promise.all(
                outcome.images.map((image) =>
                    registerMediaAsset({
                        kind: "image",
                        storageKey: image.storageKey,
                        url: image.dataUrl,
                        width: image.width,
                        height: image.height,
                        bytes: image.bytes,
                        mimeType: image.mimeType,
                        title: log.title || "生成图片",
                        source: "创作",
                        metadata: { source: "create-page", prompt: log.prompt, recordId: log.id },
                    }).catch((error) => console.error("[assets] register recovered image", error)),
                ),
            );
        }
    }

    async function settlePendingImageLog(log: ImageLog) {
        const signal = pageSignal.current.signal;
        if (signal.aborted || activeImageLogs.current.has(log.id)) return;
        const pendingSlots = log.slots.map((slot, index) => ({
            slot,
            requestId: slot.requestId || log.requestIds?.[index],
            taskId: slot.taskId,
        })).filter((entry) => !entry.slot.error && !log.images.some((image) => image.id === entry.slot.id));
        if (!pendingSlots.length || pendingSlots.every((entry) => !entry.requestId && !entry.taskId)) return;

        activeImageLogs.current.add(log.id);
        startSession(log.sessionId || "");
        try {
            const replayTimeoutMs = (useCiyuanStore.getState().imageReplayTimeoutSeconds || 1800) * 1000;
            const hardDeadline = Math.max(Date.now() + 5 * 60_000, log.createdAt + replayTimeoutMs + 2 * 60_000);
            await Promise.allSettled(
                pendingSlots.map(async (entry) => {
                    if (entry.taskId) {
                        const progressKey = `image:${log.id}:${entry.slot.id}`;
                        const onProgress = (update: TaskProgressUpdate) => useTaskProgressStore.getState().setProgress(progressKey, update);
                        let outcome: ImageOutcome;
                        try {
                            const urls = await resumeCiyuanImageTask(entry.taskId, { signal, onProgress });
                            const prepared = await Promise.all(
                                urls.map((itemUrl, idx) =>
                                    prepareImageResult(idx === 0 ? entry.slot.id : `${entry.slot.id}-${idx + 1}`, itemUrl, log.createdAt, signal),
                                ),
                            );
                            outcome = { images: prepared };
                        } catch (error) {
                            if (signal.aborted) return;
                            outcome = { error: readExecutionError(error, "恢复图片生成结果失败") };
                        } finally {
                            useTaskProgressStore.getState().clearProgress(progressKey);
                        }
                        if (!signal.aborted) await saveRecoveredImageOutcome(log, entry.slot.id, outcome);
                        return;
                    }
                    if (!entry.requestId) return;
                    for (;;) {
                        if (signal.aborted) return;
                        const current = await readImageLog(log.id).catch(() => null);
                        if (!current || current.status !== "pending") return;

                        const row = await fetchCanvasImageResult(entry.requestId).catch(() => null);
                        if (signal.aborted) return;

                        const missingPastGrace = Date.now() - log.createdAt > IMAGE_REPLAY_MISSING_GRACE_MS;
                        const stillWaiting = !row ? !missingPastGrace : row.status === "running";
                        if (!stillWaiting) {
                            let outcome: ImageOutcome;
                            if (row?.status === "completed" && row.assets.length) {
                                try {
                                    const prepared = await Promise.all(
                                        row.assets.map((asset, idx) =>
                                            prepareImageResult(
                                                idx === 0 ? entry.slot.id : `${entry.slot.id}-${idx + 1}`,
                                                new URL(asset.url, window.location.origin).toString(),
                                                log.createdAt,
                                                signal,
                                            ),
                                        ),
                                    );
                                    outcome = { images: prepared };
                                } catch (error) {
                                    if (signal.aborted) return;
                                    outcome = { error: readExecutionError(error, "恢复生成结果失败") };
                                }
                            } else {
                                const message = row?.status === "failed"
                                    ? row.error || "图片生成未完成。"
                                    : !row
                                      ? "未在服务器找到对应生成记录，请求可能未成功发出。"
                                      : "图片生成未完成。";
                                outcome = { error: message };
                            }
                            if (!signal.aborted) {
                                await saveRecoveredImageOutcome(log, entry.slot.id, outcome);
                                await finishImageAttempt(entry.requestId);
                            }
                            return;
                        }

                        if (Date.now() > hardDeadline) {
                            await saveRecoveredImageOutcome(log, entry.slot.id, { error: "页面已重新打开，等待生成结果超时。" });
                            await finishImageAttempt(entry.requestId);
                            return;
                        }

                        await abortableWait(IMAGE_REPLAY_POLL_INTERVAL_MS, signal);
                    }
                }),
            );
        } catch (error) {
            if (!signal.aborted) console.error("[create] resume image log", error);
        } finally {
            activeImageLogs.current.delete(log.id);
            if (!signal.aborted) finishSession(log.sessionId || "");
        }
    }

    async function generateImage(options: LogOptions) {
        const activeConfig = { ...config, ...options.overrides };
        const model = activeConfig.imageModel || activeConfig.model;
        if (getModelConfigIssue(activeConfig, model)) {
            openConfigDialog(true, "builtin:channels", model);
            return;
        }
        const modelName = modelOptionName(model);
        const imageSpec = getCiyuanModel(modelName)?.image;
        if (options.references.length && imageSpec?.supports_edit === false) {
            toast.error("当前模型只支持文字生图。使用参考图时，请选择支持图片编辑的模型。", workbenchMessageOptions.error);
            return;
        }
        const maxCount = imageSpec?.max_count !== undefined ? Math.max(1, Math.min(10, imageSpec.max_count)) : 10;
        const count = Math.max(1, Math.min(maxCount, Number(activeConfig.count) || 1));
        const replayable = imageTransport(modelName) === "openai-image";
        const attempts = replayable ? await Promise.all(Array.from({ length: count }, () => beginImageAttempt("workbench"))) : [];
        const requestIds = attempts.map((attempt) => attempt.id);
        const log = buildImageLog(options.prompt, model, { ...activeConfig, count: String(count) }, options.references, options.sessionId, count, requestIds);
        options.onLog?.(log);
        if (models.tasks) log.tasks = log.slots.map((slot) => ({ taskId: slot.id }));
        await runImageLog(log, async (slotId, requestId, signal, onProgress, onTaskCreated) => {
            const requestOptions = {
                ...(log.tasks ? { taskId: slotId, target: { page: "image" as const, recordId: log.id } } : {}),
                ...(requestId ? { requestId } : {}),
                ...(signal ? { signal } : {}),
                ...(onProgress ? { onProgress } : {}),
                ...(onTaskCreated ? { onTaskCreated } : {}),
            };
            const requestConfig = { ...activeConfig, model, count: "1" };
            const images = log.references.length
                ? await requestEdit(requestConfig, options.prompt, log.references, requestOptions)
                : await requestGeneration(requestConfig, options.prompt, requestOptions);
            return images.map((item) => item.dataUrl).filter(Boolean);
        }, options.onStarted);
    }

    async function pollVideoLog(log: VideoLog, justSubmitted = false, immediate?: VideoGenerationResult) {
        const signal = pageSignal.current.signal;
        if ((!immediate && (signal.aborted || !(log.taskId && models.tasks || log.task))) || activeVideoLogs.current.has(log.id) || savingVideoResults.has(log.id)) return false;
        if (hasUnverifiedVideoTask(log)) return false;
        activeVideoLogs.current.add(log.id);
        startSession(log.sessionId || "");
        let received = false;
        const progressKey = `video:${log.id}`;
        const onProgress = (update: TaskProgressUpdate) => useTaskProgressStore.getState().setProgress(progressKey, update);
        try {
            let delivery: VideoDelivery;
            try {
                const result = immediate ?? (log.taskId
                    ? await waitForLocalVideo(log.taskId, { signal, resume: !justSubmitted, target: { page: "video", recordId: log.id }, onProgress })
                    : await waitForVideoGenerationTask(async () => {
                        await channelWrites.flush();
                        const next = buildVideoConfig({ ...useConfigStore.getState().config, ...log.config }, log.task!.model, log.videoReferences);
                        if (await videoChannelFingerprint(next, log.task!.model, log.generationId) !== log.task!.channelFingerprint) throw new ModelExecutionError("MODEL_VIDEO_CONNECTION_CHANGED");
                        return next;
                    }, log.task!, { signal, onProgress }));
                savingVideoResults.add(log.id);
                received = true;
                delivery = makeVideoDelivery(log, { status: "success", video: await prepareVideoResult(log.generationId, result, log.createdAt) });
            } catch (error) {
                if (signal.aborted && !received) return false;
                const pending = Boolean(log.task && !isVideoTaskFailed(error)) || Boolean(log.taskId && (received || isLocalVideoPending(error)));
                const detail = readExecutionError(error, "视频生成未完成，请检查生成设置后重试。");
                delivery = makeVideoDelivery(log, pending ? { status: "waiting", error: detail } : { status: "failed", error: detail });
            }
            const persisted = await deliverVideo(log, delivery);
            if (!persisted) return false;
            const { change } = delivery;
            if (change.status === "success") {
                await registerMediaAsset({
                    kind: "video", storageKey: change.video.storageKey, url: change.video.url,
                    width: change.video.width, height: change.video.height, bytes: change.video.bytes, mimeType: change.video.mimeType,
                    title: log.title || "生成视频", source: "创作", metadata: { source: "create-page", prompt: log.prompt, recordId: log.id },
                }).catch((error) => console.error("[assets] register generated video", error));
                toast.success("视频已生成", workbenchMessageOptions.success);
            }
            else if (change.status !== "submitted") toast.error(change.error, workbenchMessageOptions.error);
            return true;
        } catch (error) {
            console.error("[create] save video result", error);
            toast.error("视频生成记录未能保存，请重新打开页面查看。", workbenchMessageOptions.error);
            return false;
        } finally {
            useTaskProgressStore.getState().clearProgress(progressKey);
            activeVideoLogs.current.delete(log.id);
            if (received) savingVideoResults.delete(log.id);
            if (!signal.aborted) finishSession(log.sessionId || "");
        }
    }

    async function deliverVideo(log: VideoLog, delivery: VideoDelivery) {
        try {
            const accepted = await saveVideoChange(delivery);
            unconfirmed.current.delete(log.id);
            await syncLog(log);
            return accepted;
        } catch (error) {
            console.error("[create] save video receipt", error);
            unconfirmed.current.set(log.id, delivery);
            records.update(log.id, (current) => current.kind === "video" ? { ...current, error: "视频生成记录尚未确认，请重试保存。" } : current);
            return false;
        }
    }

    async function generateVideo(options: LogOptions) {
        const activeConfig = { ...config, ...options.overrides };
        const model = activeConfig.videoModel || activeConfig.model;
        if (getModelConfigIssue(activeConfig, model)) {
            openConfigDialog(true, "builtin:channels", model);
            return;
        }
        const modelName = modelOptionName(model);
        const spec = getCiyuanModel(modelName)?.video;
        if (!spec || spec.spec_required) {
            toast.error(spec?.spec_required ? `${modelName} 待补充画布规格` : `词元创作未开放该视频模型：${modelName}`, workbenchMessageOptions.error);
            return;
        }
        const videos = options.videos || [];
        const audios = options.audios || [];
        if (!options.prompt.trim() && !spec.prompt_optional) {
            toast.error("请输入视频提示词", workbenchMessageOptions.error);
            return;
        }
        if (spec.requires_all_refs && (!options.references.length || !videos.length || !audios.length)) {
            toast.error("该模型需要同时提供参考图、参考视频和参考音频", workbenchMessageOptions.error);
            return;
        }
        const framesMode = Boolean(spec.frames && activeConfig.videoMode !== "reference");
        if (framesMode && options.references.length !== 2) {
            toast.error("首尾帧模式需要上传 2 张参考图（首帧和尾帧）", workbenchMessageOptions.error);
            return;
        }
        if (framesMode && (videos.length || audios.length)) {
            toast.error("首尾帧模式不支持参考视频或参考音频", workbenchMessageOptions.error);
            return;
        }
        const minImages = spec.min_images ?? 0;
        const minVideos = spec.min_videos ?? (spec.prompt_optional ? 1 : 0);
        if (options.references.length < minImages || videos.length < minVideos) {
            const requirement =
                minImages > 0 && minVideos > 0
                    ? `至少需要 ${minImages} 张参考图和 ${minVideos} 个参考视频`
                    : minVideos > 0
                      ? `至少需要上传 ${minVideos} 个源视频`
                      : `至少需要 ${minImages} 张参考图`;
            toast.error(`${modelName} ${requirement}`, workbenchMessageOptions.error);
            return;
        }
        if (generating.current) return;
        const effectivePrompt = spec.prompt_optional ? "" : options.prompt;
        const requestConfig = buildVideoConfig({ ...activeConfig, size: activeConfig.videoSize }, model, videos);
        const log = buildVideoLog(effectivePrompt, model, requestConfig, options.references, options.sessionId, videos, audios);
        options.onLog?.(log);
        generating.current = true;
        startSession(log.sessionId || "");
        const signal = models.tasks ? pageSignal.current.signal : undefined;
        const taskId = models.tasks ? log.id : undefined;
        log.taskId = taskId;
        records.upsert(log);
        submittingRecords.add(log.id);
        try {
            await storage.videoRecords.setItem(log.id, serializeLog(log));
            notifyCreateSessionsChanged();
            records.upsert(log);
            options.onStarted?.();
            const fingerprint = taskId ? undefined : await videoChannelFingerprint(requestConfig, requestConfig.model, log.generationId);
            let task: VideoGenerationTask;
            try {
                task = await createVideoGenerationTask(requestConfig, effectivePrompt, options.references, { signal, taskId, videos, audios, target: { page: "video", recordId: log.id } });
            } catch (error) {
                if (signal?.aborted) return;
                const pending = models.tasks && isLocalVideoPending(error);
                const detail = readExecutionError(error, "视频生成未完成，请检查生成设置后重试。");
                await deliverVideo(log, makeVideoDelivery(log, pending ? { status: "waiting", error: detail } : { status: "failed", error: detail }));
                toast.error(detail, workbenchMessageOptions.error);
                return;
            }
            if (!taskId && !task.result) {
                const remote = { id: task.id, model: task.model, scriptId: task.scriptId, script: task.script, channelFingerprint: fingerprint! };
                await deliverVideo(log, makeVideoDelivery(log, { status: "submitted", task: remote }));
                log.task = remote;
                records.update(log.id, (current) => current.kind === "video" ? { ...current, task: remote } : current);
            }
            if (!task.result) submittingRecords.delete(log.id);
            await pollVideoLog(log, true, task.result);
        } catch (error) {
            if (!pageSignal.current.signal.aborted) {
                console.error("[create] save video submission", error);
                records.update(log.id, (current) => current.kind === "video" ? { ...current, status: "failed", error: "生成记录尚未确认，请重新生成。" } : current);
                toast.error("视频生成记录未能保存，请重新打开页面查看。", workbenchMessageOptions.error);
            }
        } finally {
            generating.current = false;
            submittingRecords.delete(log.id);
            finishSession(log.sessionId || "");
        }
    }

    async function generateAudio(options: LogOptions) {
        const activeConfig = { ...config, ...options.overrides };
        const model = activeConfig.audioModel || activeConfig.model;
        if (getModelConfigIssue(activeConfig, model)) {
            openConfigDialog(true, "builtin:channels", model);
            return;
        }
        if (generating.current) return;
        const log = buildAudioLog(options.prompt, model, activeConfig, options.sessionId);
        options.onLog?.(log);
        generating.current = true;
        startSession(log.sessionId || "");
        records.upsert(log);
        submittingRecords.add(log.id);
        const signal = pageSignal.current.signal;
        const progressKey = `audio:${log.id}`;
        const onProgress = (update: TaskProgressUpdate) => useTaskProgressStore.getState().setProgress(progressKey, update);
        const onAudioTaskCreated = (taskId: string) => {
            log.taskId = taskId;
            records.update(log.id, (current) => (current.kind === "audio" ? { ...current, taskId } : current));
            void updateGenerationRecord<AudioLog>("audio", log.id, log.generationId, (row) => ({ ...row, taskId })).catch(() => undefined);
        };
        try {
            await storage.audioRecords.setItem(log.id, serializeLog(log));
            notifyCreateSessionsChanged();
            options.onStarted?.();
            const result = await requestAudioGeneration({ ...activeConfig, model }, options.prompt, { signal, onProgress, onAudioTaskCreated });
            const audio = await prepareAudioResult(log.generationId, result);
            await saveAudioChange(log.id, log.generationId, Date.now() - log.createdAt, { status: "success", audio });
            await syncLog(log);
            await registerMediaAsset({
                kind: "audio", storageKey: audio.storageKey, url: audio.url,
                width: audio.width, height: audio.height, bytes: audio.bytes, mimeType: audio.mimeType,
                title: log.title || "生成音频", source: "创作", metadata: { source: "create-page", prompt: log.prompt, recordId: log.id },
            }).catch((error) => console.error("[assets] register generated audio", error));
            if (!signal.aborted) toast.success("音频已生成", workbenchMessageOptions.success);
        } catch (error) {
            if (signal.aborted) return;
            const detail = readExecutionError(error, "音频生成未完成，请检查生成设置后重试。");
            try {
                await saveAudioChange(log.id, log.generationId, Date.now() - log.createdAt, { status: "failed", error: detail });
                await syncLog(log);
            } catch (saveError) {
                console.error("[create] save audio result", saveError);
            }
            toast.error(detail, workbenchMessageOptions.error);
        } finally {
            useTaskProgressStore.getState().clearProgress(progressKey);
            generating.current = false;
            submittingRecords.delete(log.id);
            finishSession(log.sessionId || "");
        }
    }

    async function resumePendingAudioLog(log: AudioLog) {
        const signal = pageSignal.current.signal;
        if (signal.aborted || !log.taskId || activeAudioLogs.current.has(log.id)) return;
        activeAudioLogs.current.add(log.id);
        startSession(log.sessionId || "");
        const progressKey = `audio:${log.id}`;
        const onProgress = (update: TaskProgressUpdate) => useTaskProgressStore.getState().setProgress(progressKey, update);
        try {
            const result = await resumeCiyuanAudioTask(log.taskId, { signal, onProgress });
            const audio = await prepareAudioResult(log.generationId, result);
            await saveAudioChange(log.id, log.generationId, Date.now() - log.createdAt, { status: "success", audio });
            await syncLog(log);
            await registerMediaAsset({
                kind: "audio", storageKey: audio.storageKey, url: audio.url,
                width: audio.width, height: audio.height, bytes: audio.bytes, mimeType: audio.mimeType,
                title: log.title || "生成音频", source: "创作", metadata: { source: "create-page", prompt: log.prompt, recordId: log.id },
            }).catch((error) => console.error("[assets] register recovered audio", error));
            if (!signal.aborted) toast.success("音频已生成", workbenchMessageOptions.success);
        } catch (error) {
            if (signal.aborted) return;
            const detail = readExecutionError(error, "音频生成未完成，请检查生成设置后重试。");
            try {
                await saveAudioChange(log.id, log.generationId, Date.now() - log.createdAt, { status: "failed", error: detail });
                await syncLog(log);
            } catch (saveError) {
                console.error("[create] save recovered audio result", saveError);
            }
            toast.error(detail, workbenchMessageOptions.error);
        } finally {
            useTaskProgressStore.getState().clearProgress(progressKey);
            activeAudioLogs.current.delete(log.id);
            if (!signal.aborted) finishSession(log.sessionId || "");
        }
    }

    async function generateModel3D(options: LogOptions) {
        const activeConfig = { ...config, ...options.overrides };
        const model = activeConfig.model3dModel || activeConfig.model;
        if (getModelConfigIssue(activeConfig, model)) {
            openConfigDialog(true, "builtin:channels", model);
            return;
        }
        if (generating.current) return;
        const modelName = modelOptionName(model);
        const log = buildModel3DLog(options.prompt, model, activeConfig, options.references, options.sessionId, options.views);
        options.onLog?.(log);
        generating.current = true;
        startSession(log.sessionId || "");
        records.upsert(log);
        submittingRecords.add(log.id);
        const signal = pageSignal.current.signal;
        const progressKey = `model3d:${log.id}`;
        const onProgress = (update: TaskProgressUpdate) => useTaskProgressStore.getState().setProgress(progressKey, update);
        const onTaskCreated = (taskId: string) => {
            log.taskId = taskId;
            records.update(log.id, (current) => (current.kind === "model3d" ? { ...current, taskId } : current));
            void updateGenerationRecord<Model3DLog>("model3d", log.id, log.generationId, (row) => ({ ...row, taskId })).catch(() => undefined);
        };
        try {
            await storage.model3dRecords?.setItem(log.id, serializeLog(log));
            notifyCreateSessionsChanged();
            options.onStarted?.();
            const mediaInputs = options.references.map((item) => ({
                storageKey: item.storageKey,
                url: item.url || item.dataUrl,
                mimeType: item.type,
            }));
            const result = await requestCiyuanModel3DGeneration(activeConfig, modelName, mediaInputs, {
                prompt: options.prompt,
                views: options.views,
                signal,
                onProgress,
                onTaskCreated,
            });
            const model3d = await prepareModel3DResult(log.generationId, result);
            await saveModel3DChange(log.id, log.generationId, Date.now() - log.createdAt, { status: "success", model3d });
            await syncLog(log);
            if (!signal.aborted) toast.success("3D 模型已生成", workbenchMessageOptions.success);
        } catch (error) {
            if (signal.aborted) return;
            const detail = readExecutionError(error, "3D 模型生成未完成，请检查生成设置后重试。");
            try {
                await saveModel3DChange(log.id, log.generationId, Date.now() - log.createdAt, { status: "failed", error: detail });
                await syncLog(log);
            } catch (saveError) {
                console.error("[create] save model3d result", saveError);
            }
            toast.error(detail, workbenchMessageOptions.error);
        } finally {
            useTaskProgressStore.getState().clearProgress(progressKey);
            generating.current = false;
            submittingRecords.delete(log.id);
            finishSession(log.sessionId || "");
        }
    }

    async function resumePendingModel3DLog(log: Model3DLog) {
        const signal = pageSignal.current.signal;
        if (signal.aborted || !log.taskId || activeModel3DLogs.current.has(log.id)) return;
        activeModel3DLogs.current.add(log.id);
        startSession(log.sessionId || "");
        const progressKey = `model3d:${log.id}`;
        const onProgress = (update: TaskProgressUpdate) => useTaskProgressStore.getState().setProgress(progressKey, update);
        try {
            const result = await resumeCiyuanModel3DTask(log.taskId, { signal, onProgress });
            const model3d = await prepareModel3DResult(log.generationId, result);
            await saveModel3DChange(log.id, log.generationId, Date.now() - log.createdAt, { status: "success", model3d });
            await syncLog(log);
            if (!signal.aborted) toast.success("3D 模型已生成", workbenchMessageOptions.success);
        } catch (error) {
            if (signal.aborted) return;
            const detail = readExecutionError(error, "3D 模型生成未完成，请检查生成设置后重试。");
            try {
                await saveModel3DChange(log.id, log.generationId, Date.now() - log.createdAt, { status: "failed", error: detail });
                await syncLog(log);
            } catch (saveError) {
                console.error("[create] save recovered model3d result", saveError);
            }
            toast.error(detail, workbenchMessageOptions.error);
        } finally {
            useTaskProgressStore.getState().clearProgress(progressKey);
            activeModel3DLogs.current.delete(log.id);
            if (!signal.aborted) finishSession(log.sessionId || "");
        }
    }

    function resume(log: CreateLog) {
        if (log.status !== "pending" || submittingRecords.has(log.id) || unconfirmed.current.has(log.id)) return;
        if (log.kind === "image") {
            if (log.tasks?.length && models.tasks) {
                void runImageLog(log, undefined);
                return;
            }
            if (log.requestIds?.length || log.slots.some((slot) => Boolean(slot.requestId || slot.taskId))) {
                void settlePendingImageLog(log);
            }
            return;
        }
        if (log.kind === "audio") {
            if (log.taskId) void resumePendingAudioLog(log);
            return;
        }
        if (log.kind === "model3d") {
            if (log.taskId) void resumePendingModel3DLog(log);
            return;
        }
        if (!(log.taskId && models.tasks || log.task)) return;
        void pollVideoLog(log);
    }

    return {
        runningSessions,
        generateImage,
        generateVideo,
        generateAudio,
        generateModel3D,
        resume,
        waitVideoResult(log: VideoLog) { void pollVideoLog(log); },
    };
}

function makeVideoDelivery(log: VideoLog, change: VideoChange): VideoDelivery {
    return { id: log.id, generationId: log.generationId, durationMs: Date.now() - log.createdAt, change };
}

export type CreateGeneration = ReturnType<typeof useCreateGeneration>;
