import axios, { AxiosHeaders, type AxiosRequestConfig, type AxiosResponse } from "axios";
import { nanoid } from "nanoid";

import type { CiyuanPricingEntry } from "@/lib/model-pricing";
import { inferMediaRatio, inferMediaScale, inferVideoRatio } from "@/lib/media-size";
import { imageToDataUrl } from "@/services/image-storage";
import { getMediaBlob } from "@/services/file-storage";
import type { AiConfig } from "@/stores/use-config-store";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/types/media";

export type CiyuanCapability = "image" | "video" | "text" | "audio";

export type CiyuanVideoSpec = {
    min_seconds: number;
    max_seconds: number;
    resolutions: string[];
    default_resolution: string;
    max_images: number;
    max_videos: number;
    max_audios: number;
    min_images?: number;
    min_videos?: number;
    source_video_duration?: boolean;
    prompt_only?: boolean;
    spec_required?: boolean;
    max_total_refs?: number;
    needs_video_durations?: boolean;
    requires_all_refs?: boolean;
    prompt_optional?: boolean;
    frames: boolean;
    aspect_ratios?: string[];
};

export type CiyuanImageSpec = {
    qualities?: string[];
    resolutions?: string[];
    ratios?: string[];
    max_count?: number;
    supports_background?: boolean;
    supports_edit?: boolean;
};

export type CiyuanModel = {
    id: string;
    capability: CiyuanCapability;
    transport?: string;
    icon?: string;
    image?: CiyuanImageSpec;
    video?: CiyuanVideoSpec;
};

export type CiyuanTextModel = {
    id: string;
    icon?: string;
};

export type CiyuanUser = {
    id: number;
    username: string;
    display_name?: string;
    group: string;
    quota: number;
    used_quota: number;
};

export type CiyuanCanvasStorage = {
    used_bytes: number;
    quota_bytes: number;
    asset_count: number;
    retention_days: number;
    earliest_expiry: number;
};

export type CiyuanCanvasAsset = {
    name: string;
    kind: string;
    bytes: number;
    source: string;
    created_at: number;
    last_used_at: number;
    expires_at: number;
    pinned?: boolean;
    url: string;
};

export type CiyuanServerProject = {
    id: string;
    title: string;
    bytes: number;
    created_at: number;
    updated_at: number;
    revision?: number;
    data?: unknown;
};

export type CiyuanBootstrap = {
    user: CiyuanUser;
    quota_per_unit: number;
    models: CiyuanModel[];
    defaults: Partial<Record<CiyuanCapability, string>>;
    storage?: CiyuanCanvasStorage;
    image_replay_timeout_seconds?: number;
};

export type CiyuanPricingSnapshot = {
    models: Record<string, CiyuanPricingEntry>;
    groupRatios: Record<string, number>;
    autoGroups: string[];
};

export class CiyuanUnauthorizedError extends Error {
    constructor() {
        super("登录已失效，请重新登录");
        this.name = "CiyuanUnauthorizedError";
    }
}

let catalog: CiyuanModel[] = [];

export function setCiyuanCatalog(models: CiyuanModel[]) {
    catalog = models;
}

export function getCiyuanModel(id: string) {
    return catalog.find((model) => model.id === id);
}

export function imageTransport(model: string) {
    return getCiyuanModel(model)?.transport ?? (model === "banana-2.1" ? "media-task" : "openai-image");
}

export function usesSourceVideoDuration(spec?: CiyuanVideoSpec) {
    return spec?.source_video_duration ?? Boolean(spec?.prompt_optional);
}

function mergeCiyuanCatalog(models: CiyuanModel[]) {
    const merged = new Map(catalog.map((item) => [item.id, item]));
    for (const item of models) {
        const existing = merged.get(item.id);
        merged.set(item.id, existing ? { ...existing, icon: item.icon || existing.icon } : item);
    }
    catalog = Array.from(merged.values());
}

const textModelsCache = new Map<string, { promise: Promise<CiyuanTextModel[]>; at: number }>();

export function fetchCiyuanTextModels(group?: string, force = false): Promise<CiyuanTextModel[]> {
    const key = group || "";
    const cached = textModelsCache.get(key);
    if (cached && !force && Date.now() - cached.at < 60_000) return cached.promise;
    const promise = (async () => {
        const query = group ? `?group=${encodeURIComponent(group)}` : "";
        const response = await sessionRequest(`/api/user/models/detail${query}`, { cache: "no-store" });
        if (response.status === 401 || response.redirected || !response.headers.get("content-type")?.includes("application/json")) {
            throw new CiyuanUnauthorizedError();
        }
        const payload = (await response.json().catch(() => null)) as { success?: boolean; message?: string; data?: Array<{ name?: string; icon?: string }> } | null;
        if (!response.ok || !payload?.success || !Array.isArray(payload.data)) {
            throw new Error(readMessage(payload) || "读取文本模型失败");
        }
        const models = payload.data.flatMap((item) => (item.name ? [{ id: item.name, icon: item.icon }] : []));
        mergeCiyuanCatalog(models.map((item) => ({ id: item.id, capability: "text", icon: item.icon })));
        return models;
    })().catch((error) => {
        textModelsCache.delete(key);
        throw error;
    });
    textModelsCache.set(key, { promise, at: Date.now() });
    return promise;
}

