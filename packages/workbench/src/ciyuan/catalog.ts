import type { CiyuanPricingEntry } from "./pricing";
import { CiyuanUnauthorizedError, readApiMessage, registerCiyuanSessionReset, resetCiyuanSession, sessionRequest } from "./session";

export type CiyuanCapability = "image" | "video" | "text" | "audio" | "model3d";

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
    outputs_per_request?: number;
    min_images?: number;
    max_images?: number;
    prompt_optional?: boolean;
    supports_background?: boolean;
    supports_edit?: boolean;
};

export function isImagePromptOptional(modelName: string, spec?: CiyuanImageSpec): boolean {
    return Boolean(spec?.prompt_optional) || modelName.trim() === "图片超清";
}

export function getImageMinReferences(modelName: string, spec?: CiyuanImageSpec): number {
    if (typeof spec?.min_images === "number") return spec.min_images;
    return modelName.trim() === "图片超清" ? 1 : 0;
}

export function getImageMaxReferences(modelName: string, spec?: CiyuanImageSpec): number | undefined {
    if (typeof spec?.max_images === "number") return spec.max_images;
    return modelName.trim() === "图片超清" ? 1 : undefined;
}

export function getImageOutputsPerRequest(modelName: string, spec?: CiyuanImageSpec): number {
    if (typeof spec?.outputs_per_request === "number" && Number.isFinite(spec.outputs_per_request) && spec.outputs_per_request > 1) {
        return Math.floor(spec.outputs_per_request);
    }
    return /^midjourney-v8/i.test(modelName.trim()) ? 4 : 1;
}

export type CiyuanAudioSpec = {
    mode: "music" | "tts";
    max_prompt?: number;
    min_duration?: number;
    max_duration?: number;
    default_duration?: number;
    supports_voice?: boolean;
    supports_format?: boolean;
    formats?: string[];
    sample_rates?: number[];
};

export type CiyuanModel3DSpec = {
    min_images: number;
    max_images: number;
    supports_text?: boolean;
    max_prompt?: number;
    prompt_optional?: boolean;
    qualities?: string[];
    default_quality?: string;
    smoothness?: string[];
    default_smoothness?: string;
    textures?: string[];
    default_texture?: string;
    views?: string[];
    formats?: string[];
};

export function isModel3DPromptOptional(modelName: string, spec?: CiyuanModel3DSpec, imageCount = 0): boolean {
    if (spec && (spec.supports_text || spec.min_images === 0)) {
        return imageCount > 0;
    }
    if (typeof spec?.prompt_optional === "boolean") return spec.prompt_optional;
    return modelName.trim() === "Seed3D-3.0" || Boolean(spec);
}

export function getModel3DMinImages(_modelName: string, spec?: CiyuanModel3DSpec): number {
    return typeof spec?.min_images === "number" && spec.min_images >= 0 ? spec.min_images : 1;
}

export function getModel3DMaxImages(_modelName: string, spec?: CiyuanModel3DSpec): number {
    return typeof spec?.max_images === "number" && spec.max_images > 0 ? spec.max_images : 6;
}

