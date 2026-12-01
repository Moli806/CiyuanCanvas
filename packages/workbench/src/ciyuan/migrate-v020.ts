import { strToU8, zipSync } from "fflate";
import localforage from "localforage";
import { nanoid } from "nanoid";
import {
    canvasDocumentSchema,
    canvasMediaReferenceSchema,
    type CanvasMediaReference,
} from "@infinite-canvas/shared/canvas/schema/canvas";
import {
    applyAssetEdits,
    assetLibraryKey,
    assetLibrarySchema,
    assetSchema,
    generationRecordSchemas,
    type StoredAsset,
} from "@infinite-canvas/shared/sync-records";
import type { CanvasBackgroundMode } from "@workbench/lib/canvas-theme";
import { storage } from "@workbench/services/storage/runtime";
import {
    initialPreferences,
    type CanvasDeletedProject,
    type CanvasProject,
    type CanvasStore,
} from "@workbench/stores/canvas/use-canvas-store";
import { openDatabase } from "@workbench/utils/indexed-db";
import {
    isV020EntireWorkflowUnmodifiedPreset,
    isV020PresetProjectId,
    type V020CanvasConnection,
    type V020CanvasNodeData,
} from "./legacy/v020-preset";
import {
    getLegacyServerProjects,
    registerLegacyServerCloudMeta,
    scheduleCanvasSync,
} from "./project-sync";

export const V020_MIGRATION_PREFERENCE_KEY = "ciyuan-migrate-v020";
const LEGACY_DB_NAME = "infinite-canvas";
const LEGACY_OWNER_STORAGE_KEY = "ciyuan-canvas-owner";
const LEGACY_CANVAS_STORE_KEY = "infinite-canvas:canvas_store";
const LEGACY_ASSET_STORE_KEY = "infinite-canvas:asset_store";
const LEGACY_LOADING_ERROR = "旧版本未完成的任务，升级后无法继续，请重新生成";

const VALID_BACKGROUND_MODES = new Set<CanvasBackgroundMode>(["dots", "lines", "blank"]);
const GENERATION_NODE_TYPES = new Set(["image", "video", "text", "audio"]);

const CONFIG_TRANSFER_FIELDS = [
    "model",
    "size",
    "quality",
    "background",
    "count",
    "textCount",
    "seconds",
    "vquality",
    "generateAudio",
    "watermark",
    "videoMode",
    "audioVoice",
    "audioFormat",
    "audioSpeed",
    "audioInstructions",
    "reasoningEffort",
    "generationType",
] as const;

const REMOVED_NODE_METADATA_FIELDS = [
    "generationMode",
    "videoTaskId",
    "videoTaskProvider",
    "progressLabel",
] as const;

export type V020ProjectConvertResult =
    | {
          kind: "ok";
          project: CanvasProject;
          storageKeys: string[];
          discardedChatSessions: number;
      }
    | { kind: "skipped-preset" }
    | { kind: "failed"; reason: string };

export type V020MigrationFailedItem = {
    id: string;
    title: string;
    reason: string;
};

export type V020MigrationReport = {
    projects: {
        migrated: number;
        skippedPreset: number;
        skippedExisting: number;
        failed: V020MigrationFailedItem[];
    };
    assets: {
        migrated: number;
        skippedExisting: number;
        failed: number;
    };
    logs: {
        imageMigrated: number;
        videoMigrated: number;
        skippedExisting: number;
        failed: number;
    };
    blobs: {
        copied: number;
        skippedExisting: number;
        failed: number;
    };
    discardedChatSessions: number;
};

export type V020MigrationMarker = {
    version: 1;
    completedAt: string;
    report: V020MigrationReport;
};

export type LegacySource = {
    exists: () => Promise<boolean>;
    ownerId: () => string | null;
    readState: (key: string) => Promise<string | null>;
    iterateStore: <T = unknown>(
        storeName: string,
        fn: (value: T, key: string) => void | Promise<void>,
    ) => Promise<void>;
    readBlob: (storeName: string, key: string) => Promise<Blob | null>;
};

export type MigrationStoreApi = {
    getState: () => Pick<CanvasStore, "hydrated" | "projects" | "deletedProjects" | "projectDeletions" | "replaceProjects">;
    subscribe?: (listener: (state: Pick<CanvasStore, "hydrated">) => void) => () => void;
};

function isRecord(value: unknown): value is Record<string, any> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 将模型值统一转换为 v1 的 ciyuan::<模型名> 格式。 */
export function normalizeV020ModelValue(model: unknown): string | undefined {
    if (typeof model !== "string") return undefined;
    const trimmed = model.trim();
    if (!trimmed) return "";
    const sep = trimmed.indexOf("::");
    if (sep >= 0) {
        const bare = trimmed.slice(sep + 2).trim();
        return bare ? `ciyuan::${bare}` : trimmed;
    }
    return `ciyuan::${trimmed}`;
}

function normalizeReferences(rawRefs: unknown): CanvasMediaReference[] | undefined {
    if (!Array.isArray(rawRefs)) return undefined;
    const next: CanvasMediaReference[] = [];
    for (const item of rawRefs) {
        if (typeof item === "string") {
            if (!item || item.startsWith("blob:")) continue;
            next.push({ kind: "image", url: item });
            continue;
        }
        const parsed = canvasMediaReferenceSchema.safeParse(item);
        if (parsed.success) {
            if ("url" in parsed.data && parsed.data.url.startsWith("blob:")) continue;
            next.push(parsed.data);
        }
    }
    return next;
}