let sessionAccessToken: { value: string; expiresAt: number } | null = null;
let inflightRefresh: Promise<string> | null = null;
let sessionVersion = 0;
let sessionUserId: number | null = null;

export function resetCiyuanSession() {
    sessionVersion += 1;
    sessionUserId = null;
    sessionAccessToken = null;
    inflightRefresh = null;
    catalog = [];
    textModelsCache.clear();
}

async function refreshSessionAccessToken(): Promise<string> {
    const version = sessionVersion;
    const response = await fetch("/api/user/auth/refresh", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
    });
    const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { access_token?: string; access_expires_at?: number; user?: { id: number } };
    } | null;
    if (version !== sessionVersion) throw new DOMException("Session changed", "AbortError");
    if (response.status === 401 || response.status === 403) {
        sessionAccessToken = null;
        throw new CiyuanUnauthorizedError();
    }
    if (response.status === 429) {
        const retryAfter = response.headers.get("Retry-After");
        throw new Error(retryAfter ? `登录状态刷新过于频繁，请 ${retryAfter} 秒后重试` : "登录状态刷新过于频繁，请稍后再试");
    }
    if (!response.ok || !payload?.success || !payload.data?.access_token) {
        sessionAccessToken = null;
        throw new Error(readMessage(payload) || "刷新登录状态失败");
    }
    const userId = payload.data.user?.id;
    if (userId !== undefined) {
        if (sessionUserId !== null && sessionUserId !== userId) {
            sessionAccessToken = null;
            throw new CiyuanUnauthorizedError();
        }
        sessionUserId = userId;
    }
    sessionAccessToken = {
        value: payload.data.access_token,
        expiresAt: payload.data.access_expires_at ?? 0,
    };
    return payload.data.access_token;
}

function refreshSessionOnce(): Promise<string> {
    if (!inflightRefresh) {
        const version = sessionVersion;
        inflightRefresh = refreshSessionAccessToken().finally(() => {
            if (version === sessionVersion) inflightRefresh = null;
        });
    }
    return inflightRefresh;
}

async function getSessionAccessToken(force = false): Promise<string> {
    if (!force && sessionAccessToken) {
        const freshUntil = Math.floor(Date.now() / 1000) + 30;
        if (!sessionAccessToken.expiresAt || sessionAccessToken.expiresAt > freshUntil) return sessionAccessToken.value;
    }
    return refreshSessionOnce();
}

function isSameOriginUrl(url: string): boolean {
    try {
        const baseOrigin =
            typeof window !== "undefined" && window.location?.origin
                ? window.location.origin
                : "https://ciyuan.local";
        const parsed = new URL(url, baseOrigin);
        if (typeof window === "undefined" || !window.location?.origin) {
            return parsed.origin === baseOrigin && !/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(url.trim());
        }
        return parsed.origin === baseOrigin;
    } catch {
        return false;
    }
}

async function sessionRequest(path: string, init: RequestInit = {}): Promise<Response> {
    const sameOrigin = isSameOriginUrl(path);
    const version = sessionVersion;
    const token = sameOrigin ? await getSessionAccessToken() : "";
    if (version !== sessionVersion) throw new DOMException("Session changed", "AbortError");
    init.signal?.throwIfAborted();
    const headers = new Headers(init.headers);
    if (sameOrigin && token) headers.set("Authorization", `Bearer ${token}`);
    const response = await fetch(path, { ...init, headers, credentials: sameOrigin ? "include" : "omit" });
    if (version !== sessionVersion) throw new DOMException("Session changed", "AbortError");
    if (!sameOrigin || response.status !== 401) return response;

    sessionAccessToken = null;
    const retryHeaders = new Headers(init.headers);
    retryHeaders.set("Authorization", `Bearer ${await getSessionAccessToken(true)}`);
    if (version !== sessionVersion) throw new DOMException("Session changed", "AbortError");
    init.signal?.throwIfAborted();
    return fetch(path, { ...init, headers: retryHeaders, credentials: "include" });
}

export function ciyuanSessionFetch(path: string, init: RequestInit = {}) {
    return sessionRequest(path, init);
}

