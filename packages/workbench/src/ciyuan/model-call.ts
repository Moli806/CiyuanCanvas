import { nanoid } from "nanoid";
import type { ModelMediaInput } from "@infinite-canvas/shared/model-http";
import { ModelExecutionError } from "@infinite-canvas/shared/model-http";
import type { AudioModelRequest, ImageModelRequest, ModelExecutionConfig, TextAgentProtocol, TextModelRequest, VideoModelRequest, VideoTaskQuery } from "@infinite-canvas/shared/model-execution";
import { inferMediaRatio, inferMediaScale, inferVideoRatio } from "@workbench/lib/media-size";
import { readMediaBlob, mediaBlobMetadata } from "@workbench/services/file-storage";
import { blobToDataUrl, readImageBlob } from "@workbench/services/image-storage";
import { observeModels } from "@workbench/services/api/models/observe";
import type { ImageTaskHandle, ModelAdapter, ModelRequestOptions, TaskProgressPhase, TaskProgressUpdate, VideoGenerationTaskState, VideoTaskSubmission } from "@workbench/services/api/models/types";
import { clampMusicDuration, normalizeCiyuanAudioFormat, normalizeCiyuanSampleRate, sanitizeCiyuanVoice } from "./audio-spec";
import {
    fetchCanvasImageResult,
    getCiyuanModel,
    getImageMinReferences,
    getModel3DMaxImages,
    getModel3DMinImages,
    imageTransport,
    isImagePromptOptional,
    uploadCanvasAsset,
    usesSourceVideoDuration,
} from "./catalog";
import {
    normalizeModel3DFormat,
    normalizeModel3DQuality,
    normalizeModel3DSmoothness,
    normalizeModel3DTexture,
    validateModel3DViews,
} from "./model3d-spec";
import type { AiConfig } from "@workbench/stores/use-config-store";
import { parseTaskProgress } from "./task-progress-store";
import { beginImageAttempt, finishImageAttempt, resolveAttemptAssets } from "./image-attempts";
import { CiyuanUnauthorizedError, ciyuanSessionFetch, readApiMessage, resolveCiyuanRequestTarget, sessionRequest } from "./session";

const IMAGE_QUALITY_VALUES = ["low", "medium", "high", "xhigh", "max"];
const IMAGE_OUTPUT_FORMAT = "png";
const VIDEO_REFERENCE_MAX_EDGE = 2048;
const VIDEO_REFERENCE_JPEG_QUALITY = 0.85;
const VIDEO_REFERENCE_PASSTHROUGH_BYTES = 1.5 * 1024 * 1024;
const IMAGE_REFERENCE_MAX_EDGE = 2048;
const IMAGE_REFERENCE_PASSTHROUGH_BYTES = 4 * 1024 * 1024;
const IMAGE_REFERENCE_HARD_MAX_BYTES = 8 * 1024 * 1024;
const IMAGE_REFERENCE_JPEG_QUALITY = 0.9;
const UPSCALE_REFERENCE_MAX_EDGE = 4096;
const UPSCALE_REFERENCE_PASSTHROUGH_BYTES = 12 * 1024 * 1024;
const UPSCALE_REFERENCE_HARD_MAX_BYTES = 16 * 1024 * 1024;
const UPSCALE_REFERENCE_JPEG_QUALITY = 0.92;
const ALLOWED_UPLOAD_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "mp4", "webm", "mov", "mp3", "wav", "m4a", "ogg"]);
const UPLOAD_MIME_EXTENSIONS: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/m4a": "m4a",
    "audio/ogg": "ogg",
    "application/ogg": "ogg",
};

type ImageApiResponse = {
    data?: Array<Record<string, unknown>>;
    images?: Array<Record<string, unknown>>;
    results?: Array<Record<string, unknown>>;
    error?: { message?: string } | string;
    code?: number;
    msg?: string;
    message?: string;
};

type ChatCompletionPayload = {
    choices?: Array<{
        delta?: { content?: unknown };
        message?: { content?: unknown };
    }>;
    error?: { message?: string };
    message?: string;
};

function readStatusError(status: number, fallback: string) {
    if (status === 401 || status === 403) return "鉴权失败，请重新登录后重试";
    if (status === 429) return "请求被限流或额度不足，请稍后重试";
    if (status === 404) return "接口地址不存在（404）";
    if (status === 502) return "网关错误（502），接口服务暂时不可用，请稍后重试";
    if (status === 503) return "服务繁忙（503），请稍后重试";
    return status ? `请求失败（HTTP ${status}）` : fallback;
}

async function readErrorResponse(response: Response, fallback: string): Promise<string> {
    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
        const payload = await response.json().catch(() => null);
        const msg = readApiMessage(payload);
        if (msg) return msg;
    } else {
        const text = await response.text().catch(() => "");
        if (text) {
            try {
                const msg = readApiMessage(JSON.parse(text));
                if (msg) return msg;
            } catch {
                if (!/^\s*</.test(text)) return text.slice(0, 200);
            }
        }
    }
    return readStatusError(response.status, fallback);
}

function unwrapPayload<T>(payload: unknown): T {
    if (payload && typeof payload === "object" && "code" in payload) {
        const record = payload as { code?: unknown; data?: unknown };
        const code = record.code;
        if (code !== undefined && code !== null && code !== 200 && code !== "200" && code !== 0 && code !== "0") {
            throw new Error(readApiMessage(payload) || "请求失败");
        }
        if (record.data === undefined || record.data === null) {
            throw new Error(readApiMessage(payload) || "接口没有返回数据");
        }
        return record.data as T;
    }
    return payload as T;
}