function cleanMetadataForConvertedConfig(meta: Record<string, any>): Record<string, any> {
    const kept: Record<string, any> = {};
    for (const field of CONFIG_TRANSFER_FIELDS) {
        if (meta[field] !== undefined) kept[field] = meta[field];
    }
    const prompt = meta.composerContent ?? meta.prompt;
    if (typeof prompt === "string") {
        kept.composerContent = prompt;
        if (typeof meta.prompt === "string") kept.prompt = meta.prompt;
    }
    kept.status = "idle";
    return kept;
}

function transferConfigToDownstream(
    cfg: V020CanvasNodeData,
    nodesById: Map<string, V020CanvasNodeData>,
    connections: V020CanvasConnection[],
): { removedNodeIds: Set<string>; nextConnections: V020CanvasConnection[] } {
    const cfgMeta = isRecord(cfg.metadata) ? cfg.metadata : {};
    const upstreamIds: string[] = [];
    const seenUp = new Set<string>();
    const downstreamNodes: V020CanvasNodeData[] = [];
    const seenDown = new Set<string>();

    for (const conn of connections) {
        if (conn.toNodeId === cfg.id && !seenUp.has(conn.fromNodeId) && nodesById.has(conn.fromNodeId)) {
            seenUp.add(conn.fromNodeId);
            upstreamIds.push(conn.fromNodeId);
        }
        if (conn.fromNodeId === cfg.id && !seenDown.has(conn.toNodeId)) {
            const target = nodesById.get(conn.toNodeId);
            if (target && GENERATION_NODE_TYPES.has(target.type)) {
                seenDown.add(conn.toNodeId);
                downstreamNodes.push(target);
            }
        }
    }

    if (downstreamNodes.length === 0) {
        const mode = typeof cfgMeta.generationMode === "string" && GENERATION_NODE_TYPES.has(cfgMeta.generationMode)
            ? cfgMeta.generationMode
            : "image";
        cfg.type = mode;
        cfg.metadata = cleanMetadataForConvertedConfig(cfgMeta);
        return { removedNodeIds: new Set(), nextConnections: connections };
    }

    const cfgPrompt = typeof cfgMeta.composerContent === "string"
        ? cfgMeta.composerContent
        : typeof cfgMeta.prompt === "string"
            ? cfgMeta.prompt
            : undefined;

    for (const target of downstreamNodes) {
        const meta = isRecord(target.metadata) ? { ...target.metadata } : {};
        for (const field of CONFIG_TRANSFER_FIELDS) {
            if ((meta[field] === undefined || meta[field] === "") && cfgMeta[field] !== undefined) {
                meta[field] = cfgMeta[field];
            }
        }
        if (cfgPrompt !== undefined) {
            if (meta.composerContent === undefined) meta.composerContent = cfgPrompt;
            if (meta.prompt === undefined) meta.prompt = cfgPrompt;
        }
        target.metadata = meta;
    }

    const nextConnections = connections.filter((conn) => conn.fromNodeId !== cfg.id && conn.toNodeId !== cfg.id);
    const existingPairs = new Set(nextConnections.map((conn) => `${conn.fromNodeId}->${conn.toNodeId}`));

    for (const target of downstreamNodes) {
        for (const upId of upstreamIds) {
            if (upId === target.id) continue;
            const pairKey = `${upId}->${target.id}`;
            if (existingPairs.has(pairKey)) continue;
            existingPairs.add(pairKey);
            nextConnections.push({
                id: nanoid(),
                fromNodeId: upId,
                toNodeId: target.id,
            });
        }
    }

    return { removedNodeIds: new Set([cfg.id]), nextConnections };
}

function normalizeNodeMetadata(rawMeta: unknown): Record<string, any> | undefined {
    if (!isRecord(rawMeta)) return undefined;
    const meta = structuredClone(rawMeta);

    for (const field of REMOVED_NODE_METADATA_FIELDS) {
        delete meta[field];
    }

    if (typeof meta.model === "string") {
        const normalized = normalizeV020ModelValue(meta.model);
        if (normalized) meta.model = normalized;
        else delete meta.model;
    }

    if (meta.storageKey === "") {
        delete meta.storageKey;
    }

    if (typeof meta.content === "string" && meta.content.startsWith("blob:")) {
        meta.content = "";
    }

    if (meta.status === "loading") {
        meta.status = "error";
        meta.errorDetails = LEGACY_LOADING_ERROR;
    }

    if (Array.isArray(meta.images)) {
        meta.images = meta.images
            .filter(isRecord)
            .map((image) => {
                const copy = { ...image };
                if (copy.status === "loading") {
                    copy.status = "error";
                    copy.errorDetails = LEGACY_LOADING_ERROR;
                }
                if (typeof copy.content === "string" && copy.content.startsWith("blob:")) {
                    copy.content = "";
                }
                if (copy.storageKey === "") {
                    delete copy.storageKey;
                }
                return copy;
            });
    }

    if (Array.isArray(meta.texts)) {
        meta.texts = meta.texts
            .filter(isRecord)
            .map((item) => {
                if (item.status !== "loading") return item;
                return { ...item, status: "error", errorDetails: LEGACY_LOADING_ERROR };
            });
    }

    if (meta.references !== undefined) {
        const refs = normalizeReferences(meta.references);
        if (refs) meta.references = refs;
        else delete meta.references;
    }

    return meta;
}