function hasUnsafeUrlInput(value: unknown): boolean {
    if (value === undefined || value === null) return false;
    const text = String(value);
    return /[\\\x00-\x1f\x7f]/.test(text) || /^\s/.test(text);
}

function buildAxiosUri(config: AxiosRequestConfig): string {
    const rawUrl = typeof config.url === "string" ? config.url : "";
    const rawBase = typeof config.baseURL === "string" ? config.baseURL : "";
    if (typeof axios.getUri === "function") {
        return axios.getUri({ url: rawUrl, baseURL: rawBase || undefined });
    }
    if (/^([a-z][a-z\d+\-.]*:)?\/\//i.test(rawUrl)) return rawUrl;
    if (!rawBase) return rawUrl;
    return rawUrl ? `${rawBase.replace(/\/+$/, "")}/${rawUrl.replace(/^\/+/, "")}` : rawBase;
}

function resolveAxiosRequestTarget(config: AxiosRequestConfig): { href: string; sameOrigin: boolean } {
    if (hasUnsafeUrlInput(config.url) || hasUnsafeUrlInput(config.baseURL)) {
        throw new Error("Invalid request URL");
    }
    const uri = buildAxiosUri(config);
    if (!uri || /[\\\x00-\x1f\x7f]/.test(uri)) {
        throw new Error("Invalid request URL");
    }
    const hasWindowOrigin = typeof window !== "undefined" && Boolean(window.location?.origin);
    const baseOrigin = hasWindowOrigin ? window.location.origin : "https://ciyuan.local";
    let resolved: URL;
    try {
        resolved = new URL(uri, baseOrigin);
    } catch {
        throw new Error("Invalid request URL");
    }
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
        throw new Error("Invalid request URL");
    }
    const sameOrigin = hasWindowOrigin
        ? resolved.origin === baseOrigin
        : resolved.origin === baseOrigin && !/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(uri.trim());
    return { href: resolved.href, sameOrigin };
}

export async function ciyuanAxios<T = unknown>(config: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    // 渠道 baseUrl 可被改成外部域；统一按单一解析结果归一化 URL，仅严格同源才携带会话令牌与凭据。
    const { href, sameOrigin } = resolveAxiosRequestTarget(config);
    const version = sessionVersion;
    const run = async (forceRefresh = false) => {
        const headers = new AxiosHeaders(config.headers as Record<string, string> | undefined);
        if (sameOrigin) headers.set("Authorization", `Bearer ${await getSessionAccessToken(forceRefresh)}`);
        if (sameOrigin && version !== sessionVersion) throw new DOMException("Session changed", "AbortError");
        const response = await axios.request<T>({
            ...config,
            url: href,
            baseURL: undefined,
            withCredentials: sameOrigin,
            headers,
        });
        if (sameOrigin && version !== sessionVersion) throw new DOMException("Session changed", "AbortError");
        return response;
    };
    try {
        return await run();
    } catch (error) {
        if (sameOrigin && version !== sessionVersion) throw new DOMException("Session changed", "AbortError");
        if (sameOrigin && axios.isAxiosError(error) && error.response?.status === 401) {
            sessionAccessToken = null;
            return run(true);
        }
        throw error;
    }
}

export async function fetchCiyuanBootstrap(): Promise<CiyuanBootstrap> {
    const response = await sessionRequest("/api/canvas/bootstrap", { cache: "no-store" });
    if (response.status === 401 || response.redirected || !response.headers.get("content-type")?.includes("application/json")) {
        throw new CiyuanUnauthorizedError();
    }
    const payload = (await response.json().catch(() => null)) as { success?: boolean; message?: string; data?: CiyuanBootstrap } | null;
    if (!response.ok || !payload?.success || !payload.data) {
        throw new Error(readMessage(payload) || "连接词元API失败");
    }
    return payload.data;
}

export async function fetchCiyuanPricing(): Promise<CiyuanPricingSnapshot> {
    const response = await sessionRequest("/api/pricing", { cache: "no-store" });
    if (response.status === 401 || response.redirected || !response.headers.get("content-type")?.includes("application/json")) {
        throw new CiyuanUnauthorizedError();
    }
    const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: CiyuanPricingEntry[];
        group_ratio?: Record<string, number>;
        auto_groups?: unknown[];
    } | null;
    if (!response.ok || !payload?.success || !Array.isArray(payload.data)) {
        throw new Error(readMessage(payload) || "读取模型价格失败");
    }
    const models: Record<string, CiyuanPricingEntry> = {};
    for (const item of payload.data) {
        if (item?.model_name) models[item.model_name] = item;
    }
    return {
        models,
        groupRatios: payload.group_ratio && typeof payload.group_ratio === "object" ? payload.group_ratio : {},
        autoGroups: Array.isArray(payload.auto_groups) ? payload.auto_groups.filter((group): group is string => typeof group === "string" && Boolean(group.trim())) : [],
    };
}