async function ciyuanPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const response = await sessionRequest(`/v1${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
    });
    if (response.status === 401 || response.status === 403) throw new CiyuanUnauthorizedError();
    if (!response.ok) throw new Error(await readErrorResponse(response, "请求失败"));
    const payload = await response.json().catch(() => null);
    return unwrapPayload<T>(payload);
}

async function ciyuanGet<T>(path: string, signal?: AbortSignal): Promise<T> {
    const response = await sessionRequest(`/v1${path}`, { method: "GET", signal });
    if (response.status === 401 || response.status === 403) throw new CiyuanUnauthorizedError();
    if (!response.ok) throw new Error(await readErrorResponse(response, "请求失败"));
    const payload = await response.json().catch(() => null);
    return unwrapPayload<T>(payload);
}

async function ciyuanGetBlob(path: string, signal?: AbortSignal): Promise<Blob> {
    const response = await sessionRequest(`/v1${path}`, { method: "GET", signal });
    if (response.status === 401 || response.status === 403) throw new CiyuanUnauthorizedError();
    if (!response.ok) throw new Error(await readErrorResponse(response, "下载生成结果失败"));
    const blob = await response.blob();
    if (blob.type.includes("json")) {
        let message = "下载生成结果失败";
        try {
            message = readApiMessage(JSON.parse(await blob.text())) || message;
        } catch {
            // 非 JSON 错误体保留默认提示。
        }
        throw new Error(message);
    }
    return blob;
}

const TASK_ARTIFACT_PATH_RE = /^\/v1\/tasks\/[^/]+\/artifacts\/[^/]+\/content$/;
const VIDEO_HEAD_TIMEOUT_MS = 1500;
const VIDEO_META_TIMEOUT_MS = 2000;

export function normalizeTaskArtifactUrl(raw: string): string | null {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed) return null;
    const currentOrigin =
        (typeof window !== "undefined" && window.location?.origin) ||
        (typeof globalThis !== "undefined" && typeof (globalThis as { location?: { origin?: string } }).location?.origin === "string"
            ? (globalThis as { location: { origin: string } }).location.origin
            : "");
    const baseOrigin = currentOrigin || "https://ciyuan.local";
    let parsed: URL;
    try {
        parsed = new URL(trimmed, baseOrigin);
    } catch {
        return null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!TASK_ARTIFACT_PATH_RE.test(parsed.pathname)) return null;
    if (!parsed.searchParams.get("access")?.trim()) return null;
    if (currentOrigin) {
        return `${currentOrigin}${parsed.pathname}${parsed.search}`;
    }
    return parsed.href;
}

type DashboardTaskArtifactItem = {
    key?: unknown;
    type?: unknown;
    mime_type?: unknown;
    content_url?: unknown;
};

async function fetchTaskArtifact(taskId: string, expectedType: "video" | "audio" | "model3d", signal?: AbortSignal): Promise<{ url: string; mimeType?: string } | null> {
    const response = await sessionRequest(`/api/task/${encodeURIComponent(taskId)}/artifacts`, {
        method: "GET",
        cache: "no-store",
        signal,
    });
    if (response.status === 401 || response.status === 403) throw new CiyuanUnauthorizedError();
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { artifacts?: DashboardTaskArtifactItem[]; legacy_content_url?: unknown };
    } | null;
    if (!payload?.success || !payload.data) return null;
    const artifacts = Array.isArray(payload.data.artifacts) ? payload.data.artifacts : [];
    for (const item of artifacts) {
        const matches = expectedType === "model3d" ? item?.key === "model3d" || item?.type === "file" : item?.type === expectedType;
        if (!matches) continue;
        const url = normalizeTaskArtifactUrl(typeof item.content_url === "string" ? item.content_url : "");
        if (!url) continue;
        const mimeType = typeof item.mime_type === "string" && item.mime_type.trim() ? item.mime_type.trim() : undefined;
        return { url, mimeType };
    }
    const legacyUrl = normalizeTaskArtifactUrl(typeof payload.data.legacy_content_url === "string" ? payload.data.legacy_content_url : "");
    return legacyUrl ? { url: legacyUrl } : null;
}

function mergeAbortSignals(parent: AbortSignal | undefined, timeoutMs: number) {
    const controller = new AbortController();
    const onParentAbort = () => controller.abort(parent?.reason);
    if (parent) {
        if (parent.aborted) controller.abort(parent.reason);
        else parent.addEventListener("abort", onParentAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(new DOMException("Timeout", "AbortError")), timeoutMs);
    return {
        signal: controller.signal,
        cleanup: () => {
            clearTimeout(timer);
            parent?.removeEventListener("abort", onParentAbort);
        },
    };
}

async function probeVideoHead(url: string, parentSignal?: AbortSignal): Promise<{ bytes?: number; mimeType?: string }> {
    const { signal, cleanup } = mergeAbortSignals(parentSignal, VIDEO_HEAD_TIMEOUT_MS);
    try {
        const response = await fetch(url, { method: "HEAD", credentials: "omit", signal });
        if (!response.ok) return {};
        const lengthRaw = Number(response.headers.get("content-length"));
        const bytes = Number.isInteger(lengthRaw) && lengthRaw > 0 ? lengthRaw : undefined;
        const rawType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        const mimeType = rawType && !rawType.includes("json") && rawType !== "application/octet-stream" ? rawType : undefined;
        return { bytes, mimeType };
    } catch {
        return {};
    } finally {
        cleanup();
    }
}

async function probeVideoDimensions(url: string, parentSignal?: AbortSignal): Promise<{ width?: number; height?: number; durationMs?: number }> {
    if (typeof document === "undefined") return {};
    return new Promise((resolve) => {
        const video = document.createElement("video");
        let settled = false;
        const finish = (meta: { width?: number; height?: number; durationMs?: number } = {}) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            parentSignal?.removeEventListener("abort", onAbort);
            video.onloadedmetadata = video.onerror = null;
            video.removeAttribute("src");
            video.load();
            resolve(meta);
        };
        const onAbort = () => finish();
        const timer = setTimeout(() => finish(), VIDEO_META_TIMEOUT_MS);
        parentSignal?.addEventListener("abort", onAbort, { once: true });
        if (parentSignal?.aborted) {
            finish();
            return;
        }
        video.muted = true;
        video.playsInline = true;
        video.preload = "metadata";
        video.onloadedmetadata = () => {
            const width = video.videoWidth > 0 ? video.videoWidth : undefined;
            const height = video.videoHeight > 0 ? video.videoHeight : undefined;
            const durationMs = Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration * 1000) : undefined;
            finish({ width, height, durationMs });
        };
        video.onerror = () => finish();
        video.src = url;
    });
}

async function probeStreamableVideo(url: string, signal?: AbortSignal): Promise<{ bytes?: number; mimeType?: string; width?: number; height?: number; durationMs?: number }> {
    const [head, dims] = await Promise.all([probeVideoHead(url, signal), probeVideoDimensions(url, signal)]);
    signal?.throwIfAborted();
    return { ...head, ...dims };
}

function delay(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
        }
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener(
            "abort",
            () => {
                clearTimeout(timer);
                reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
        );
    });
}

export type CiyuanTaskStatus = {
    state?: string;
    progress?: number | string;
    error?: string;
    result_url?: string;
    result_urls?: string[];
    official_url?: string;
    official_urls?: string[];
    backup_url?: string;
    backup_urls?: string[];
};

export function countMediaTaskImageOutputs(state?: CiyuanTaskStatus): number {
    if (Array.isArray(state?.backup_urls) && state.backup_urls.length > 1) return state.backup_urls.length;
    if (Array.isArray(state?.official_urls) && state.official_urls.length > 1) return state.official_urls.length;
    if (Array.isArray(state?.result_urls) && state.result_urls.length > 1 && !(state.official_url && state.backup_url)) {
        return state.result_urls.length;
    }
    return 1;
}

async function waitCiyuanTask(taskId: string, signal?: AbortSignal, onProgress?: (update: TaskProgressUpdate) => void, label = "生成"): Promise<CiyuanTaskStatus> {
    const deadline = Date.now() + 20 * 60 * 1000;
    for (;;) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const state = await ciyuanGet<CiyuanTaskStatus>(`/media/status/${encodeURIComponent(taskId)}`, signal);
        if (state.state === "failed") throw new Error(state.error || `${label}失败`);
        if (state.state === "success") {
            onProgress?.({ progress: 100, phase: "downloading" });
            return state;
        }
        const phase: TaskProgressPhase = state.state === "running" ? "running" : "queued";
        onProgress?.({ progress: parseTaskProgress(state.progress), phase });
        if (Date.now() >= deadline) throw new Error(`任务 ${taskId} 等待超时，请勿重复提交`);
        await delay(3000, signal);
    }
}

export function buildAudioGeneratePayload(request: Pick<AudioModelRequest, "call" | "prompt" | "options">) {
    const model = request.call.model;
    const entry = getCiyuanModel(model);
    const spec = entry?.audio;
    if (!entry || !spec || (entry.transport && entry.transport !== "media-task")) {
        throw new Error(`词元创作未开放该音频模型：${model}`);
    }
    const promptText = request.prompt.trim();
    if (!promptText) {
        throw new Error(spec.mode === "music" ? "请填写音乐描述或歌词" : "请填写需要合成的文本内容");
    }
    if (spec.max_prompt && promptText.length > spec.max_prompt) {
        throw new Error(`${model} 提示词最多 ${spec.max_prompt} 字`);
    }
    const params: Record<string, unknown> = {};
    if (spec.mode === "music") {
        params.duration = clampMusicDuration(request.options?.duration, spec);
    } else {
        const voiceId = sanitizeCiyuanVoice(request.options?.voice, model);
        if (voiceId) {
            params.voice_id = voiceId;
        }
        if (spec.supports_format) {
            params.output_format = normalizeCiyuanAudioFormat(request.options?.format, spec);
            params.sample_rate = normalizeCiyuanSampleRate(request.options?.sampleRate, spec);
        }
    }
    return { model, prompt: promptText, params };
}

export function buildModel3DGeneratePayload(options: {
    model: string;
    images: string[];
    prompt?: string;
    quality?: string;
    smoothness?: string;
    texture?: string;
    outputFormat?: string;
    views?: string[];
}) {
    const model = options.model.trim();
    const entry = getCiyuanModel(model);
    const spec = entry?.model3d;
    if (!entry || !spec || (entry.transport && entry.transport !== "media-task")) {
        throw new Error(`词元创作未开放该 3D 模型：${model}`);
    }
    const minImages = getModel3DMinImages(model, spec);
    const maxImages = getModel3DMaxImages(model, spec);
    if (options.images.length < minImages || options.images.length > maxImages) {
        throw new Error(`${model} 需上传 ${minImages}–${maxImages} 张图片`);
    }
    const cleanPrompt = (options.prompt || "").trim();
    if (options.images.length === 0) {
        if (!cleanPrompt) {
            throw new Error(`${model} 未上传参考图时，请先输入描述提示词`);
        }
        if (spec.max_prompt && cleanPrompt.length > spec.max_prompt) {
            throw new Error(`${model} 提示词最多 ${spec.max_prompt} 字`);
        }
    }
    const viewCheck = spec.views && spec.views.length === 0 ? {} : validateModel3DViews(options.views, options.images.length, spec.views);
    if (viewCheck.error) {
        throw new Error(viewCheck.error);
    }
    const smoothness = normalizeModel3DSmoothness(options.smoothness, spec);
    const params: Record<string, unknown> = {
        images: options.images,
        quality: normalizeModel3DQuality(options.quality, spec),
        ...(smoothness ? { smoothness } : {}),
        texture: normalizeModel3DTexture(options.texture, spec),
        output_format: normalizeModel3DFormat(options.outputFormat, spec),
    };
    if (viewCheck.normalized) {
        params.views = viewCheck.normalized;
    }
    return {
        model,
        ...(options.images.length === 0 && cleanPrompt ? { prompt: cleanPrompt } : {}),
        params,
    };
}

async function fetchMediaTaskModel3D(taskId: string, signal?: AbortSignal, onProgress?: (update: TaskProgressUpdate) => void): Promise<Blob | string> {
    await waitCiyuanTask(taskId, signal, onProgress, "3D 模型生成");
    const artifact = await fetchTaskArtifact(taskId, "model3d", signal).catch((error) => {
        if (error instanceof CiyuanUnauthorizedError || signal?.aborted) throw error;
        return null;
    });
    if (artifact) return artifact.url;
    return await ciyuanGetBlob(`/tasks/${encodeURIComponent(taskId)}/artifacts/model3d/content`, signal);
}

/** 刷新或重开页面后接续已提交到后端的 3D 模型异步任务。 */
export async function resumeCiyuanModel3DTask(taskId: string, options?: { signal?: AbortSignal; onProgress?: (update: TaskProgressUpdate) => void }): Promise<Blob | string> {
    return fetchMediaTaskModel3D(taskId, options?.signal, options?.onProgress);
}

export async function requestCiyuanModel3DGeneration(
    config: Pick<AiConfig, "model3dQuality" | "model3dSmoothness" | "model3dTexture" | "model3dFormat">,
    modelName: string,
    images: ModelMediaInput[],
    options?: { prompt?: string; views?: string[]; signal?: AbortSignal; onProgress?: (update: TaskProgressUpdate) => void; onTaskCreated?: (taskId: string) => void },
): Promise<Blob | string> {
    const signal = options?.signal;
    const entry = getCiyuanModel(modelName);
    const spec = entry?.model3d;
    const minImages = getModel3DMinImages(modelName, spec);
    const maxImages = getModel3DMaxImages(modelName, spec);
    if (images.length < minImages || images.length > maxImages) {
        throw new Error(`${modelName} 需上传 ${minImages}–${maxImages} 张图片`);
    }
    if (images.length === 0 && !(options?.prompt || "").trim()) {
        throw new Error(`${modelName} 未上传参考图时，请先输入描述提示词`);
    }
    const viewCheck = spec?.views && spec.views.length === 0 ? {} : validateModel3DViews(options?.views, images.length, spec?.views);
    if (viewCheck.error) {
        throw new Error(viewCheck.error);
    }
    const uploadedImages = images.length > 0 ? await Promise.all(images.map((item) => uploadVideoRefImage(item, signal))) : [];
    const payload = buildModel3DGeneratePayload({
        model: modelName,
        images: uploadedImages,
        prompt: options?.prompt,
        quality: config.model3dQuality,
        smoothness: config.model3dSmoothness,
        texture: config.model3dTexture,
        outputFormat: config.model3dFormat,
        views: options?.views,
    });
    const created = await ciyuanPost<{ task_id?: string | number }>("/media/generate", payload, signal);
    if (!created?.task_id) throw new Error("3D 模型接口没有返回任务 ID");
    const taskId = String(created.task_id);
    options?.onTaskCreated?.(taskId);
    return fetchMediaTaskModel3D(taskId, signal, options?.onProgress);
}

function bananaRatio(sizeInput: string) {
    const ratio = inferMediaRatio(sizeInput, "1:1");
    if (ratio === "auto") return "1:1";
    if (ratio === "21:9") return "16:9";
    if (ratio === "9:21") return "9:16";
    return ratio;
}

function bananaSize(sizeInput: string, resolution?: string) {
    const scale = resolution ? resolution.trim().toLowerCase() : inferMediaScale(sizeInput);
    if (scale === "1k") return "1K";
    if (scale === "2k") return "2K";
    if (scale === "4k") return "4K";
    if (scale === "8k") return "8K";
    return undefined;
}

function normalizeQuality(quality: string | undefined) {
    const value = (quality || "").trim().toLowerCase();
    return IMAGE_QUALITY_VALUES.includes(value) ? value : undefined;
}

function normalizeBackground(background: string | undefined) {
    return background?.trim().toLowerCase() === "transparent" ? "transparent" : undefined;
}

function openAIImageParams(model: string, options: ImageModelRequest["options"], count: number) {
    const spec = getCiyuanModel(model)?.image;
    const params: Record<string, string | number> = {};
    if (!spec || (spec.max_count ?? 1) > 1) params.n = Math.min(count, spec?.max_count ?? count);
    const quality = normalizeQuality(options.quality);
    if (quality && (!spec || spec.qualities?.includes(quality))) params.quality = quality;
    if ((!spec || spec.ratios?.length || spec.resolutions?.length) && options.size) {
        params.size = options.size;
    }
    const background = normalizeBackground(options.background);
    if (background && (!spec || spec.supports_background)) params.background = background;
    if (/^gpt-image-2\.[56]-(flare|sunburst)$/.test(model) || model === "grok-imagine-image-2.0") {
        params.output_format = IMAGE_OUTPUT_FORMAT;
        if (model === "grok-imagine-image-2.0") params.response_format = "b64_json";
    }
    return params;
}

function parseImagePayload(payload: ImageApiResponse): string[] {
    if (typeof payload.code === "number" && payload.code !== 0) {
        throw new Error(readApiMessage(payload) || "请求失败");
    }
    const list = payload.data || payload.images || payload.results || [];
    const urls = list
        .map((item) => {
            if (typeof item.b64_json === "string" && item.b64_json) return `data:image/png;base64,${item.b64_json}`;
            if (typeof item.url === "string" && item.url) return item.url;
            return null;
        })
        .filter((value): value is string => Boolean(value));
    if (!urls.length) {
        const rawKeys = Object.keys(payload).filter((k) => k !== "code" && k !== "msg" && k !== "error" && k !== "message");
        throw new Error(rawKeys.length ? `接口返回了未知格式的数据（字段：${rawKeys.join(", ")}）` : "接口没有返回图片，请检查提示词是否触发安全审核或模型是否支持该操作");
    }
    return urls;
}

async function fetchMediaTaskImages(taskId: string, signal?: AbortSignal, onProgress?: (update: TaskProgressUpdate) => void): Promise<string[]> {
    const taskState = await waitCiyuanTask(taskId, signal, onProgress, "图片生成");
    const outputCount = countMediaTaskImageOutputs(taskState);
    const blobs = await Promise.all(
        Array.from({ length: outputCount }, (_, outputIndex) =>
            ciyuanGetBlob(`/tasks/${encodeURIComponent(taskId)}/artifacts/image/content${outputIndex > 0 ? `?index=${outputIndex}` : ""}`, signal),
        ),
    );
    const results: string[] = [];
    for (const blob of blobs) {
        results.push(await blobToDataUrl(blob));
    }
    return results;
}

/** 刷新或重开页面后接续已提交到后端的异步图片任务（支持多图如 Midjourney-V8.2 4 图包）。 */
export async function resumeCiyuanImageTask(taskId: string, options?: { signal?: AbortSignal; onProgress?: (update: TaskProgressUpdate) => void }): Promise<string[]> {
    return fetchMediaTaskImages(taskId, options?.signal, options?.onProgress);
}

async function generateMediaTaskImages(request: ImageModelRequest, signal?: AbortSignal, onProgress?: (update: TaskProgressUpdate) => void, onTaskCreated?: (handle: ImageTaskHandle) => void): Promise<string[]> {
    const model = request.call.model;
    const count = Math.max(1, Math.min(15, Math.floor(Math.abs(Number(request.options.count)) || 1)));
    const isBanana = model === "banana-2.1" || model === "banana-3";
    if (isBanana && request.images.length > 14) {
        throw new Error(`${model} 最多支持 14 张参考图`);
    }
    const spec = getCiyuanModel(model)?.image;
    const minImages = getImageMinReferences(model, spec);
    if (minImages > 0 && request.images.length < minImages) {
        throw new Error(`${model} 至少需要上传 ${minImages} 张图片`);
    }
    const promptText = isImagePromptOptional(model, spec) ? "" : request.prompt;
    const isUpscale = model.trim() === "图片超清";
    const refs = await Promise.all(request.images.map((image) => imageToCompressedDataUrl(image, { signal, upscale: isUpscale })));
    const sizeInput = request.options.size || request.options.ratio || "1:1";
    const selectedRatio = inferMediaRatio(request.options.ratio || sizeInput, "1:1");
    const scale = request.options.resolution ? request.options.resolution.trim().toLowerCase() : inferMediaScale(sizeInput);
    const ratio = isBanana ? bananaRatio(sizeInput) : spec?.ratios?.find((item) => item === selectedRatio);
    const imageSize = isBanana ? bananaSize(sizeInput, request.options.resolution) : spec?.resolutions?.find((item) => item === scale && item !== "auto")?.toUpperCase();
    const results: string[] = [];

    for (let index = 0; index < count; index += 1) {
        const params: Record<string, unknown> = {};
        if (ratio) params.aspect_ratio = ratio;
        if (imageSize) params.image_size = imageSize;
        if (refs.length) params.images = refs;
        const body = Object.keys(params).length ? { model, prompt: promptText, params } : { model, prompt: promptText };
        const created = await ciyuanPost<{ task_id?: string | number }>("/media/generate", body, signal);
        if (!created?.task_id) throw new Error("图片接口没有返回任务 ID");
        const taskId = String(created.task_id);
        onTaskCreated?.({ kind: "media-task", taskId });
        results.push(...(await fetchMediaTaskImages(taskId, signal, onProgress)));
    }
    return results;
}

async function generateOpenAIImages(request: ImageModelRequest, options?: ModelRequestOptions): Promise<string[]> {
    const model = request.call.model;
    const count = Math.max(1, Math.min(15, Math.floor(Math.abs(Number(request.options.count)) || 1)));
    const params = openAIImageParams(model, request.options, count);
    const ownAttempt = options?.requestId ? null : await beginImageAttempt(options?.onTaskCreated ? "workbench" : "auto");
    const requestId = options?.requestId || ownAttempt!.id;
    const signal = options?.signal;
    options?.onTaskCreated?.({ kind: "image-request", requestId });

    let response: Response;
    if (request.images.length) {
        const formData = new FormData();
        formData.set("model", model);
        formData.set("prompt", request.prompt);
        for (const [key, value] of Object.entries(params)) formData.set(key, String(value));
        const files = await Promise.all(request.images.map(async (image, idx) => {
            const original = await readImageBlob(image.storageKey, image.url, { signal });
            const { blob } = await shrinkImageReferenceBlob(original, { signal });
            const mime = cleanUploadMime(blob.type) || "image/png";
            const ext = UPLOAD_MIME_EXTENSIONS[mime] || mime.split("/")[1] || "png";
            return new File([blob], `ref-${idx + 1}.${ext === "jpeg" ? "jpg" : ext}`, { type: mime });
        }));
        const field = files.length > 1 ? "image[]" : "image";
        for (const file of files) formData.append(field, file);
        response = await sessionRequest("/v1/images/edits", {
            method: "POST",
            headers: { "X-Ciyuan-Request-Id": requestId },
            body: formData,
            signal,
        });
    } else {
        response = await sessionRequest("/v1/images/generations", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Ciyuan-Request-Id": requestId },
            body: JSON.stringify({ model, prompt: request.prompt, ...params }),
            signal,
        });
    }

    if (response.status === 401 || response.status === 403) {
        if (ownAttempt) await finishImageAttempt(ownAttempt.id);
        throw new CiyuanUnauthorizedError();
    }
    if (!response.ok) {
        const message = await readErrorResponse(response, "请求失败");
        // 502/504 网关超时时服务端可能仍在收尾，保留 ownAttempt 供后续恢复；明确业务错误直接清理。
        if (ownAttempt && response.status < 500) {
            await finishImageAttempt(ownAttempt.id);
        }
        throw new Error(message);
    }
    const payload = (await response.json().catch(() => null)) as ImageApiResponse | null;
    if (!payload) {
        if (ownAttempt) await finishImageAttempt(ownAttempt.id);
        throw new Error("接口没有返回图片");
    }
    const urls = parseImagePayload(payload);
    if (ownAttempt) {
        const assets = await resolveAttemptAssets(ownAttempt.id, urls.length);
        await finishImageAttempt(ownAttempt.id);
        if (assets.length) {
            return urls.map((url, index) => assets[index] || url);
        }
    }
    return urls;
}

/** 刷新或重开页面后轮询此前发出的同步生图请求结果，已落库则返回站内完整图片 URL 列表。 */
export async function resumeCiyuanImageRequest(requestId: string, options?: { signal?: AbortSignal }): Promise<string[]> {
    const deadline = Date.now() + 10 * 60 * 1000;
    let missingCount = 0;
    for (;;) {
        options?.signal?.throwIfAborted();
        const result = await fetchCanvasImageResult(requestId).catch(() => null);
        if (result?.status === "completed" && result.assets.length > 0) {
            await finishImageAttempt(requestId);
            return result.assets.map((asset) => new URL(asset.url, globalThis.location.origin).toString());
        }
        if (result?.status === "failed") {
            await finishImageAttempt(requestId);
            throw new Error(result.error || "图片生成失败");
        }
        if (!result) {
            missingCount += 1;
            if (missingCount >= 6) {
                throw new Error("页面刷新后生成已中断，请重新生成。");
            }
        } else {
            missingCount = 0;
        }
        if (Date.now() >= deadline) {
            throw new Error("等待图片结果超时，请稍后刷新或重新生成。");
        }
        await delay(2500, options?.signal);
    }
}

function cleanUploadMime(mime?: string) {
    return (mime || "").split(";")[0].trim().toLowerCase();
}

function resolveUploadFileName(rawName: string | undefined, mimeType: string | undefined, fallbackName: string): string {
    const cleanedName = (rawName || "").split(/[\\/]/).pop()?.trim() || "";
    const extMatch = cleanedName.match(/^(.*)\.([a-zA-Z0-9]+)$/);
    const existingExt = extMatch?.[2]?.toLowerCase() || "";
    if (existingExt && ALLOWED_UPLOAD_EXTENSIONS.has(existingExt)) {
        const normalizedExt = existingExt === "jpeg" ? "jpg" : existingExt;
        const stem = extMatch?.[1]?.trim() || fallbackName.replace(/\.[^.]+$/, "") || "ref";
        return `${stem}.${normalizedExt}`;
    }
    const inferredExt = UPLOAD_MIME_EXTENSIONS[cleanUploadMime(mimeType)];
    if (inferredExt) {
        const stem = (extMatch ? extMatch[1] : cleanedName).trim() || fallbackName.replace(/\.[^.]+$/, "") || "ref";
        return `${stem}.${inferredExt}`;
    }
    return fallbackName;
}

function replaceFileExtension(fileName: string, nextExt: string): string {
    const stem = fileName.replace(/\.[^.]+$/, "").trim() || "ref";
    return `${stem}.${nextExt}`;
}

function hasTransparentPixel(pixels: Uint8ClampedArray) {
    for (let index = 3; index < pixels.length; index += 4) {
        if (pixels[index] !== 255) return true;
    }
    return false;
}

type ShrinkReferenceImageOptions = {
    maxEdge: number;
    passthroughBytes: number;
    hardMaxBytes?: number;
    jpegQuality: number;
    skipWebp?: boolean;
    checkDimensionsWhenSmall?: boolean;
};

/** 通用参考图压缩缩放：超出体积或最长边阈值时等比缩放，有透明通道保留 PNG 否则 JPEG。 */
export async function shrinkReferenceImageBlob(
    original: Blob,
    options: ShrinkReferenceImageOptions,
    signal?: AbortSignal,
): Promise<{ blob: Blob; name: string }> {
    signal?.throwIfAborted();
    const mime = cleanUploadMime(original.type);
    const fallbackFileName = resolveUploadFileName(undefined, mime, "ref.png");
    if (
        mime === "image/gif"
        || (options.skipWebp && mime === "image/webp")
        || typeof createImageBitmap !== "function"
        || typeof document === "undefined"
    ) {
        return { blob: original, name: fallbackFileName };
    }
    if (!options.checkDimensionsWhenSmall && original.size <= options.passthroughBytes) {
        return { blob: original, name: fallbackFileName };
    }
    let bitmap: ImageBitmap | null = null;
    try {
        bitmap = await createImageBitmap(original);
        signal?.throwIfAborted();
        const longestEdge = Math.max(bitmap.width, bitmap.height);
        const needsResize = longestEdge > options.maxEdge;
        const needsCompress = original.size > options.passthroughBytes;
        if (!needsResize && !needsCompress) {
            return { blob: original, name: fallbackFileName };
        }
        const encode = async (targetEdge: number, forceJpeg: boolean): Promise<{ blob: Blob | null; ext: "png" | "jpg" }> => {
            if (!bitmap) return { blob: null, ext: "png" };
            const scale = Math.min(1, targetEdge / longestEdge);
            const width = Math.max(1, Math.round(bitmap.width * scale));
            const height = Math.max(1, Math.round(bitmap.height * scale));
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext("2d");
            if (!context) return { blob: null, ext: "png" };
            if (forceJpeg) {
                context.fillStyle = "#ffffff";
                context.fillRect(0, 0, width, height);
            }
            context.drawImage(bitmap, 0, 0, width, height);
            const transparent = !forceJpeg && hasTransparentPixel(context.getImageData(0, 0, width, height).data);
            const outType = transparent ? "image/png" : "image/jpeg";
            const outQuality = forceJpeg ? Math.min(options.jpegQuality, 0.85) : options.jpegQuality;
            const encoded = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, outType, outQuality));
            signal?.throwIfAborted();
            return { blob: encoded, ext: transparent ? "png" : "jpg" };
        };

        let result = await encode(options.maxEdge, false);
        if (options.hardMaxBytes && result.blob && result.blob.size > options.hardMaxBytes) {
            const fallbackEdge = Math.min(1536, Math.round(options.maxEdge * 0.75));
            const smaller = await encode(fallbackEdge, false);
            if (smaller.blob && smaller.blob.size < result.blob.size) {
                result = smaller;
            }
            if (result.blob && result.blob.size > options.hardMaxBytes) {
                const jpegFallback = await encode(fallbackEdge, true);
                if (jpegFallback.blob && jpegFallback.blob.size < result.blob.size) {
                    result = jpegFallback;
                }
            }
        }

        const encoded = result.blob;
        if (!encoded) return { blob: original, name: fallbackFileName };
        if (!needsResize && encoded.size >= original.size && (!options.hardMaxBytes || original.size <= options.hardMaxBytes)) {
            return { blob: original, name: fallbackFileName };
        }
        return { blob: encoded, name: replaceFileExtension(fallbackFileName, result.ext) };
    } catch (error) {
        if (signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) throw error;
        return { blob: original, name: fallbackFileName };
    } finally {
        bitmap?.close();
    }
}

/** 超过 1.5MB 时把视频参考图缩到最长边 2048px，跳过 GIF/WebP 动图，有透明通道用 PNG，否则 JPEG q85。 */
async function shrinkVideoReferenceBlob(original: Blob, signal?: AbortSignal): Promise<{ blob: Blob; name: string }> {
    return shrinkReferenceImageBlob(original, {
        maxEdge: VIDEO_REFERENCE_MAX_EDGE,
        passthroughBytes: VIDEO_REFERENCE_PASSTHROUGH_BYTES,
        jpegQuality: VIDEO_REFERENCE_JPEG_QUALITY,
        skipWebp: true,
        checkDimensionsWhenSmall: false,
    }, signal);
}

/** 对生图/多模态参考图按阈值等比压缩缩放；图片超清放宽至 4096px / 12MB 以尽量保留原图。 */
export async function shrinkImageReferenceBlob(
    original: Blob,
    options?: { signal?: AbortSignal; upscale?: boolean },
): Promise<{ blob: Blob; name: string }> {
    const upscale = Boolean(options?.upscale);
    return shrinkReferenceImageBlob(original, {
        maxEdge: upscale ? UPSCALE_REFERENCE_MAX_EDGE : IMAGE_REFERENCE_MAX_EDGE,
        passthroughBytes: upscale ? UPSCALE_REFERENCE_PASSTHROUGH_BYTES : IMAGE_REFERENCE_PASSTHROUGH_BYTES,
        hardMaxBytes: upscale ? UPSCALE_REFERENCE_HARD_MAX_BYTES : IMAGE_REFERENCE_HARD_MAX_BYTES,
        jpegQuality: upscale ? UPSCALE_REFERENCE_JPEG_QUALITY : IMAGE_REFERENCE_JPEG_QUALITY,
        skipWebp: false,
        checkDimensionsWhenSmall: true,
    }, options?.signal);
}

function decodeDataUrlBlob(dataUrl: string): Blob | null {
    const match = dataUrl.match(/^data:([^;,]*)(;base64)?,(.*)$/is);
    if (!match) return null;
    const mime = cleanUploadMime(match[1]) || "image/png";
    const isBase64 = Boolean(match[2]);
    const payload = match[3] || "";
    try {
        if (isBase64) {
            const binary = atob(payload);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
            return new Blob([bytes], { type: mime });
        }
        return new Blob([decodeURIComponent(payload)], { type: mime });
    } catch {
        return null;
    }
}

async function imageToCompressedDataUrl(
    image: { url?: string; dataUrl?: string; storageKey?: string },
    options?: { signal?: AbortSignal; upscale?: boolean },
): Promise<string> {
    const signal = options?.signal;
    signal?.throwIfAborted();
    const rawUrl = image.dataUrl || image.url;
    let original: Blob;
    if (!image.storageKey && rawUrl?.startsWith("data:")) {
        const decoded = decodeDataUrlBlob(rawUrl);
        if (!decoded) return rawUrl;
        original = decoded;
    } else {
        original = await readImageBlob(image.storageKey, rawUrl, { signal });
    }
    const { blob } = await shrinkImageReferenceBlob(original, options);
    if (blob === original && !image.storageKey && rawUrl?.startsWith("data:")) {
        return rawUrl;
    }
    const dataUrl = await blobToDataUrl(blob);
    signal?.throwIfAborted();
    return dataUrl;
}

async function uploadVideoRefImage(media: ModelMediaInput, signal?: AbortSignal) {
    const original = await readImageBlob(media.storageKey, media.url, { signal });
    const { blob, name } = await shrinkVideoReferenceBlob(original, signal);
    return uploadCanvasAsset(blob, name, signal, "upload");
}

async function uploadVideoRefMedia(media: ModelMediaInput, fallbackName: string, signal?: AbortSignal) {
    const blob = await readMediaBlob(media.storageKey, media.url, { signal });
    const name = resolveUploadFileName(undefined, blob.type, fallbackName);
    const [url, meta] = await Promise.all([
        uploadCanvasAsset(blob, name, signal, "upload"),
        mediaBlobMetadata(blob, signal).catch(() => ({} as { durationMs?: number })),
    ]);
    return { url, durationMs: meta.durationMs };
}

function normalizeVideoResolution(value: string) {
    const raw = String(value || "").trim().toLowerCase();
    if (raw === "low") return "480p";
    if (raw === "auto" || raw === "high" || raw === "medium") return "720p";
    const number = raw.replace(/p$/i, "");
    if (/^\d+k$/.test(number)) return number;
    return /^\d+$/.test(number) ? `${number}p` : "720p";
}

function chatContentText(content: unknown): string {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
        return content.map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : "")).join("");
    }
    return "";
}

async function fetchMediaTaskAudio(taskId: string, signal?: AbortSignal, onProgress?: (update: TaskProgressUpdate) => void): Promise<Blob | string> {
    await waitCiyuanTask(taskId, signal, onProgress, "音频生成");
    const artifact = await fetchTaskArtifact(taskId, "audio", signal).catch((error) => {
        if (error instanceof CiyuanUnauthorizedError || signal?.aborted) throw error;
        return null;
    });
    if (artifact) return artifact.url;
    return await ciyuanGetBlob(`/tasks/${encodeURIComponent(taskId)}/artifacts/audio/content`, signal);
}

/** 刷新或重开页面后接续已提交到后端的音频异步任务。 */
export async function resumeCiyuanAudioTask(taskId: string, options?: { signal?: AbortSignal; onProgress?: (update: TaskProgressUpdate) => void }): Promise<Blob | string> {
    return fetchMediaTaskAudio(taskId, options?.signal, options?.onProgress);
}

function chatCompletionText(payload: ChatCompletionPayload | null) {
    return chatContentText(payload?.choices?.[0]?.message?.content);
}

export function createCiyuanModels(): ModelAdapter {
    return observeModels({
        async fetchText(_config: ModelExecutionConfig, _protocol: TextAgentProtocol, url: string, init?: RequestInit) {
            const { href, sameOrigin } = resolveCiyuanRequestTarget(url);
            if (!sameOrigin) throw new Error("词元文本请求仅支持站内接口");
            const parsed = new URL(href);
            const target = /\/chat\/completions$/i.test(parsed.pathname) ? `${parsed.origin}/pg/chat/completions` : href;
            try {
                return await ciyuanSessionFetch(target, init);
            } catch (error) {
                if (init?.signal?.aborted) throw error;
                throw new Error("TEXT_NETWORK_FAILED", { cause: error });
            }
        },

        async generateImages(request: ImageModelRequest, options?: ModelRequestOptions): Promise<string[]> {
            const model = request.call.model;
            if (request.images.length && getCiyuanModel(model)?.image?.supports_edit === false) {
                throw new Error("该模型不支持参考图编辑");
            }
            if (imageTransport(model) === "media-task") {
                return generateMediaTaskImages(request, options?.signal, options?.onProgress, options?.onTaskCreated);
            }
            return generateOpenAIImages(request, options);
        },

        async generateText(request: TextModelRequest, options): Promise<string> {
            const signal = options.signal;
            const resolvedMessages = await Promise.all(request.messages.map(async (message) => {
                if (typeof message.content === "string") return message;
                const parts = await Promise.all(message.content.map(async (part) => {
                    if (part.type !== "image_url") return part;
                    const dataUrl = await imageToCompressedDataUrl(part.image_url, { signal });
                    return { type: "image_url" as const, image_url: { url: dataUrl } };
                }));
                return { ...message, content: parts };
            }));

            const response = await ciyuanSessionFetch("/pg/chat/completions", {
                method: "POST",
                headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
                body: JSON.stringify({ model: request.call.model, messages: resolvedMessages, stream: true }),
                signal,
            });
            if (response.status === 401 || response.status === 403) throw new CiyuanUnauthorizedError();
            if (!response.ok) throw new Error(await readErrorResponse(response, "文本请求失败"));

            const contentType = response.headers.get("content-type") || "";
            if (contentType.includes("application/json")) {
                const payload = (await response.json().catch(() => null)) as ChatCompletionPayload | null;
                const text = chatCompletionText(payload);
                if (text) options.onEvent({ type: "text", text });
                return text;
            }

            let buffer = "";
            let content = "";
            let sawDelta = false;
            const consume = (block: string) => {
                for (const line of block.split(/\r?\n/)) {
                    if (!line.startsWith("data:")) continue;
                    const data = line.slice(5).trim();
                    if (!data || data === "[DONE]") continue;
                    let payload: ChatCompletionPayload;
                    try {
                        payload = JSON.parse(data) as ChatCompletionPayload;
                    } catch {
                        continue;
                    }
                    const deltaText = chatContentText(payload.choices?.[0]?.delta?.content);
                    if (deltaText) {
                        sawDelta = true;
                        content += deltaText;
                        options.onEvent({ type: "text", text: content });
                        continue;
                    }
                    if (sawDelta) continue;
                    const messageText = chatContentText(payload.choices?.[0]?.message?.content);
                    if (messageText) {
                        content = messageText.startsWith(content) ? messageText : content + messageText;
                        options.onEvent({ type: "text", text: content });
                    }
                }
            };

            let rawFallback = "";
            if (response.body && typeof response.body.getReader === "function") {
                const reader = response.body.getReader();
                const decoder = new TextDecoder();
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });
                    const blocks = buffer.split(/\r?\n\r?\n/);
                    buffer = blocks.pop() || "";
                    blocks.forEach(consume);
                }
                buffer += decoder.decode();
                rawFallback = buffer;
            } else {
                buffer = await response.text();
                rawFallback = buffer;
                const blocks = buffer.split(/\r?\n\r?\n/);
                buffer = blocks.pop() || "";
                blocks.forEach(consume);
            }
            if (buffer.trim()) consume(buffer);
            if (!content && rawFallback) {
                try {
                    const fallback = chatCompletionText(JSON.parse(rawFallback) as ChatCompletionPayload);
                    if (fallback) {
                        content = fallback;
                        options.onEvent({ type: "text", text: content });
                    }
                } catch {
                    // 非 JSON 兜底体忽略。
                }
            }
            return content;
        },

        async generateAudio(request: AudioModelRequest, options?: ModelRequestOptions): Promise<Blob | string> {
            const signal = options?.signal;
            const payload = buildAudioGeneratePayload(request);
            const created = await ciyuanPost<{ task_id?: string | number }>("/media/generate", payload, signal);
            if (!created?.task_id) throw new Error("音频接口没有返回任务 ID");
            const taskId = String(created.task_id);
            options?.onAudioTaskCreated?.(taskId);
            return fetchMediaTaskAudio(taskId, signal, options?.onProgress);
        },

        async createVideoTask(request: VideoModelRequest, options?: ModelRequestOptions): Promise<VideoTaskSubmission> {
            const signal = options?.signal;
            const model = request.call.model;
            const entry = getCiyuanModel(model);
            const spec = entry?.video;
            if (!spec || (entry.transport && entry.transport !== "media-task")) {
                throw new Error(`词元创作未开放该视频模型：${model}`);
            }
            if (spec.spec_required) throw new Error(`${model} 待补充画布规格`);

            const references = request.images;
            const videos = request.videos || [];
            const audios = request.audios || [];
            if (references.length < (spec.min_images ?? 0)) throw new Error(`${model} 至少需要 ${spec.min_images} 张参考图`);
            const minVideos = spec.min_videos ?? (usesSourceVideoDuration(spec) ? 1 : 0);
            if (videos.length < minVideos) throw new Error(`${model} 至少需要 ${minVideos} 个参考视频`);
            if (references.length > spec.max_images) throw new Error(`${model} 最多支持 ${spec.max_images} 张参考图`);
            if (videos.length > spec.max_videos) throw new Error(`${model} 最多支持 ${spec.max_videos} 个参考视频`);
            if (audios.length > spec.max_audios) throw new Error(`${model} 最多支持 ${spec.max_audios} 个参考音乐`);

            if (spec.prompt_only) {
                if (!request.prompt.trim()) throw new Error("请输入视频提示词");
                const created = await ciyuanPost<{ task_id?: string | number }>("/media/generate", { model, prompt: request.prompt }, signal);
                if (!created?.task_id) throw new Error("视频接口没有返回任务 ID");
                return { id: String(created.task_id) };
            }

            if (spec.max_total_refs && references.length + videos.length + audios.length > spec.max_total_refs) {
                throw new Error(`${model} 的参考素材合计最多 ${spec.max_total_refs} 个`);
            }
            const videoMode = request.options.mode;
            if (!spec.frames && videoMode === "frames" && references.length > 1) {
                throw new Error(`${model} 不支持首尾帧模式，请切换到全能参考模式`);
            }
            if (spec.frames && videoMode === "frames" && references.length !== 2) {
                throw new Error("首尾帧模式需要上传 2 张参考图（首帧和尾帧）");
            }
            if (spec.frames && videoMode === "frames" && (videos.length || audios.length)) {
                throw new Error("首尾帧模式不支持参考视频或参考音乐");
            }

            const maxSeconds = /^omini-/i.test(model) && spec.frames && videoMode === "frames" ? Math.min(10, spec.max_seconds) : spec.max_seconds;
            const minSeconds = Math.max(1, Math.round(spec.min_seconds));

            const uploadedImages = references.length ? await Promise.all(references.map((item) => uploadVideoRefImage(item, signal))) : [];
            const uploadedVideos = videos.length ? await Promise.all(videos.map((item) => uploadVideoRefMedia(item, "ref.mp4", signal))) : [];
            const uploadedAudios = audios.length ? await Promise.all(audios.map((item) => uploadVideoRefMedia(item, "ref.mp3", signal))) : [];

            let duration: number;
            if (usesSourceVideoDuration(spec)) {
                const rawSeconds = (uploadedVideos[0]?.durationMs ?? 0) / 1000;
                if (!Number.isFinite(rawSeconds) || rawSeconds <= 0 || rawSeconds > maxSeconds) {
                    throw new Error(`${model} 时长需为 ${minSeconds}-${maxSeconds} 秒`);
                }
                duration = Math.min(maxSeconds, Math.max(minSeconds, Math.round(rawSeconds)));
            } else {
                const rawConfigSeconds = Number(request.options.seconds);
                duration = Number.isFinite(rawConfigSeconds) && rawConfigSeconds > 0 ? Math.round(rawConfigSeconds) : 6;
                if (!Number.isInteger(duration) || duration < minSeconds || duration > maxSeconds) {
                    throw new Error(`${model} 时长需为 ${minSeconds}-${maxSeconds} 秒`);
                }
            }

            const requested = normalizeVideoResolution(request.options.resolution);
            const resolution = spec.resolutions.includes(requested) ? requested : spec.default_resolution;
            const params: Record<string, unknown> = { duration };
            if (resolution) params.resolution = resolution;
            if (spec.frames && videoMode === "frames" && uploadedImages.length === 2) {
                params.first_frame_url = uploadedImages[0];
                params.last_frame_url = uploadedImages[1];
            } else if (uploadedImages.length) {
                params.images = uploadedImages;
            }
            if (uploadedVideos.length) {
                params.video_url = uploadedVideos.map((item) => item.url);
                if (spec.needs_video_durations) {
                    const durations = uploadedVideos.map((item) => Math.ceil((item.durationMs || 0) / 1000));
                    if (durations.some((value) => value <= 0)) throw new Error("无法读取参考视频时长，请重新选择视频");
                    params.video_durations = durations;
                }
            }
            if (uploadedAudios.length) {
                params.audio_url = uploadedAudios.map((item) => item.url);
            }
            const ratio = inferVideoRatio(request.options.ratio || "auto");
            if (spec.aspect_ratios?.length && ratio !== "auto" && spec.aspect_ratios.includes(ratio)) {
                params.aspect_ratio = ratio;
            }

            const promptText = spec.prompt_optional ? "" : request.prompt;
            const created = await ciyuanPost<{ task_id?: string | number }>("/media/generate", { model, prompt: promptText, params }, signal);
            if (!created?.task_id) throw new Error("视频接口没有返回任务 ID");
            return { id: String(created.task_id) };
        },

        async queryVideoTask({ taskId }: VideoTaskQuery, options?: ModelRequestOptions): Promise<VideoGenerationTaskState> {
            const state = await ciyuanGet<{ state?: string; progress?: number | string; error?: string }>(`/media/status/${encodeURIComponent(taskId)}`, options?.signal);
            if (state.state === "failed") return { status: "failed", error: state.error || "视频生成失败" };
            if (state.state !== "success") {
                const progress = parseTaskProgress(state.progress);
                const phase: TaskProgressPhase = state.state === "running" ? "running" : "queued";
                options?.onProgress?.({ progress, phase });
                return { status: "pending", progress, phase };
            }
            options?.onProgress?.({ progress: 100, phase: "downloading" });
            const artifact = await fetchTaskArtifact(taskId, "video", options?.signal).catch((error) => {
                if (error instanceof CiyuanUnauthorizedError || options?.signal?.aborted) throw error;
                return null;
            });
            if (artifact) {
                const meta = await probeStreamableVideo(artifact.url, options?.signal);
                return {
                    status: "completed",
                    result: {
                        url: artifact.url,
                        mimeType: meta.mimeType || artifact.mimeType || "video/mp4",
                        streamable: true,
                        bytes: meta.bytes,
                        width: meta.width,
                        height: meta.height,
                        durationMs: meta.durationMs,
                    },
                };
            }
            const blob = await ciyuanGetBlob(`/tasks/${encodeURIComponent(taskId)}/artifacts/video/content`, options?.signal);
            return { status: "completed", result: { blob } };
        },
    });
}