export function collectStorageKeys(value: unknown, keys = new Set<string>()): string[] {
    if (Array.isArray(value)) {
        for (const item of value) collectStorageKeys(item, keys);
        return Array.from(keys);
    }
    if (isRecord(value)) {
        if (typeof value.storageKey === "string" && value.storageKey.trim()) {
            keys.add(value.storageKey.trim());
        }
        for (const child of Object.values(value)) {
            collectStorageKeys(child, keys);
        }
    }
    return Array.from(keys);
}

/** 将单个 v0.20 画布项目转换为 v1 格式，不修改入参。 */
export function convertV020Project(raw: unknown): V020ProjectConvertResult {
    if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id) {
        return { kind: "failed", reason: "项目缺少有效的 id" };
    }
    if (!Array.isArray(raw.nodes) || !Array.isArray(raw.connections)) {
        return { kind: "failed", reason: "项目缺少 nodes 或 connections 数组" };
    }

    const clonedNodes: V020CanvasNodeData[] = structuredClone(raw.nodes);
    let connections: V020CanvasConnection[] = structuredClone(raw.connections);

    const isPresetId = isV020PresetProjectId(raw.id);
    if (isPresetId && isV020EntireWorkflowUnmodifiedPreset(clonedNodes, connections)) {
        return { kind: "skipped-preset" };
    }

    let nodes = clonedNodes;
    const configNodes = nodes.filter((node) => node.type === "config");
    if (configNodes.length > 0) {
        const nodesById = new Map(nodes.map((node) => [node.id, node]));
        const removedIds = new Set<string>();
        for (const cfg of configNodes) {
            const result = transferConfigToDownstream(cfg, nodesById, connections);
            for (const id of result.removedNodeIds) {
                removedIds.add(id);
                nodesById.delete(id);
            }
            connections = result.nextConnections;
        }
        if (removedIds.size > 0) {
            nodes = nodes.filter((node) => !removedIds.has(node.id));
        }
    }

    const normalizedNodes = nodes.map((node) => ({
        ...node,
        ...(node.metadata !== undefined ? { metadata: normalizeNodeMetadata(node.metadata) } : {}),
    }));

    const discardedChatSessions = Array.isArray(raw.chatSessions) ? raw.chatSessions.length : 0;
    const rawTitle = typeof raw.title === "string" && raw.title.trim() ? raw.title : "未命名画布";
    const targetId = isPresetId ? nanoid() : raw.id;
    const targetTitle = isPresetId ? (rawTitle.endsWith("（旧版）") ? rawTitle : `${rawTitle}（旧版）`) : rawTitle;
    const now = new Date().toISOString();
    const createdAt = typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : now;
    const updatedAt = typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : createdAt;

    const docCandidate = {
        schemaVersion: 1 as const,
        id: targetId,
        title: targetTitle,
        createdAt,
        updatedAt,
        nodes: normalizedNodes,
        connections,
    };

    const parsed = canvasDocumentSchema.safeParse(docCandidate);
    if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        const path = firstIssue?.path?.length ? `${firstIssue.path.join(".")}: ` : "";
        return { kind: "failed", reason: `${path}${firstIssue?.message || "项目结构校验失败"}` };
    }

    const rawBg = raw.backgroundMode as CanvasBackgroundMode | undefined;
    const backgroundMode: CanvasBackgroundMode = rawBg && VALID_BACKGROUND_MODES.has(rawBg)
        ? rawBg
        : initialPreferences.backgroundMode;
    const rawVp = raw.viewport;
    const viewport = isRecord(rawVp) &&
        typeof rawVp.x === "number" && Number.isFinite(rawVp.x) &&
        typeof rawVp.y === "number" && Number.isFinite(rawVp.y) &&
        typeof rawVp.k === "number" && Number.isFinite(rawVp.k) && rawVp.k > 0
        ? { x: rawVp.x, y: rawVp.y, k: rawVp.k }
        : { ...initialPreferences.viewport };

    const project: CanvasProject = {
        ...parsed.data,
        viewport,
        backgroundMode,
        showImageInfo: Boolean(raw.showImageInfo),
    };

    return {
        kind: "ok",
        project,
        storageKeys: collectStorageKeys(parsed.data.nodes),
        discardedChatSessions,
    };
}

function cleanMediaDataUrl(data: Record<string, any>, urlField: "dataUrl" | "url"): Record<string, any> {
    const next = { ...data };
    const storageKey = typeof next.storageKey === "string" && next.storageKey.trim() ? next.storageKey.trim() : undefined;
    if (storageKey) next.storageKey = storageKey;
    else delete next.storageKey;

    const rawUrl = typeof next[urlField] === "string" ? next[urlField] : "";
    const serverUrl = typeof next.serverUrl === "string" && !next.serverUrl.startsWith("blob:") ? next.serverUrl : "";
    if (rawUrl.startsWith("blob:")) {
        next[urlField] = !storageKey && serverUrl ? serverUrl : "";
    } else if (!rawUrl && !storageKey && serverUrl) {
        next[urlField] = serverUrl;
    }
    delete next.serverUrl;
    if (typeof next.mimeType !== "string") next.mimeType = "";
    if (typeof next.width !== "number") next.width = 0;
    if (typeof next.height !== "number") next.height = 0;
    if (typeof next.bytes !== "number") next.bytes = 0;
    return next;
}