export async function logoutCiyuan() {
    resetCiyuanSession();
    await fetch("/api/user/auth/logout", { method: "POST", credentials: "include" }).catch(() => undefined);
}

export type CanvasAssetSource = "upload" | "generated";

export async function uploadCanvasAsset(source: string | Blob, name = "ref.png", signal?: AbortSignal, assetSource: CanvasAssetSource = "upload"): Promise<string> {
    const blob = typeof source === "string" ? await (await fetch(source, { signal })).blob() : source;
    const form = new FormData();
    if (assetSource === "generated") {
        form.append("source", "generated");
    }
    form.append("file", blob, name);
    const response = await sessionRequest("/api/canvas/assets", { method: "POST", body: form, signal });
    if (response.status === 401 || response.redirected || !response.headers.get("content-type")?.includes("application/json")) {
        throw new CiyuanUnauthorizedError();
    }
    const payload = (await response.json().catch(() => null)) as { success?: boolean; message?: string; data?: { path?: string } } | null;
    if (!response.ok || !payload?.success || !payload.data?.path) {
        throw new Error(readMessage(payload) || (assetSource === "generated" ? "生成结果保存失败" : "参考素材上传失败"));
    }
    return new URL(payload.data.path, window.location.origin).toString();
}

export type CiyuanVideoTaskResult = { status: "pending" } | { status: "completed"; result: { blob: Blob } } | { status: "failed"; error: string };

export async function createCiyuanVideoTask(
    config: AiConfig,
    model: string,
    prompt: string,
    references: ReferenceImage[],
    options?: { videos?: ReferenceVideo[]; audios?: ReferenceAudio[]; signal?: AbortSignal },
): Promise<{ id: string; provider: "ciyuan"; model: string }> {
    const entry = getCiyuanModel(model);
    const spec = entry?.video;
    if (!spec || (entry.transport && entry.transport !== "media-task")) throw new Error(`词元画布未开放该视频模型：${model}`);
    if (spec.spec_required) throw new Error(`${model} 待补充画布规格`);
    const videos = options?.videos || [];
    const audios = options?.audios || [];
    if (references.length < (spec.min_images ?? 0)) throw new Error(`${model} 至少需要 ${spec.min_images} 张参考图`);
    const minVideos = spec.min_videos ?? (usesSourceVideoDuration(spec) ? 1 : 0);
    if (videos.length < minVideos) throw new Error(`${model} 至少需要 ${minVideos} 个参考视频`);
    if (references.length > spec.max_images) {
        throw new Error(`${model} 最多支持 ${spec.max_images} 张参考图`);
    }
    if (videos.length > spec.max_videos) {
        throw new Error(`${model} 最多支持 ${spec.max_videos} 个参考视频`);
    }
    if (audios.length > spec.max_audios) {
        throw new Error(`${model} 最多支持 ${spec.max_audios} 个参考音乐`);
    }
    if (spec.prompt_only) {
        if (!prompt.trim()) throw new Error("请输入视频提示词");
        return submitCiyuanVideo(model, prompt, undefined, options?.signal);
    }
    if (spec.max_total_refs && references.length + videos.length + audios.length > spec.max_total_refs) {
        throw new Error(`${model} 的参考素材合计最多 ${spec.max_total_refs} 个`);
    }
    if (!spec.frames && config.videoMode === "frames" && references.length > 1) {
        throw new Error(`${model} 不支持首尾帧模式，请切换到全能参考模式`);
    }
    if (spec.frames && config.videoMode === "frames" && references.length !== 2) {
        throw new Error("首尾帧模式需要上传 2 张参考图（首帧和尾帧）");
    }
    if (spec.frames && config.videoMode === "frames" && (videos.length || audios.length)) {
        throw new Error("首尾帧模式不支持参考视频或参考音乐");
    }

    const maxSeconds = /^omini-/i.test(model) && spec.frames && config.videoMode === "frames" ? Math.min(10, spec.max_seconds) : spec.max_seconds;
    const minSeconds = Math.max(1, Math.round(spec.min_seconds));
    let duration: number;
    if (usesSourceVideoDuration(spec)) {
        const rawSeconds = (videos[0]?.durationMs ?? 0) / 1000;
        if (!Number.isFinite(rawSeconds) || rawSeconds <= 0 || rawSeconds > maxSeconds) {
            throw new Error(`${model} 时长需为 ${minSeconds}-${maxSeconds} 秒`);
        }
        duration = Math.min(maxSeconds, Math.max(minSeconds, Math.round(rawSeconds)));
    } else {
        const rawConfigSeconds = Number(config.videoSeconds);
        duration = Number.isFinite(rawConfigSeconds) && rawConfigSeconds > 0 ? Math.round(rawConfigSeconds) : 6;
        if (!Number.isInteger(duration) || duration < minSeconds || duration > maxSeconds) {
            throw new Error(`${model} 时长需为 ${minSeconds}-${maxSeconds} 秒`);
        }
    }
    const requested = normalizeVideoResolution(config.vquality);
    const resolution = spec.resolutions.includes(requested) ? requested : spec.default_resolution;

    const imageUrls = references.length ? await Promise.all(references.map((image) => uploadReferenceImage(image, options?.signal))) : [];
    const videoUrls = videos.length ? await Promise.all(videos.map((item) => uploadReferenceMedia(item, "ref.mp4", options?.signal))) : [];
    const audioUrls = audios.length ? await Promise.all(audios.map((item) => uploadReferenceMedia(item, "ref.mp3", options?.signal))) : [];
    const params: Record<string, unknown> = { duration };
    if (resolution) params.resolution = resolution;
    if (spec.frames && config.videoMode === "frames" && imageUrls.length === 2) {
        params.first_frame_url = imageUrls[0];
        params.last_frame_url = imageUrls[1];
    } else if (imageUrls.length) {
        params.images = imageUrls;
    }
    if (videoUrls.length) {
        params.video_url = videoUrls;
        if (spec.needs_video_durations) {
            const durations = videos.map((item) => Math.ceil((item.durationMs || 0) / 1000));
            if (durations.some((value) => value <= 0)) throw new Error("无法读取参考视频时长，请重新选择视频");
            params.video_durations = durations;
        }
    }
    if (audioUrls.length) params.audio_url = audioUrls;
    const ratio = inferVideoRatio(config.size || "auto");
    if (spec.aspect_ratios?.length && ratio !== "auto" && spec.aspect_ratios.includes(ratio)) {
        params.aspect_ratio = ratio;
    }

    return submitCiyuanVideo(model, prompt, params, options?.signal);
}