export type CiyuanModel = {
    id: string;
    capability: CiyuanCapability;
    transport?: string;
    icon?: string;
    image?: CiyuanImageSpec;
    video?: CiyuanVideoSpec;
    audio?: CiyuanAudioSpec;
    model3d?: CiyuanModel3DSpec;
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
    is_admin?: boolean;
    real_name_verified?: boolean;
    real_name_type?: string;
    real_name_masked?: string;
    company_name?: string;
    real_name_verified_at?: number;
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

let catalog: CiyuanModel[] = [];
const TEXT_AND_SINGLE_IMAGE_MODEL3D_IDS = new Set([
    "Hyper-Rodin-Gen-2.5",
    "Tripo-P2",
    "Tripo-V3.1",
]);

function normalizeCiyuanModel(item: CiyuanModel): CiyuanModel {
    if (item.capability !== "model3d" || !item.model3d || !TEXT_AND_SINGLE_IMAGE_MODEL3D_IDS.has(item.id)) {
        return item;
    }
    return {
        ...item,
        model3d: {
            ...item.model3d,
            min_images: 0,
            max_images: 1,
            supports_text: true,
            max_prompt: item.model3d.max_prompt ?? 1024,
        },
    };
}
const textModelsCache = new Map<string, { promise: Promise<CiyuanTextModel[]>; at: number }>();

registerCiyuanSessionReset(() => {
    catalog = [];
    textModelsCache.clear();
});

export function setCiyuanCatalog(models: CiyuanModel[], textModels: CiyuanTextModel[] = []) {
    catalog = models.map(normalizeCiyuanModel);
    if (textModels.length > 0) {
        mergeCiyuanCatalog(textModels.map((item) => ({ id: item.id, capability: "text", icon: item.icon })));
    }
}

export function getCiyuanCatalog(): CiyuanModel[] {
    return catalog;
}

export function getCiyuanModel(id: string) {
    return catalog.find((model) => model.id === id);
}

export function getCiyuanAudioMode(modelId: string): "music" | "tts" | undefined {
    return getCiyuanModel(modelId)?.audio?.mode;
}

export function getCiyuanAudioModels(mode?: "music" | "tts"): CiyuanModel[] {
    return catalog.filter((model) => model.capability === "audio" && (!mode || model.audio?.mode === mode));
}

export function imageTransport(model: string) {
    return getCiyuanModel(model)?.transport ?? (model === "banana-2.1" || model === "banana-3" ? "media-task" : "openai-image");
}

export function usesSourceVideoDuration(spec?: CiyuanVideoSpec) {
    return spec?.source_video_duration ?? Boolean(spec?.prompt_optional);
}

export function mergeCiyuanCatalog(models: CiyuanModel[]) {
    const merged = new Map(catalog.map((item) => [item.id, item]));
    for (const rawItem of models) {
        const item = normalizeCiyuanModel(rawItem);
        const existing = merged.get(item.id);
        merged.set(item.id, existing ? { ...existing, icon: item.icon || existing.icon } : item);
    }
    catalog = Array.from(merged.values());
}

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
            throw new Error(readApiMessage(payload) || "读取文本模型失败");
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

export async function fetchCiyuanBootstrap(): Promise<CiyuanBootstrap> {
    const response = await sessionRequest("/api/canvas/bootstrap", { cache: "no-store" });
    if (response.status === 401 || response.redirected || !response.headers.get("content-type")?.includes("application/json")) {
        throw new CiyuanUnauthorizedError();
    }
    const payload = (await response.json().catch(() => null)) as { success?: boolean; message?: string; data?: CiyuanBootstrap } | null;
    if (!response.ok || !payload?.success || !payload.data) {
        throw new Error(readApiMessage(payload) || "连接词元API失败");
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
        throw new Error(readApiMessage(payload) || "读取模型价格失败");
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
        throw new Error(readApiMessage(payload) || (assetSource === "generated" ? "生成结果保存失败" : "参考素材上传失败"));
    }
    return new URL(payload.data.path, window.location.origin).toString();
}

export class CiyuanCanvasProjectDeletedError extends Error {}
export class CiyuanCanvasProjectConflictError extends Error {}

async function canvasJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await sessionRequest(path, init);
    const payload = (await response.json().catch(() => null)) as { success?: boolean; message?: string; data?: T } | null;
    if (response.status === 401 || response.status === 403) throw new CiyuanUnauthorizedError();
    if (response.status === 410 && init.method === "PUT" && path.startsWith("/api/canvas/projects/")) {
        throw new CiyuanCanvasProjectDeletedError(readApiMessage(payload));
    }
    if (response.status === 409 && init.method === "PUT" && path.startsWith("/api/canvas/projects/")) {
        throw new CiyuanCanvasProjectConflictError(readApiMessage(payload));
    }
    if (!response.ok || !payload?.success) throw new Error(readApiMessage(payload) || "请求失败");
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