export function convertV020Asset(raw: unknown): { kind: "ok"; asset: StoredAsset; storageKeys: string[] } | { kind: "failed"; reason: string } {
    if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id) {
        return { kind: "failed", reason: "资产缺少 id" };
    }
    const base: Record<string, any> = {
        id: raw.id,
        title: typeof raw.title === "string" ? raw.title : "",
        coverUrl: typeof raw.coverUrl === "string" && !raw.coverUrl.startsWith("blob:") ? raw.coverUrl : "",
        createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
        ...(typeof raw.folderId === "string" && raw.folderId ? { folderId: raw.folderId } : {}),
        ...(typeof raw.source === "string" ? { source: raw.source } : {}),
        ...(typeof raw.note === "string" ? { note: raw.note } : {}),
        ...(isRecord(raw.metadata) ? { metadata: raw.metadata } : {}),
        kind: raw.kind,
        data: isRecord(raw.data) ? { ...raw.data } : {},
    };

    if (base.kind === "image") {
        base.data = cleanMediaDataUrl(base.data, "dataUrl");
    } else if (base.kind === "video" || base.kind === "audio") {
        base.data = cleanMediaDataUrl(base.data, "url");
    }

    const parsed = assetSchema.safeParse(base);
    if (!parsed.success) {
        return { kind: "failed", reason: parsed.error.issues[0]?.message || "资产校验失败" };
    }
    return {
        kind: "ok",
        asset: parsed.data,
        storageKeys: collectStorageKeys(parsed.data),
    };
}

function cleanLogReference(ref: unknown): Record<string, any> | null {
    if (!isRecord(ref)) return null;
    const storageKey = typeof ref.storageKey === "string" && ref.storageKey.trim() ? ref.storageKey.trim() : undefined;
    const rawDataUrl = typeof ref.dataUrl === "string" && !ref.dataUrl.startsWith("blob:") ? ref.dataUrl : undefined;
    const rawUrl = typeof ref.url === "string" && !ref.url.startsWith("blob:") ? ref.url : undefined;
    if (!storageKey && !rawDataUrl && !rawUrl) return null;
    return {
        id: typeof ref.id === "string" ? ref.id : nanoid(),
        name: typeof ref.name === "string" ? ref.name : "",
        type: typeof ref.type === "string" ? ref.type : "",
        ...(storageKey ? { storageKey } : {}),
        ...(rawUrl ? { url: rawUrl } : {}),
        ...(rawDataUrl ? { dataUrl: rawDataUrl } : {}),
    };
}

function cleanLogOutputMedia(item: unknown, urlField: "dataUrl" | "url"): Record<string, any> | null {
    if (!isRecord(item)) return null;
    const storageKey = typeof item.storageKey === "string" && item.storageKey.trim() ? item.storageKey.trim() : undefined;
    const rawUrl = typeof item[urlField] === "string" && !item[urlField].startsWith("blob:") ? item[urlField] : undefined;
    const serverUrl = typeof item.serverUrl === "string" && !item.serverUrl.startsWith("blob:") ? item.serverUrl : undefined;
    const usableUrl = rawUrl || serverUrl;
    if (!storageKey && !usableUrl) return null;
    return {
        id: typeof item.id === "string" ? item.id : nanoid(),
        ...(storageKey ? { storageKey } : {}),
        ...(!storageKey && usableUrl ? { [urlField]: usableUrl } : {}),
        width: typeof item.width === "number" ? item.width : 0,
        height: typeof item.height === "number" ? item.height : 0,
        bytes: typeof item.bytes === "number" ? item.bytes : 0,
        mimeType: typeof item.mimeType === "string" ? item.mimeType : "",
        durationMs: typeof item.durationMs === "number" ? item.durationMs : 0,
    };
}