async function submitCiyuanVideo(model: string, prompt: string, params?: Record<string, unknown>, signal?: AbortSignal) {
    const created = await ciyuanPost<{ task_id?: string | number }>("/media/generate", params ? { model, prompt, params } : { model, prompt }, signal);
    if (!created?.task_id) throw new Error("视频接口没有返回任务 ID");
    return { id: String(created.task_id), provider: "ciyuan" as const, model };
}

export async function pollCiyuanVideoTask(task: { id: string }, signal?: AbortSignal): Promise<CiyuanVideoTaskResult> {
    const state = await ciyuanGet<{ state?: string; error?: string }>(`/media/status/${encodeURIComponent(task.id)}`, signal);
    if (state.state === "failed") return { status: "failed", error: state.error || "视频生成失败" };
    if (state.state !== "success") return { status: "pending" };
    const blob = await ciyuanGetBlob(`/tasks/${encodeURIComponent(task.id)}/artifacts/video/content`, signal);
    return { status: "completed", result: { blob } };
}

export type CiyuanGeneratedImage = { id: string; dataUrl: string; serverUrl?: string };

export async function requestCiyuanMediaImages(config: AiConfig, prompt: string, references: ReferenceImage[], count: number, signal?: AbortSignal): Promise<CiyuanGeneratedImage[]> {
    const model = config.model;
    if (model === "banana-2.1" && references.length > 14) throw new Error("banana-2.1 最多支持 14 张参考图");
    const refs = await Promise.all(references.map((image) => imageToDataUrl(image)));
    const spec = getCiyuanModel(model)?.image;
    const selectedRatio = inferMediaRatio(config.size, "1:1");
    const scale = inferMediaScale(config.size);
    const ratio = model === "banana-2.1" ? bananaRatio(config.size) : spec?.ratios?.find((item) => item === selectedRatio);
    const imageSize = model === "banana-2.1" ? bananaSize(config.size) : spec?.resolutions?.find((item) => item === scale && item !== "auto")?.toUpperCase();
    const results: CiyuanGeneratedImage[] = [];

    for (let index = 0; index < count; index += 1) {
        const params: Record<string, unknown> = {};
        if (ratio) params.aspect_ratio = ratio;
        if (imageSize) params.image_size = imageSize;
        if (refs.length) params.images = refs;
        const body = Object.keys(params).length ? { model, prompt, params } : { model, prompt };
        const created = await ciyuanPost<{ task_id?: string | number }>("/media/generate", body, signal);
        if (!created?.task_id) throw new Error("图片接口没有返回任务 ID");
        const taskId = String(created.task_id);
        await waitCiyuanTask(taskId, signal);
        const blob = await ciyuanGetBlob(`/tasks/${encodeURIComponent(taskId)}/artifacts/image/content`, signal);
        const dataUrl = await blobToDataUrl(blob);
        let serverUrl: string | undefined;
        try {
            serverUrl = await uploadCanvasAsset(blob, "image.png", signal, "generated");
        } catch {
            serverUrl = undefined;
        }
        results.push({ id: nanoid(), dataUrl, serverUrl });
    }
    return results;
}

const VIDEO_REFERENCE_MAX_EDGE = 2048;
const VIDEO_REFERENCE_JPEG_QUALITY = 0.85;
const VIDEO_REFERENCE_PASSTHROUGH_BYTES = 1.5 * 1024 * 1024;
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

function cleanUploadMime(mime?: string) {
    return (mime || "").split(";")[0].trim().toLowerCase();
}

function resolveUploadFileName(rawName: string | undefined, mimeType: string | undefined, fallbackName: string): string {
    const cleanedName = (rawName || "")
        .split(/[\\/]/)
        .pop()
        ?.trim() || "";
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

// 视频参考图由上游跨公网回源下载，几 MB 的无损 PNG 常在传输中途断流；
// 超过阈值时先缩到 2048px 再编码，跳过 GIF/WebP 动图，解码异常或体积未缩小时保留原图。
async function shrinkVideoReference(dataUrl: string, originalName?: string, mimeHint?: string, signal?: AbortSignal): Promise<{ blob: Blob; name: string }> {
    signal?.throwIfAborted();
    const original = await (await fetch(dataUrl, { signal })).blob();
    signal?.throwIfAborted();
    const mime = cleanUploadMime(original.type) || cleanUploadMime(mimeHint);
    const fallbackFileName = resolveUploadFileName(originalName, mime, "ref.png");
    const lowerName = fallbackFileName.toLowerCase();
    if (
        original.size <= VIDEO_REFERENCE_PASSTHROUGH_BYTES ||
        mime === "image/gif" ||
        mime === "image/webp" ||
        lowerName.endsWith(".gif") ||
        lowerName.endsWith(".webp")
    ) {
        return { blob: original, name: fallbackFileName };
    }
    let bitmap: ImageBitmap | null = null;
    try {
        bitmap = await createImageBitmap(original);
        signal?.throwIfAborted();
        const scale = Math.min(1, VIDEO_REFERENCE_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) {
            return { blob: original, name: fallbackFileName };
        }
        context.drawImage(bitmap, 0, 0, width, height);
        bitmap.close();
        bitmap = null;
        const transparent = hasTransparentPixel(context.getImageData(0, 0, width, height).data);
        const type = transparent ? "image/png" : "image/jpeg";
        const encoded = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, VIDEO_REFERENCE_JPEG_QUALITY));
        signal?.throwIfAborted();
        if (!encoded || encoded.size >= original.size) return { blob: original, name: fallbackFileName };
        return { blob: encoded, name: replaceFileExtension(fallbackFileName, transparent ? "png" : "jpg") };
    } catch (error) {
        if (signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) throw error;
        return { blob: original, name: fallbackFileName };
    } finally {
        bitmap?.close();
    }
}

function hasTransparentPixel(pixels: Uint8ClampedArray) {
    for (let index = 3; index < pixels.length; index += 4) {
        if (pixels[index] !== 255) return true;
    }
    return false;
}

async function uploadReferenceImage(image: ReferenceImage, signal?: AbortSignal) {
    const dataUrl = await imageToDataUrl(image, { signal });
    const { blob, name } = await shrinkVideoReference(dataUrl, image.name, image.type, signal);
    return uploadCanvasAsset(blob, name, signal);
}

async function uploadReferenceMedia(item: ReferenceVideo | ReferenceAudio, fallbackName: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const blob = item.storageKey ? await getMediaBlob(item.storageKey) : null;
    if (!blob) throw new Error("参考素材读取失败，请重新选择文件");
    const name = resolveUploadFileName(item.name, item.type || blob.type, fallbackName);
    return uploadCanvasAsset(blob, name, signal);
}

async function waitCiyuanTask(taskId: string, signal?: AbortSignal) {
    const deadline = Date.now() + 20 * 60 * 1000;
    for (;;) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const state = await ciyuanGet<{ state?: string; error?: string }>(`/media/status/${encodeURIComponent(taskId)}`, signal);
        if (state.state === "failed") throw new Error(state.error || "图片生成失败");
        if (state.state === "success") return;
        if (Date.now() >= deadline) throw new Error(`任务 ${taskId} 等待超时，请勿重复提交`);
        await delay(3000, signal);
    }
}

function normalizeVideoResolution(value: string) {
    const raw = String(value || "")
        .trim()
        .toLowerCase();
    if (raw === "low") return "480p";
    if (raw === "auto" || raw === "high" || raw === "medium") return "720p";
    const number = raw.replace(/p$/i, "");
    if (/^\d+k$/.test(number)) return number;
    return /^\d+$/.test(number) ? `${number}p` : "720p";
}