export function convertV020Log(
    kind: "image" | "video",
    raw: unknown,
): { kind: "ok"; record: Record<string, any>; storageKeys: string[] } | { kind: "failed"; reason: string } {
    if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id) {
        return { kind: "failed", reason: "记录缺少 id" };
    }
    const rawConfig = isRecord(raw.config) ? raw.config : {};
    const topModel = normalizeV020ModelValue(raw.model) ?? "";
    const configModel = normalizeV020ModelValue(rawConfig.model) ?? topModel;
    const references = Array.isArray(raw.references)
        ? raw.references.map(cleanLogReference).filter((item): item is Record<string, any> => Boolean(item))
        : [];

    const status = raw.status === "pending"
        ? "interrupted"
        : raw.status === "success" || raw.status === "failed" || raw.status === "interrupted"
            ? raw.status
            : "failed";

    const common = {
        id: raw.id,
        createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
        title: typeof raw.title === "string" ? raw.title : "",
        time: typeof raw.time === "string" ? raw.time : "",
        prompt: typeof raw.prompt === "string" ? raw.prompt : "",
        model: topModel || configModel,
        references,
        durationMs: typeof raw.durationMs === "number" ? raw.durationMs : 0,
        size: typeof raw.size === "string" ? raw.size : "",
        status,
    };

    if (kind === "image") {
        const images = Array.isArray(raw.images)
            ? raw.images.map((item) => cleanLogOutputMedia(item, "dataUrl")).filter((item): item is Record<string, any> => Boolean(item))
            : [];
        const candidate = {
            ...common,
            config: {
                model: configModel,
                size: typeof rawConfig.size === "string" ? rawConfig.size : common.size,
                imageModel: normalizeV020ModelValue(rawConfig.imageModel) ?? configModel,
                quality: typeof rawConfig.quality === "string" ? rawConfig.quality : "",
                count: String(rawConfig.count ?? raw.imageCount ?? 1),
            },
            successCount: typeof raw.successCount === "number" ? raw.successCount : images.length,
            failCount: typeof raw.failCount === "number" ? raw.failCount : 0,
            imageCount: typeof raw.imageCount === "number" ? raw.imageCount : images.length,
            quality: typeof raw.quality === "string" ? raw.quality : "",
            images,
        };
        const parsed = generationRecordSchemas.image.safeParse(candidate);
        if (!parsed.success) {
            return { kind: "failed", reason: parsed.error.issues[0]?.message || "图片记录校验失败" };
        }
        return { kind: "ok", record: parsed.data, storageKeys: collectStorageKeys(parsed.data) };
    }

    const cleanedVideo = raw.video ? cleanLogOutputMedia(raw.video, "url") : undefined;
    const candidate = {
        ...common,
        config: {
            model: configModel,
            size: typeof rawConfig.size === "string" ? rawConfig.size : common.size,
            videoModel: normalizeV020ModelValue(rawConfig.videoModel) ?? configModel,
            vquality: typeof rawConfig.vquality === "string" ? rawConfig.vquality : "",
            videoSeconds: typeof rawConfig.videoSeconds === "string" ? rawConfig.videoSeconds : "",
            videoGenerateAudio: typeof rawConfig.videoGenerateAudio === "string" ? rawConfig.videoGenerateAudio : "",
            videoWatermark: typeof rawConfig.videoWatermark === "string" ? rawConfig.videoWatermark : "",
            videoMode: typeof rawConfig.videoMode === "string" ? rawConfig.videoMode : "",
        },
        resolution: typeof raw.resolution === "string" ? raw.resolution : "",
        seconds: typeof raw.seconds === "string" ? raw.seconds : "",
        ...(cleanedVideo ? { video: cleanedVideo } : {}),
    };
    const parsed = generationRecordSchemas.video.safeParse(candidate);
    if (!parsed.success) {
        return { kind: "failed", reason: parsed.error.issues[0]?.message || "视频记录校验失败" };
    }
    return { kind: "ok", record: parsed.data, storageKeys: collectStorageKeys(parsed.data) };
}

export function createBrowserLegacySource(): LegacySource {
    const stores = new Map<string, LocalForage>();
    const open = (storeName: string) => {
        let instance = stores.get(storeName);
        if (!instance) {
            instance = localforage.createInstance({ name: LEGACY_DB_NAME, storeName, driver: localforage.INDEXEDDB });
            stores.set(storeName, instance);
        }
        return instance;
    };
    const exists = async (): Promise<boolean> => {
        if (typeof indexedDB === "undefined") return false;
        if (typeof indexedDB.databases === "function") {
            try {
                const list = await indexedDB.databases();
                return list.some((item) => item.name === LEGACY_DB_NAME);
            } catch {
                // 回退到只读试探打开
            }
        }
        const db = await openDatabase(LEGACY_DB_NAME).catch(() => null);
        if (!db) return false;
        db.close();
        return true;
    };
    return {
        exists,
        ownerId: () => (typeof window !== "undefined" ? window.localStorage.getItem(LEGACY_OWNER_STORAGE_KEY) : null),
        readState: async (key) => {
            if (!(await exists())) return null;
            return (await open("app_state").getItem<string>(key).catch(() => null)) ?? null;
        },
        iterateStore: async <T,>(storeName: string, fn: (value: T, key: string) => void | Promise<void>) => {
            if (!(await exists())) return;
            const rows: Array<[string, T]> = [];
            await open(storeName).iterate<T, void>((value, key) => {
                rows.push([key, value]);
            }).catch(() => undefined);
            for (const [key, value] of rows) {
                await fn(value, key);
            }
        },
        readBlob: async (storeName, key) => {
            if (!(await exists())) return null;
            const raw = await open(storeName).getItem<unknown>(key).catch(() => null);
            return raw instanceof Blob ? raw : null;
        },
    };
}

function emptyReport(): V020MigrationReport {
    return {
        projects: { migrated: 0, skippedPreset: 0, skippedExisting: 0, failed: [] },
        assets: { migrated: 0, skippedExisting: 0, failed: 0 },
        logs: { imageMigrated: 0, videoMigrated: 0, skippedExisting: 0, failed: 0 },
        blobs: { copied: 0, skippedExisting: 0, failed: 0 },
        discardedChatSessions: 0,
    };
}