function bananaRatio(size: string) {
    const ratio = inferMediaRatio(size, "1:1");
    if (ratio === "auto") return "1:1";
    if (ratio === "21:9") return "16:9";
    if (ratio === "9:21") return "9:16";
    return ratio;
}

function bananaSize(size: string) {
    const scale = inferMediaScale(size);
    if (scale === "1k") return "1K";
    if (scale === "2k") return "2K";
    if (scale === "4k") return "4K";
    return undefined;
}

async function ciyuanPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    try {
        const response = await ciyuanAxios({ method: "post", url: `/v1${path}`, data: body, headers: { "Content-Type": "application/json" }, signal });
        return unwrap<T>(response.data);
    } catch (error) {
        if (error instanceof CiyuanUnauthorizedError || (error instanceof DOMException && error.name === "AbortError")) throw error;
        throw new Error(readError(error));
    }
}

async function ciyuanGet<T>(path: string, signal?: AbortSignal): Promise<T> {
    try {
        const response = await ciyuanAxios({ method: "get", url: `/v1${path}`, signal });
        return unwrap<T>(response.data);
    } catch (error) {
        if (error instanceof CiyuanUnauthorizedError || (error instanceof DOMException && error.name === "AbortError")) throw error;
        throw new Error(readError(error));
    }
}

async function ciyuanGetBlob(path: string, signal?: AbortSignal) {
    try {
        const response = await ciyuanAxios<Blob>({ method: "get", url: `/v1${path}`, responseType: "blob", signal });
        const blob = response.data;
        if (blob.type.includes("json")) {
            let message = "下载生成结果失败";
            try {
                message = readMessage(JSON.parse(await blob.text())) || message;
            } catch {
                // Keep the generic message when the error body is not JSON.
            }
            throw new Error(message);
        }
        return blob;
    } catch (error) {
        if (error instanceof CiyuanUnauthorizedError || (error instanceof DOMException && error.name === "AbortError")) throw error;
        throw new Error(readError(error));
    }
}

export type CiyuanChatMessage = {
    role: string;
    content: string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;
    tool_call_id?: string;
};