async function waitForStoreHydration(store: MigrationStoreApi): Promise<void> {
    if (store.getState().hydrated || !store.subscribe) return;
    await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
            unsubscribe();
            resolve();
        }, 3000);
        const unsubscribe = store.subscribe!((state) => {
            if (!state.hydrated) return;
            clearTimeout(timeout);
            unsubscribe();
            resolve();
        });
    });
}

function parseJsonSafe<T>(raw: string | null): T | null {
    if (!raw) return null;
    try {
        return JSON.parse(raw) as T;
    } catch {
        return null;
    }
}

async function copyLegacyBlob(
    key: string,
    source: LegacySource,
    report: V020MigrationReport,
): Promise<void> {
    const isImage = key.startsWith("image:");
    const primaryTarget = isImage ? storage.images : storage.media;
    const primaryLegacyStore = isImage ? "image_files" : "media_files";
    const fallbackLegacyStore = isImage ? "media_files" : "image_files";

    try {
        if (await primaryTarget.getItem(key) !== null) {
            report.blobs.skippedExisting += 1;
            return;
        }
        let blob = await source.readBlob(primaryLegacyStore, key);
        let targetCollection = primaryTarget;
        if (!blob) {
            blob = await source.readBlob(fallbackLegacyStore, key);
            if (blob && !isImage) {
                targetCollection = storage.images;
            }
        }
        if (!blob) {
            report.blobs.failed += 1;
            return;
        }
        if (await targetCollection.getItem(key) !== null) {
            report.blobs.skippedExisting += 1;
            return;
        }
        await targetCollection.setItem(key, blob);
        report.blobs.copied += 1;

        if (isImage) {
            try {
                const preview = await source.readBlob("image_previews", key);
                if (preview && await storage.previews.getItem(key) === null) {
                    await storage.previews.setItem(key, preview);
                }
            } catch {
                // 缩略图复制失败时，展示阶段会回退读取原图。
            }
        }
    } catch {
        report.blobs.failed += 1;
    }
}

async function mergeAssetsIntoV1Storage(assetsToAdd: StoredAsset[]): Promise<void> {
    if (!assetsToAdd.length) return;
    const raw = await storage.state.getItem<string>(assetLibraryKey);
    const parsed = parseJsonSafe<unknown>(raw);
    let existingAssets: StoredAsset[] = [];
    if (parsed !== null) {
        const checked = assetLibrarySchema.safeParse(parsed);
        if (checked.success) {
            existingAssets = checked.data.state.assets;
        }
    }
    const existingIds = new Set(existingAssets.map((item) => item.id));
    const uniqueNew = assetsToAdd.filter((item) => {
        if (existingIds.has(item.id)) return false;
        existingIds.add(item.id);
        return true;
    });
    if (!uniqueNew.length) return;
    const nextLibrary = applyAssetEdits(parsed, { put: uniqueNew, remove: [] });
    await storage.state.setItem(assetLibraryKey, JSON.stringify(nextLibrary));
}

async function resolveDefaultStore(): Promise<MigrationStoreApi> {
    const mod = await import("@workbench/stores/canvas/use-canvas-store");
    return mod.useCanvasStore;
}