// The playground endpoint authenticates with the dashboard session and accepts
// image input for every vision-capable relay model. The canvas uses it for the
// reverse-prompt composer instead of the OpenAI-only Responses shape.
export async function requestCiyuanChatQuestion(config: AiConfig, messages: CiyuanChatMessage[], onDelta?: (text: string) => void, signal?: AbortSignal): Promise<string> {
    const base = config.baseUrl.trim().replace(/\/+$/, "").replace(/\/v1$/i, "");
    const response = await ciyuanSessionFetch(`${base}/pg/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ model: config.model, messages, stream: true }),
        signal,
    });
    if (!response.ok) {
        const text = await response.text().catch(() => "");
        let message = "";
        try {
            message = readMessage(JSON.parse(text));
        } catch {
            message = text.slice(0, 200);
        }
        throw new Error(message || "反推提示词请求失败");
    }
    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
        const payload = (await response.json().catch(() => null)) as ChatCompletionPayload | null;
        const content = chatCompletionText(payload);
        if (content) onDelta?.(content);
        return content;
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
            const delta = payload.choices?.[0]?.delta;
            const deltaText = chatContentText(delta?.content);
            if (deltaText) {
                sawDelta = true;
                content += deltaText;
                onDelta?.(content);
                continue;
            }
            // Some relays append the complete message after the delta stream.
            // Ignore that summary so the answer is not duplicated.
            if (sawDelta) continue;
            const messageText = chatContentText(payload.choices?.[0]?.message?.content);
            if (messageText) {
                content = messageText.startsWith(content) ? messageText : content + messageText;
                onDelta?.(content);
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
    if (!content) {
        const fallback = chatCompletionTextFromText(rawFallback);
        if (fallback) {
            content = fallback;
            onDelta?.(content);
        }
    }
    return content;
}

type ChatCompletionPayload = {
    choices?: Array<{
        delta?: { content?: unknown };
        message?: { content?: unknown };
    }>;
    error?: { message?: string };
    message?: string;
};

function chatCompletionText(payload: ChatCompletionPayload | null) {
    const message = payload?.choices?.[0]?.message;
    return chatContentText(message?.content);
}

function chatCompletionTextFromText(payload: string) {
    try {
        return chatCompletionText(JSON.parse(payload) as ChatCompletionPayload);
    } catch {
        return "";
    }
}

function chatContentText(content: unknown): string {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
        return content.map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : "")).join("");
    }
    return "";
}

function unwrap<T>(payload: unknown): T {
    if (payload && typeof payload === "object" && "code" in payload) {
        const record = payload as { code?: unknown; data?: unknown };
        const code = record.code;
        if (code !== undefined && code !== null && code !== 200 && code !== "200" && code !== 0 && code !== "0") {
            throw new Error(readMessage(payload) || "请求失败");
        }
        if (record.data === undefined || record.data === null) throw new Error(readMessage(payload) || "接口没有返回数据");
        return record.data as T;
    }
    return payload as T;
}

function readError(error: unknown) {
    if (axios.isAxiosError(error)) {
        return readMessage(error.response?.data) || error.message || "请求失败";
    }
    return error instanceof Error ? error.message : "请求失败";
}

function readMessage(payload: unknown): string {
    if (!payload) return "";
    if (typeof payload === "string") return payload;
    if (typeof payload !== "object") return "";
    const record = payload as { msg?: unknown; message?: unknown; error?: unknown };
    if (typeof record.msg === "string" && record.msg) return record.msg;
    if (typeof record.message === "string" && record.message) return record.message;
    if (typeof record.error === "string" && record.error) return record.error;
    if (record.error && typeof record.error === "object") {
        const message = (record.error as { message?: unknown }).message;
        if (typeof message === "string" && message) return message;
    }
    return "";
}

function blobToDataUrl(blob: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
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

export class CiyuanCanvasProjectDeletedError extends Error {}
export class CiyuanCanvasProjectConflictError extends Error {}

async function canvasJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await sessionRequest(path, init);
    const payload = (await response.json().catch(() => null)) as { success?: boolean; message?: string; data?: T } | null;
    if (response.status === 401 || response.status === 403) throw new CiyuanUnauthorizedError();
    if (response.status === 410 && init.method === "PUT" && path.startsWith("/api/canvas/projects/")) {
        throw new CiyuanCanvasProjectDeletedError(readMessage(payload));
    }
    if (response.status === 409 && init.method === "PUT" && path.startsWith("/api/canvas/projects/")) {
        throw new CiyuanCanvasProjectConflictError(readMessage(payload));
    }
    if (!response.ok || !payload?.success) throw new Error(readMessage(payload) || "请求失败");
    return payload.data as T;
}

export function fetchCanvasStorage() {
    return canvasJson<{ storage: CiyuanCanvasStorage; assets: CiyuanCanvasAsset[] }>("/api/canvas/storage", { cache: "no-store" });
}

export function saveCanvasRetentionDays(retentionDays: number) {
    return canvasJson<CiyuanCanvasStorage>("/api/canvas/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ retention_days: retentionDays }),
    });
}

export function cleanupCanvasServerAssets() {
    return canvasJson<{ deleted: number; freed: number; storage: CiyuanCanvasStorage }>("/api/canvas/assets/cleanup", { method: "POST" });
}

export function deleteCanvasServerAsset(name: string) {
    return canvasJson<{ deleted: string }>(`/api/canvas/assets/${encodeURIComponent(name)}`, { method: "DELETE" });
}

export async function fetchCanvasImageResult(requestId: string): Promise<{ status: string; error?: string; assets: Array<{ name: string; url: string }> } | null> {
    const response = await sessionRequest(`/api/canvas/image-results/${encodeURIComponent(requestId)}`, { cache: "no-store" });
    if (response.status === 404) return null;
    const payload = (await response.json().catch(() => null)) as { success?: boolean; data?: { status?: string; error?: string; assets?: Array<{ name: string; url: string }> } } | null;
    if (!response.ok || !payload?.success || !payload.data) return null;
    return { status: payload.data.status || "", error: payload.data.error, assets: payload.data.assets || [] };
}

export function getServerCanvasProject(id: string, signal?: AbortSignal) {
    return canvasJson<CiyuanServerProject & { data?: unknown }>(`/api/canvas/projects/${encodeURIComponent(id)}`, { cache: "no-store", signal });
}

export function fetchServerCanvasProjects(signal?: AbortSignal) {
    return canvasJson<{ projects: CiyuanServerProject[]; deleted_projects?: { id: string; deleted_at: number }[] }>("/api/canvas/projects", { cache: "no-store", signal });
}

export function saveServerCanvasProject(id: string, project: unknown, signal?: AbortSignal, baseRevision = 0) {
    return canvasJson<{ id: string; bytes: number; saved_at: number; revision?: number }>(`/api/canvas/projects/${encodeURIComponent(id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "X-Canvas-Base-Revision": String(baseRevision) },
        body: JSON.stringify(project),
        signal,
    });
}

export function deleteServerCanvasProject(id: string, signal?: AbortSignal) {
    return canvasJson<unknown>(`/api/canvas/projects/${encodeURIComponent(id)}`, { method: "DELETE", signal });
}