/** 将本机旧库（infinite-canvas）数据按账号归属一次性迁移到当前用户的 v1 数据库。 */
export async function migrateV020LocalData(options: {
    userId: number | string;
    store?: MigrationStoreApi;
    source?: LegacySource;
}): Promise<V020MigrationReport | null> {
    const existingMarker = await storage.preferences.getItem<V020MigrationMarker>(V020_MIGRATION_PREFERENCE_KEY);
    if (existingMarker?.version === 1) return null;

    const source = options.source ?? createBrowserLegacySource();
    if (!(await source.exists())) return null;
    if (source.ownerId() !== String(options.userId)) return null;

    const store = options.store ?? (await resolveDefaultStore());
    await waitForStoreHydration(store);

    const state = store.getState();
    if (Object.keys(state.projectDeletions).length > 0) {
        return null;
    }

    const report = emptyReport();
    const collectedBlobKeys = new Set<string>();

    const rawCanvasText = await source.readState(LEGACY_CANVAS_STORE_KEY);
    const parsedCanvas = parseJsonSafe<{ state?: { projects?: unknown[]; deletedProjects?: unknown[] } }>(rawCanvasText);
    const legacyProjects = Array.isArray(parsedCanvas?.state?.projects) ? parsedCanvas!.state!.projects : [];

    const existingProjectIds = new Set(state.projects.map((p) => p.id));
    const convertedProjects: CanvasProject[] = [];

    for (const rawProject of legacyProjects) {
        const rawId = isRecord(rawProject) && typeof rawProject.id === "string" ? rawProject.id : "(unknown)";
        const rawTitle = isRecord(rawProject) && typeof rawProject.title === "string" ? rawProject.title : "未命名画布";

        if (!isV020PresetProjectId(rawId) && existingProjectIds.has(rawId)) {
            report.projects.skippedExisting += 1;
            continue;
        }
        if (isV020PresetProjectId(rawId) && existingProjectIds.has(rawId)) {
            // 若新库已存在同名预设，仅当改动过才改 ID 并入；未改动直接跳过。
            const check = convertV020Project(rawProject);
            if (check.kind === "skipped-preset") {
                report.projects.skippedPreset += 1;
                continue;
            }
            if (check.kind === "failed") {
                report.projects.failed.push({ id: rawId, title: rawTitle, reason: check.reason });
                continue;
            }
            convertedProjects.push(check.project);
            check.storageKeys.forEach((key) => collectedBlobKeys.add(key));
            report.discardedChatSessions += check.discardedChatSessions;
            report.projects.migrated += 1;
            continue;
        }

        const result = convertV020Project(rawProject);
        if (result.kind === "skipped-preset") {
            report.projects.skippedPreset += 1;
            continue;
        }
        if (result.kind === "failed") {
            report.projects.failed.push({ id: rawId, title: rawTitle, reason: result.reason });
            continue;
        }
        if (existingProjectIds.has(result.project.id)) {
            report.projects.skippedExisting += 1;
            continue;
        }
        existingProjectIds.add(result.project.id);
        convertedProjects.push(result.project);
        result.storageKeys.forEach((key) => collectedBlobKeys.add(key));
        report.discardedChatSessions += result.discardedChatSessions;
        report.projects.migrated += 1;
    }

    if (convertedProjects.length > 0) {
        const deletedProjects: CanvasDeletedProject[] = [...state.deletedProjects];
        try {
            state.replaceProjects([...state.projects, ...convertedProjects], deletedProjects);
        } catch {
            // replaceProjects 失败时不写迁移标记，下次启动可重试。
            return null;
        }
    }

    const rawAssetText = await source.readState(LEGACY_ASSET_STORE_KEY);
    const parsedAssets = parseJsonSafe<{ state?: { assets?: unknown[] } }>(rawAssetText);
    const legacyAssets = Array.isArray(parsedAssets?.state?.assets) ? parsedAssets!.state!.assets : [];
    const convertedAssets: StoredAsset[] = [];

    const existingLibRaw = await storage.state.getItem<string>(assetLibraryKey);
    const existingLibParsed = parseJsonSafe<{ state?: { assets?: Array<{ id: string }> } }>(existingLibRaw);
    const existingAssetIds = new Set(
        Array.isArray(existingLibParsed?.state?.assets) ? existingLibParsed!.state!.assets.map((a) => a.id) : [],
    );

    for (const rawAsset of legacyAssets) {
        const assetId = isRecord(rawAsset) && typeof rawAsset.id === "string" ? rawAsset.id : "";
        if (assetId && existingAssetIds.has(assetId)) {
            report.assets.skippedExisting += 1;
            continue;
        }
        const converted = convertV020Asset(rawAsset);
        if (converted.kind === "failed") {
            report.assets.failed += 1;
            continue;
        }
        existingAssetIds.add(converted.asset.id);
        convertedAssets.push(converted.asset);
        converted.storageKeys.forEach((key) => collectedBlobKeys.add(key));
        report.assets.migrated += 1;
    }

    await mergeAssetsIntoV1Storage(convertedAssets);
    if (!options.store && convertedAssets.length > 0) {
        const assetMod = await import("@workbench/stores/use-asset-store").catch(() => null);
        if (assetMod?.useAssetStore.getState().hydrated) {
            await assetMod.useAssetStore.persist.rehydrate();
        }
    }

    await source.iterateStore("image_generation_logs", async (rawLog) => {
        const logId = isRecord(rawLog) && typeof rawLog.id === "string" ? rawLog.id : "";
        if (logId && await storage.imageRecords.getItem(logId) !== null) {
            report.logs.skippedExisting += 1;
            return;
        }
        const converted = convertV020Log("image", rawLog);
        if (converted.kind === "failed") {
            report.logs.failed += 1;
            return;
        }
        await storage.imageRecords.setItem(converted.record.id, converted.record);
        converted.storageKeys.forEach((key) => collectedBlobKeys.add(key));
        report.logs.imageMigrated += 1;
    });

    await source.iterateStore("video_generation_logs", async (rawLog) => {
        const logId = isRecord(rawLog) && typeof rawLog.id === "string" ? rawLog.id : "";
        if (logId && await storage.videoRecords.getItem(logId) !== null) {
            report.logs.skippedExisting += 1;
            return;
        }
        const converted = convertV020Log("video", rawLog);
        if (converted.kind === "failed") {
            report.logs.failed += 1;
            return;
        }
        await storage.videoRecords.setItem(converted.record.id, converted.record);
        converted.storageKeys.forEach((key) => collectedBlobKeys.add(key));
        report.logs.videoMigrated += 1;
    });

    for (const key of collectedBlobKeys) {
        await copyLegacyBlob(key, source, report);
    }

    const marker: V020MigrationMarker = {
        version: 1,
        completedAt: new Date().toISOString(),
        report,
    };
    await storage.preferences.setItem(V020_MIGRATION_PREFERENCE_KEY, marker);
    return report;
}

export type LegacyServerConversionSummary = {
    converted: number;
    skippedPreset: number;
    failed: V020MigrationFailedItem[];
};

/** 转换服务端拉取到的不兼容旧格式项目；若服务端较新则并入本地并登记服务端版本。 */
export async function convertLegacyServerProjects(storeOverride?: MigrationStoreApi): Promise<LegacyServerConversionSummary> {
    const legacyList = getLegacyServerProjects();
    if (!legacyList.length) {
        return { converted: 0, skippedPreset: 0, failed: [] };
    }

    const store = storeOverride ?? (await resolveDefaultStore());
    await waitForStoreHydration(store);
    const state = store.getState();
    if (Object.keys(state.projectDeletions).length > 0) {
        return { converted: 0, skippedPreset: 0, failed: [] };
    }

    const nextProjects = [...state.projects];
    const indexById = new Map(nextProjects.map((project, index) => [project.id, index]));
    const summary: LegacyServerConversionSummary = { converted: 0, skippedPreset: 0, failed: [] };
    const convertedMetaToRegister: Array<{ id: string; revision: number }> = [];
    let projectsChanged = false;

    for (const entry of legacyList) {
        const revision = entry.meta.revision ?? 0;
        const result = convertV020Project(entry.data);
        if (result.kind === "skipped-preset") {
            convertedMetaToRegister.push({ id: entry.meta.id, revision });
            summary.skippedPreset += 1;
            continue;
        }
        if (result.kind === "failed") {
            summary.failed.push({
                id: entry.meta.id,
                title: entry.meta.title || "未命名画布",
                reason: result.reason,
            });
            continue;
        }

        const convertedProject = result.project;
        const existingIndex = indexById.get(convertedProject.id);
        if (existingIndex === undefined) {
            indexById.set(convertedProject.id, nextProjects.length);
            nextProjects.push(convertedProject);
            projectsChanged = true;
            convertedMetaToRegister.push({ id: entry.meta.id, revision });
            summary.converted += 1;
            continue;
        }

        const local = nextProjects[existingIndex];
        const serverTime = Date.parse(convertedProject.updatedAt);
        const localTime = Date.parse(local.updatedAt);
        if (!Number.isNaN(serverTime) && (Number.isNaN(localTime) || serverTime > localTime)) {
            nextProjects[existingIndex] = convertedProject;
            projectsChanged = true;
        }
        convertedMetaToRegister.push({ id: entry.meta.id, revision });
        summary.converted += 1;
    }

    if (projectsChanged) {
        state.replaceProjects(nextProjects, state.deletedProjects);
    }
    for (const item of convertedMetaToRegister) {
        await registerLegacyServerCloudMeta(item.id, item.revision);
    }
    if (convertedMetaToRegister.length > 0) {
        scheduleCanvasSync(
            nextProjects,
            state.deletedProjects.map(({ id }) => id),
        );
    }

    return summary;
}

/** 将旧库（infinite-canvas）的完整原始数据与预估转换报告打包导出为 ZIP。 */
export async function exportV020LegacyZip(source: LegacySource = createBrowserLegacySource()): Promise<boolean> {
    if (!(await source.exists())) return false;

    const files: Record<string, Uint8Array> = {};
    const rawCanvas = await source.readState(LEGACY_CANVAS_STORE_KEY);
    const rawAssets = await source.readState(LEGACY_ASSET_STORE_KEY);
    if (rawCanvas !== null) files["canvas_store.json"] = strToU8(rawCanvas);
    if (rawAssets !== null) files["asset_store.json"] = strToU8(rawAssets);

    const imageLogs: unknown[] = [];
    await source.iterateStore("image_generation_logs", (value) => {
        imageLogs.push(value);
    });
    files["image_generation_logs.json"] = strToU8(JSON.stringify(imageLogs, null, 2));

    const videoLogs: unknown[] = [];
    await source.iterateStore("video_generation_logs", (value) => {
        videoLogs.push(value);
    });
    files["video_generation_logs.json"] = strToU8(JSON.stringify(videoLogs, null, 2));

    for (const storeName of ["image_files", "image_previews", "media_files"] as const) {
        await source.iterateStore<unknown>(storeName, async (value, key) => {
            if (!(value instanceof Blob)) return;
            const buffer = new Uint8Array(await value.arrayBuffer());
            const safeKey = key.replace(/:/g, "_").replace(/[/\\]/g, "_");
            files[`blobs/${storeName}/${safeKey}.bin`] = buffer;
        });
    }

    const existingMarker = await storage.preferences.getItem<V020MigrationMarker>(V020_MIGRATION_PREFERENCE_KEY).catch(() => null);
    let reportData: unknown = existingMarker?.report;
    if (!reportData) {
        const preview = emptyReport();
        const parsedCanvas = parseJsonSafe<{ state?: { projects?: unknown[] } }>(rawCanvas);
        const list = Array.isArray(parsedCanvas?.state?.projects) ? parsedCanvas!.state!.projects : [];
        for (const item of list) {
            const res = convertV020Project(item);
            if (res.kind === "skipped-preset") preview.projects.skippedPreset += 1;
            else if (res.kind === "failed") {
                preview.projects.failed.push({
                    id: isRecord(item) && typeof item.id === "string" ? item.id : "(unknown)",
                    title: isRecord(item) && typeof item.title === "string" ? item.title : "未命名画布",
                    reason: res.reason,
                });
            } else {
                preview.projects.migrated += 1;
                preview.discardedChatSessions += res.discardedChatSessions;
            }
        }
        reportData = preview;
    }
    files["report.json"] = strToU8(JSON.stringify(reportData, null, 2));

    const archive = zipSync(files, { level: 1 });
    const copy = new Uint8Array(archive.byteLength);
    copy.set(archive);
    const blob = new Blob([copy], { type: "application/zip" });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ciyuan-canvas-v020-backup-${dateStamp}.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
}
