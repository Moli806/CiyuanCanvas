import { canvasDocumentSchema } from "@infinite-canvas/shared/canvas/schema/canvas";
import type { StorageCollection } from "@infinite-canvas/shared/storage";
import { assetSchema, generationRecordSchemas } from "@infinite-canvas/shared/sync-records";
import { createImageThumbnail } from "@workbench/lib/image-thumbnail";
import { storage } from "@workbench/services/storage/runtime";
import type { CanvasDeletedProject, CanvasProject } from "@workbench/stores/canvas/use-canvas-store";
import type { Asset } from "@workbench/stores/use-asset-store";
import { projectBackupData, type BackupData, type BackupLog } from "./backup-data";
import { uploadCanvasAsset } from "./catalog";
import { getCanvasLocalSessionEpoch } from "./image-attempts";
import { convertV020Asset, convertV020Log, convertV020Project } from "./migrate-v020";
import { PRESET_ASSETS } from "./preset-workflow";
import { getCanvasCloudRevision, pullAndMergeCanvasProjects, syncCanvasProjectsNow } from "./project-sync";
import { registerCiyuanSessionReset } from "./session";
import { useCiyuanStore } from "./store";
import { downloadWebdavFile, uploadWebdavFile, webdavFileHasSize, type WebdavProfile } from "./webdav-client";

export type BackupProgressEvent = { stage: string; current?: number; total?: number };
export type BackupTransferSummary = {
    syncedAt: string;
    projects: number;
    assets: number;
    imageLogs: number;
    videoLogs: number;
    audioLogs: number;
    model3dLogs: number;
    files: number;
    missingFiles: number;
};

type Progress = (event: BackupProgressEvent) => void;
type BackupFile = { mime: string; bytes: number };
type ManifestV2 = {
    app: "ciyuan-canvas";
    version: 2;
    ownerId: number;
    syncedAt: string;
    data: {
        projects: Record<string, unknown>[];
        assets: Record<string, unknown>[];
        imageLogs: BackupLog[];
        videoLogs: BackupLog[];
    };
    files: Record<string, BackupFile>;
    sources?: Record<string, string>;
    missingFiles: number;
};
type ManifestV3 = {
    app: "ciyuan-canvas";
    version: 3;
    format: "v1";
    ownerId: number;
    syncedAt: string;
    data: BackupData;
    files: Record<string, BackupFile>;
    sources?: Record<string, string>;
    missingFiles: number;
};
type Manifest = ManifestV2 | ManifestV3;
type Session = { ownerId: number; path: string; signal: AbortSignal; catalog: Set<string>; epoch: number; check: () => void };
type Source = { url: string; storageKey: string; fallback: string };

const ownerKey = "ciyuan-canvas-owner";
const serverMedia = /^\/canvas-assets\/[a-f0-9]{32}\.(png|jpg|webp|gif|mp4|webm|mov|mp3|wav|m4a|ogg|glb)$/;
const taskArtifactPath = /^\/v1\/tasks\/[^/]+\/artifacts\/[^/]+\/content$/;
const localKey = /^(image|video|audio|model3d|file|video-reference|audio-reference):[\w-]+$/;
const digestPattern = /^[a-f0-9]{64}$/;
const presetPaths = new Set<string>(Object.values(PRESET_ASSETS).map(({ url }) => url));
const mimeExtensions: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/ogg": "ogg",
    "model/gltf-binary": "glb",
};

const stageLabels = {
    preparing: "准备备份或恢复",
    media: "处理媒体文件",
    writing: "保存备份清单",
    restoring: "恢复个人作品",
} as const;

const errorTexts = {
    noBackup: "当前词元账号在这个目录里还没有备份",
    invalid: "备份格式或内容有误，无法恢复",
    wrongOwner: "这份备份属于其他词元账号",
    sessionChanged: "登录账号已变更，请重新操作",
    missingMedia: "备份中有文件缺失或损坏，无法完整恢复",
    cloudIncomplete: "部分画布未能保存到服务器，请重试",
    storeBusy: "本地画布尚未准备就绪或正在删除中，请稍后重试",
} as const;

type BackupCanvasStore = {
    hydrated: boolean;
    loadError: string;
    projects: CanvasProject[];
    deletedProjects: CanvasDeletedProject[];
    projectDeletions: Record<string, unknown>;
    replaceProjects: (projects: CanvasProject[], deletedProjects?: CanvasDeletedProject[]) => void;
    flush: (id?: string) => Promise<void>;
    load?: () => Promise<void>;
};

type BackupAssetStore = {
    hydrated: boolean;
    loadError: string;
    assets: Asset[];
    replaceAssets: (assets: Asset[], synced?: boolean) => Promise<void>;
    flushAssetWrites: () => Promise<void>;
    rehydrate?: () => Promise<void>;
};

type BackupSessionProvider = {
    getState: () => { user: { id: number } | null; status: string; models: Array<{ id: string }> };
    subscribe: (listener: (state: { user: { id: number } | null; status: string }) => void) => () => void;
};

export type PersonalBackupContextOverride = {
    canvasStore?: BackupCanvasStore;
    assetStore?: BackupAssetStore;
    ciyuanStore?: BackupSessionProvider;
    images?: Pick<StorageCollection, "getItem" | "setItem">;
    previews?: Pick<StorageCollection, "getItem" | "setItem">;
    media?: Pick<StorageCollection, "getItem" | "setItem">;
    imageRecords?: Pick<StorageCollection, "getItem" | "setItem" | "iterate">;
    videoRecords?: Pick<StorageCollection, "getItem" | "setItem" | "iterate">;
    audioRecords?: Pick<StorageCollection, "getItem" | "setItem" | "iterate">;
    model3dRecords?: Pick<StorageCollection, "getItem" | "setItem" | "iterate">;
    pullProjects?: (options?: { requireComplete?: boolean }) => Promise<number>;
    syncProjectsNow?: (projects: CanvasProject[], deletedIds: string[]) => Promise<void>;
    getCloudRevision?: (id: string) => Promise<number | undefined>;
    uploadAsset?: (source: string | Blob, name: string, signal?: AbortSignal, assetSource?: "generated") => Promise<string>;
    makeThumbnail?: (blob: Blob) => Promise<Blob | null | undefined>;
    dav?: {
        downloadWebdavFile: typeof downloadWebdavFile;
        uploadWebdavFile: typeof uploadWebdavFile;
        webdavFileHasSize: typeof webdavFileHasSize;
    };
};

let contextOverride: PersonalBackupContextOverride | null = null;

/** 仅供测试注入内存存储与桩接口。 */
export function bindPersonalBackupContext(override: PersonalBackupContextOverride | null) {
    contextOverride = override;
}

async function resolveCanvasStore(): Promise<BackupCanvasStore> {
    if (contextOverride?.canvasStore) return contextOverride.canvasStore;
    const { useCanvasStore } = await import("@workbench/stores/canvas/use-canvas-store");
    const state = useCanvasStore.getState();
    return {
        get hydrated() { return useCanvasStore.getState().hydrated; },
        get loadError() { return useCanvasStore.getState().loadError; },
        get projects() { return useCanvasStore.getState().projects; },
        get deletedProjects() { return useCanvasStore.getState().deletedProjects; },
        get projectDeletions() { return useCanvasStore.getState().projectDeletions; },
        replaceProjects: (projects, deleted) => useCanvasStore.getState().replaceProjects(projects, deleted),
        flush: (id) => useCanvasStore.getState().flush(id),
        load: state.load,
    };
}

async function resolveAssetStore(): Promise<BackupAssetStore> {
    if (contextOverride?.assetStore) return contextOverride.assetStore;
    const { flushAssetWrites, useAssetStore } = await import("@workbench/stores/use-asset-store");
    return {
        get hydrated() { return useAssetStore.getState().hydrated; },
        get loadError() { return useAssetStore.getState().loadError; },
        get assets() { return useAssetStore.getState().assets; },
        replaceAssets: (assets, synced) => useAssetStore.getState().replaceAssets(assets, synced),
        flushAssetWrites,
        rehydrate: async () => {
            if (!useAssetStore.persist.hasHydrated()) await useAssetStore.persist.rehydrate();
        },
    };
}

function resolveImagesCollection() {
    return contextOverride?.images ?? storage.images;
}

function resolvePreviewsCollection() {
    return contextOverride?.previews ?? storage.previews;
}

function resolveMediaCollection() {
    return contextOverride?.media ?? storage.media;
}

function resolveRecordCollection(kind: "image" | "video" | "audio" | "model3d") {
    if (kind === "image") return contextOverride?.imageRecords ?? storage.imageRecords;
    if (kind === "video") return contextOverride?.videoRecords ?? storage.videoRecords;
    if (kind === "audio") return contextOverride?.audioRecords ?? storage.audioRecords;
    return contextOverride?.model3dRecords ?? storage.model3dRecords;
}

function resolveCiyuanStore(): BackupSessionProvider {
    return contextOverride?.ciyuanStore ?? useCiyuanStore;
}

async function digest(blob: Blob) {
    const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sitePath(value: string) {
    if (!value) return "";
    try {
        const origin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "https://ciyuanweb.cn";
        const host = typeof window !== "undefined" && window.location?.hostname ? window.location.hostname : "ciyuanweb.cn";
        const url = new URL(value, origin);
        const ciyuan = ["ciyuanweb.cn", "www.ciyuanweb.cn"];
        if (url.origin !== origin && !(ciyuan.includes(host) && ciyuan.includes(url.hostname) && url.protocol === "https:" && !url.port)) {
            return "";
        }
        return url.pathname;
    } catch {
        return "";
    }
}

function siteTaskArtifactTarget(value: string) {
    if (!value) return "";
    try {
        const origin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "https://ciyuanweb.cn";
        const host = typeof window !== "undefined" && window.location?.hostname ? window.location.hostname : "ciyuanweb.cn";
        const url = new URL(value, origin);
        const ciyuan = ["ciyuanweb.cn", "www.ciyuanweb.cn"];
        if (url.origin !== origin && !(ciyuan.includes(host) && ciyuan.includes(url.hostname) && url.protocol === "https:" && !url.port)) {
            return "";
        }
        if (!taskArtifactPath.test(url.pathname) || !url.searchParams.get("access")?.trim()) return "";
        return `${url.pathname}${url.search}`;
    } catch {
        return "";
    }
}

async function readBlobFromStorage(key: string): Promise<Blob | null> {
    if (key.startsWith("image:")) return (await resolveImagesCollection().getItem<Blob>(key)) ?? null;
    return (await resolveMediaCollection().getItem<Blob>(key)) ?? null;
}

async function writeBlobToStorage(key: string, blob: Blob, makeThumb: (b: Blob) => Promise<Blob | null | undefined>) {
    if (key.startsWith("image:")) {
        const images = resolveImagesCollection();
        const previews = resolvePreviewsCollection();
        const existing = await images.getItem<Blob>(key);
        if (existing?.size !== blob.size) {
            await images.setItem(key, blob);
        }
        const hasPreview = await previews.getItem<Blob>(key);
        if (!hasPreview) {
            try {
                const thumb = await makeThumb(blob);
                if (thumb) await previews.setItem(key, thumb);
            } catch {
                // 缩略图生成失败不阻断恢复。
            }
        }
    } else {
        const media = resolveMediaCollection();
        const existing = await media.getItem<Blob>(key);
        if (existing?.size !== blob.size) {
            await media.setItem(key, blob);
        }
    }
}

async function sourceBlob(source: Source, signal: AbortSignal) {
    let blob = localKey.test(source.storageKey) ? await readBlobFromStorage(source.storageKey) : null;
    for (const candidate of [source.url, source.fallback]) {
        if (blob?.size) break;
        const path = sitePath(candidate);
        const artifactTarget = siteTaskArtifactTarget(candidate);
        const url = serverMedia.test(path) ? path : artifactTarget || (/^(data:(image|video|audio|model)\/|blob:)/i.test(candidate) ? candidate : "");
        if (!url) continue;
        signal.throwIfAborted();
        const isServerFetch = serverMedia.test(path) || Boolean(artifactTarget);
        const response = await fetch(url, { credentials: "omit", redirect: "error", signal }).catch((error) => {
            if (signal.aborted || isServerFetch) throw error;
            return null;
        });
        if (!response || response.status === 404 || response.status === 410) continue;
        if (!response.ok) throw new Error(errorTexts.missingMedia);
        blob = await response.blob();
    }
    if (!blob?.size) return null;
    const extension = [source.url, source.fallback]
        .map(sitePath)
        .map((path) => path.match(serverMedia)?.[1])
        .find(Boolean);
    const type = blob.type.toLowerCase().split(";")[0];
    const inferredModel3D = source.storageKey.startsWith("model3d:") && (!type || type === "application/octet-stream") ? "model/gltf-binary" : undefined;
    const mime = inferredModel3D || (Object.hasOwn(mimeExtensions, type)
        ? type
        : (!type || type === "application/octet-stream") && Object.keys(mimeExtensions).find((key) => mimeExtensions[key] === extension));
    return mime ? blob.slice(0, blob.size, mime) : null;
}

async function readAllLogs(kind: "image" | "video" | "audio" | "model3d"): Promise<BackupLog[]> {
    const store = resolveRecordCollection(kind);
    if (!store) return [];
    const records: BackupLog[] = [];
    await store.iterate<BackupLog, void>((item) => {
        if (item?.id) records.push(item);
    });
    return records;
}

async function readManifest(config: WebdavProfile, session: Session): Promise<Manifest | null> {
    const download = contextOverride?.dav?.downloadWebdavFile ?? downloadWebdavFile;
    const file = await download(config, `${session.path}/manifest.json`, session.signal);
    session.check();
    if (!file) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(await file.text());
    } catch {
        throw new Error(errorTexts.invalid);
    }
    const manifest = parsed as Partial<Manifest> | null;
    if (!manifest || manifest.app !== "ciyuan-canvas" || (manifest.version !== 2 && manifest.version !== 3)) {
        throw new Error(errorTexts.invalid);
    }
    if (manifest.ownerId !== session.ownerId) {
        throw new Error(errorTexts.wrongOwner);
    }
    const data = manifest.data as Record<string, unknown> | undefined;
    if (!data || !manifest.files || typeof manifest.files !== "object" || Array.isArray(manifest.files)) {
        throw new Error(errorTexts.invalid);
    }
    const lists = [data.projects, data.assets, data.imageLogs, data.videoLogs, ...(manifest.version === 3 ? [data.audioLogs, data.model3dLogs ?? []] : [])];
    if (!lists.every(Array.isArray)) {
        throw new Error(errorTexts.invalid);
    }
    for (const entries of lists) {
        if ((entries as Array<Record<string, unknown>>).some((item) => !item || typeof item.id !== "string" || !item.id)) {
            throw new Error(errorTexts.invalid);
        }
    }
    const projects = data.projects as Array<Record<string, unknown>>;
    if (projects.some((item) => typeof item.title !== "string" || typeof item.updatedAt !== "string" || !item.updatedAt || !Array.isArray(item.nodes) || !Array.isArray(item.connections))) {
        throw new Error(errorTexts.invalid);
    }
    for (const [hash, record] of Object.entries(manifest.files)) {
        if (!digestPattern.test(hash) || !record || !Object.hasOwn(mimeExtensions, record.mime) || !Number.isSafeInteger(record.bytes) || record.bytes <= 0) {
            throw new Error(errorTexts.invalid);
        }
    }
    return manifest as Manifest;
}

async function withSession<T>(outerSignal: AbortSignal | undefined, action: (session: Session) => Promise<T>): Promise<T> {
    const ciyuanStore = resolveCiyuanStore();
    const state = ciyuanStore.getState();
    const ownerId = state.user?.id;
    const startEpoch = getCanvasLocalSessionEpoch();
    if (!ownerId || state.status !== "ready" || localStorage.getItem(ownerKey) !== String(ownerId)) {
        throw new Error(errorTexts.sessionChanged);
    }
    const controller = new AbortController();
    const cancel = () => controller.abort(new DOMException(errorTexts.sessionChanged, "AbortError"));
    const check = () => {
        const latest = ciyuanStore.getState();
        if (
            outerSignal?.aborted ||
            latest.user?.id !== ownerId ||
            latest.status !== "ready" ||
            localStorage.getItem(ownerKey) !== String(ownerId) ||
            getCanvasLocalSessionEpoch() !== startEpoch
        ) {
            cancel();
        }
        controller.signal.throwIfAborted();
    };
    const unsubscribeStore = ciyuanStore.subscribe((next) => {
        if (next.user?.id !== ownerId || next.status !== "ready") cancel();
    });
    const unsubscribeSession = registerCiyuanSessionReset(() => cancel());
    const ownerChanged = (event: StorageEvent) => {
        if ((!event.key || event.key === ownerKey) && localStorage.getItem(ownerKey) !== String(ownerId)) cancel();
    };
    if (typeof window !== "undefined") window.addEventListener("storage", ownerChanged);
    outerSignal?.addEventListener("abort", cancel, { once: true });
    try {
        check();
        const [canvasStore, assetStore] = await Promise.all([resolveCanvasStore(), resolveAssetStore()]);
        if (!canvasStore.hydrated && canvasStore.load) await canvasStore.load();
        if (!assetStore.hydrated && assetStore.rehydrate) await assetStore.rehydrate();
        check();
        if (canvasStore.loadError || assetStore.loadError || Object.keys(canvasStore.projectDeletions).length > 0) {
            throw new Error(errorTexts.storeBusy);
        }
        return await action({
            ownerId,
            path: `ciyuan/${ownerId}`,
            signal: controller.signal,
            catalog: new Set(state.models.map(({ id }) => id)),
            epoch: startEpoch,
            check,
        });
    } finally {
        unsubscribeStore();
        unsubscribeSession();
        if (typeof window !== "undefined") window.removeEventListener("storage", ownerChanged);
        outerSignal?.removeEventListener("abort", cancel);
    }
}

function summarize(data: BackupData, files: number, missingFiles: number): BackupTransferSummary {
    return {
        syncedAt: new Date().toISOString(),
        projects: data.projects.length,
        assets: data.assets.length,
        imageLogs: data.imageLogs.length,
        videoLogs: data.videoLogs.length,
        audioLogs: data.audioLogs.length,
        model3dLogs: data.model3dLogs.length,
        files,
        missingFiles,
    };
}

/** 将当前账号的画布、资产与全部生成记录连同去重媒体安全备份到个人 WebDAV。 */
export function backupToWebdav(config: WebdavProfile, onProgress?: Progress, signal?: AbortSignal): Promise<BackupTransferSummary> {
    return withSession(signal, async (session) => {
        const pull = contextOverride?.pullProjects ?? pullAndMergeCanvasProjects;
        const upload = contextOverride?.dav?.uploadWebdavFile ?? uploadWebdavFile;
        const hasSize = contextOverride?.dav?.webdavFileHasSize ?? webdavFileHasSize;
        const download = contextOverride?.dav?.downloadWebdavFile ?? downloadWebdavFile;

        onProgress?.({ stage: stageLabels.preparing });
        await pull({ requireComplete: true });
        session.check();

        const previous = await readManifest(config, session);
        const [canvasStore, assetStore, storedImageLogs, storedVideoLogs, storedAudioLogs, storedModel3DLogs] = await Promise.all([
            resolveCanvasStore(),
            resolveAssetStore(),
            readAllLogs("image"),
            readAllLogs("video"),
            readAllLogs("audio"),
            readAllLogs("model3d"),
        ]);
        session.check();

        const local = {
            projects: canvasStore.projects,
            assets: assetStore.assets,
            imageLogs: storedImageLogs,
            videoLogs: storedVideoLogs,
            audioLogs: storedAudioLogs,
            model3dLogs: storedModel3DLogs,
        };
        const sources = new Map<string, string>();
        const slots: Source[] = [];
        const draft = projectBackupData(
            local,
            (url, storageKey, fallback) => {
                const path = sitePath(url);
                if (presetPaths.has(path)) return path;
                if (!url && !storageKey && !fallback) return "";
                const sourceKey = storageKey || url || fallback;
                let slot = sources.get(sourceKey);
                if (!slot) {
                    slot = `slot:${slots.length}`;
                    sources.set(sourceKey, slot);
                    slots.push({ url, storageKey, fallback });
                } else {
                    const slotIndex = Number(slot.slice(5));
                    const existing = slots[slotIndex];
                    if (existing) {
                        const existingHasServerPath = serverMedia.test(sitePath(existing.url)) || serverMedia.test(sitePath(existing.fallback));
                        if (!existingHasServerPath) {
                            const nextServerCandidate = [url, fallback].find((candidate) => serverMedia.test(sitePath(candidate)));
                            if (nextServerCandidate) {
                                if (!existing.url || !serverMedia.test(sitePath(existing.url))) existing.url = nextServerCandidate;
                                if (!existing.fallback) existing.fallback = nextServerCandidate;
                            }
                        }
                        if (!existing.url && url) existing.url = url;
                        if (!existing.fallback && fallback) existing.fallback = fallback;
                    }
                }
                return slot;
            },
            session.catalog,
            undefined,
            { mode: "backup" },
        );

        const resolved = new Map<string, string>();
        const files: ManifestV3["files"] = {};
        const sourceHashes: Record<string, string> = {};
        let missingFiles = 0;

        for (const [index, source] of slots.entries()) {
            session.check();
            onProgress?.({ stage: stageLabels.media, current: index + 1, total: slots.length });
            const aliases = new Set([
                ...(localKey.test(source.storageKey) ? [source.storageKey] : []),
                ...[source.url, source.fallback].map(sitePath).filter((path) => serverMedia.test(path)),
            ]);
            const fingerprints = await Promise.all([...aliases].map((alias) => digest(new Blob([alias]))));
            const blob = await sourceBlob(source, session.signal);
            session.check();

            let hash: string;
            if (blob) {
                hash = await digest(blob);
                if (!files[hash]) {
                    const path = `${session.path}/files/${hash}`;
                    const available = previous?.files[hash] && (await hasSize(config, path, blob.size, session.signal));
                    if (!available) await upload(config, path, blob, blob.type, session.signal);
                }
                files[hash] = { mime: blob.type, bytes: blob.size };
            } else {
                const saved = fingerprints.map((fingerprint) => previous?.sources?.[fingerprint]).find((value) => value && digestPattern.test(value) && previous?.files[value]);
                if (!saved || !previous) {
                    missingFiles += 1;
                    continue;
                }
                hash = saved;
                const record = previous.files[hash];
                const archived = await download(config, `${session.path}/files/${hash}`, session.signal);
                if (!archived || archived.size !== record.bytes || (await digest(archived)) !== hash) {
                    throw new Error(errorTexts.missingMedia);
                }
                files[hash] = record;
            }
            for (const fingerprint of fingerprints) sourceHashes[fingerprint] = hash;
            resolved.set(`slot:${index}`, `media:${hash}`);
        }

        const data = projectBackupData(draft, (url) => (presetPaths.has(url) ? url : resolved.get(url) || ""), session.catalog, undefined, { mode: "backup" });
        const summary = summarize(data, Object.keys(files).length, missingFiles);
        const manifest: ManifestV3 = {
            app: "ciyuan-canvas",
            version: 3,
            format: "v1",
            ownerId: session.ownerId,
            syncedAt: summary.syncedAt,
            data,
            files,
            sources: sourceHashes,
            missingFiles,
        };
        const body = new Blob([JSON.stringify(manifest)], { type: "application/json" });
        session.check();
        onProgress?.({ stage: stageLabels.writing });
        await upload(config, `${session.path}/snapshots/${await digest(body)}.json`, body, body.type, session.signal);
        session.check();
        await upload(config, `${session.path}/manifest.json`, body, body.type, session.signal);
        session.check();
        return summary;
    });
}

function validateAndCollectV2MediaRefs(value: unknown, files: Record<string, BackupFile>, hashes: Set<string>, skipped: Set<string>) {
    if (Array.isArray(value)) {
        for (const item of value) validateAndCollectV2MediaRefs(item, files, hashes, skipped);
        return;
    }
    if (typeof value === "string") {
        if (!value.startsWith("media:")) return;
        const hash = value.slice(6);
        if (!digestPattern.test(hash)) throw new Error(errorTexts.invalid);
        if (!files[hash]) skipped.add(hash);
        else hashes.add(hash);
        return;
    }
    if (value && typeof value === "object") {
        for (const child of Object.values(value)) validateAndCollectV2MediaRefs(child, files, hashes, skipped);
    }
}

function filterModelsByCatalog(project: CanvasProject, catalog: ReadonlySet<string>): CanvasProject {
    return {
        ...project,
        nodes: project.nodes.map((node) => {
            if (!node.metadata?.model) return node;
            const bare = String(node.metadata.model).split("::").at(-1) || "";
            return {
                ...node,
                metadata: {
                    ...node.metadata,
                    model: catalog.has(bare) ? `ciyuan::${bare}` : "",
                },
            };
        }),
    };
}

function replaceV2MediaRefs(value: unknown, urls: Map<string, string>, storedKeys: Map<string, string>): unknown {
    if (Array.isArray(value)) {
        return value.map((item) => replaceV2MediaRefs(item, urls, storedKeys));
    }
    if (typeof value === "string") {
        if (presetPaths.has(value)) return value;
        if (value.startsWith("media:")) return urls.get(value) || "";
        return value;
    }
    if (value && typeof value === "object") {
        const obj = value as Record<string, unknown>;
        const out: Record<string, unknown> = {};
        let foundKey: string | undefined;
        for (const [k, v] of Object.entries(obj)) {
            if (typeof v === "string" && v.startsWith("media:")) {
                const resolvedUrl = urls.get(v) || "";
                out[k] = resolvedUrl;
                const sk = resolvedUrl ? storedKeys.get(resolvedUrl) : undefined;
                if (sk) foundKey = sk;
            } else {
                out[k] = replaceV2MediaRefs(v, urls, storedKeys);
            }
        }
        if (foundKey && typeof out.storageKey !== "string") {
            out.storageKey = foundKey;
        }
        return out;
    }
    return value;
}

function ensureV2NodeDefaults(rawProject: Record<string, unknown>): Record<string, unknown> {
    if (!Array.isArray(rawProject.nodes)) return rawProject;
    const nodes = rawProject.nodes.map((node) => {
        if (!node || typeof node !== "object") return node;
        const obj = { ...(node as Record<string, unknown>) };
        if (typeof obj.width !== "number" || !Number.isFinite(obj.width) || obj.width <= 0) obj.width = 280;
        if (typeof obj.height !== "number" || !Number.isFinite(obj.height) || obj.height <= 0) obj.height = 160;
        if (typeof obj.title !== "string") obj.title = "";
        if (obj.metadata && typeof obj.metadata === "object") {
            const meta = { ...(obj.metadata as Record<string, unknown>) };
            if (Array.isArray(meta.images)) {
                meta.images = meta.images.map((img) => {
                    if (!img || typeof img !== "object") return img;
                    const entry = { ...(img as Record<string, unknown>) };
                    if (typeof entry.id !== "string") entry.id = "";
                    if (typeof entry.status !== "string") entry.status = "idle";
                    if (typeof entry.content !== "string") entry.content = "";
                    if (typeof entry.naturalWidth !== "number") entry.naturalWidth = 0;
                    if (typeof entry.naturalHeight !== "number") entry.naturalHeight = 0;
                    if (typeof entry.bytes !== "number") entry.bytes = 0;
                    if (typeof entry.mimeType !== "string") entry.mimeType = "";
                    return entry;
                });
            }
            obj.metadata = meta;
        }
        return obj;
    });
    return { ...rawProject, nodes };
}

async function restoreLogEntries(kind: "image" | "video" | "audio" | "model3d", entries: BackupLog[], session: Session) {
    const store = resolveRecordCollection(kind);
    if (!store) return 0;
    let added = 0;
    for (const log of entries) {
        if (await store.getItem(log.id)) continue;
        session.check();
        await store.setItem(log.id, log);
        added += 1;
    }
    return added;
}

/** 从个人 WebDAV 恢复最新备份；兼容 v2（旧 v0.20）与 v3（v1），并执行双写上云确认。 */
export function restoreFromWebdav(config: WebdavProfile, onProgress?: Progress, signal?: AbortSignal): Promise<BackupTransferSummary> {
    return withSession(signal, async (session) => {
        const pull = contextOverride?.pullProjects ?? pullAndMergeCanvasProjects;
        const download = contextOverride?.dav?.downloadWebdavFile ?? downloadWebdavFile;
        const uploadAsset = contextOverride?.uploadAsset ?? uploadCanvasAsset;
        const makeThumbnail = contextOverride?.makeThumbnail ?? createImageThumbnail;
        const syncNow = contextOverride?.syncProjectsNow ?? syncCanvasProjectsNow;
        const getRevision = contextOverride?.getCloudRevision ?? getCanvasCloudRevision;

        onProgress?.({ stage: stageLabels.preparing });
        const manifest = await readManifest(config, session);
        if (!manifest) throw new Error(errorTexts.noBackup);

        await pull({ requireComplete: true });
        session.check();

        const [canvasStore, assetStore] = await Promise.all([resolveCanvasStore(), resolveAssetStore()]);
        const liveIds = new Set(canvasStore.projects.map(({ id }) => id));
        const deletedMap = new Map(canvasStore.deletedProjects.map(({ id, deletedAt }) => [id, deletedAt]));
        const copyId = async (fields: string[]) => `wd-copy-${(await digest(new Blob([JSON.stringify(fields)]))).slice(0, 40)}`;

        const rawProjects = manifest.data.projects as Array<Record<string, unknown>>;
        const copiedProjects = await Promise.all(
            rawProjects.map(async (project) => {
                const rawId = String(project.id || "");
                const rawUpdated = String(project.updatedAt || "");
                const rawTitle = String(project.title || "");
                const previouslyRestored = /^wd-copy-[a-f0-9]{40}$/.test(rawId);
                let id = previouslyRestored ? rawId : await copyId([rawId, rawUpdated]);
                while (deletedMap.has(id)) id = await copyId([id, deletedMap.get(id)!]);
                const title = previouslyRestored ? rawTitle : `${rawTitle}（备份副本）`.slice(0, 200);
                return { ...project, id, title };
            }),
        );

        const assetIds = new Set(assetStore.assets.map(({ id }) => id));
        const [existingImageLogs, existingVideoLogs, existingAudioLogs, existingModel3DLogs] = await Promise.all([
            readAllLogs("image"),
            readAllLogs("video"),
            readAllLogs("audio"),
            readAllLogs("model3d"),
        ]);
        const savedImageIds = new Set(existingImageLogs.map(({ id }) => id));
        const savedVideoIds = new Set(existingVideoLogs.map(({ id }) => id));
        const savedAudioIds = new Set(existingAudioLogs.map(({ id }) => id));
        const savedModel3DIds = new Set(existingModel3DLogs.map(({ id }) => id));

        const pendingProjects = copiedProjects.filter((item) => !liveIds.has(String(item.id)));
        const pendingAssets = (manifest.data.assets as Array<Record<string, unknown>>).filter((item) => !assetIds.has(String(item.id)));
        const pendingImageLogs = manifest.data.imageLogs.filter(({ id }) => !savedImageIds.has(id));
        const pendingVideoLogs = manifest.data.videoLogs.filter(({ id }) => !savedVideoIds.has(id));
        const pendingAudioLogs = manifest.version === 3 ? (manifest.data.audioLogs ?? []).filter(({ id }) => !savedAudioIds.has(id)) : [];
        const pendingModel3DLogs = manifest.version === 3 ? (manifest.data.model3dLogs ?? []).filter(({ id }) => !savedModel3DIds.has(id)) : [];

        const hashes = new Set<string>();
        const skippedMediaHashes = new Set<string>();
        const pendingBundle = {
            projects: pendingProjects,
            assets: pendingAssets,
            imageLogs: pendingImageLogs,
            videoLogs: pendingVideoLogs,
            audioLogs: pendingAudioLogs,
            model3dLogs: pendingModel3DLogs,
        };

        let cleanedV3: BackupData | undefined;
        if (manifest.version === 3) {
            cleanedV3 = projectBackupData(
                pendingBundle,
                (url) => {
                    if (presetPaths.has(url)) return url;
                    if (!url.startsWith("media:")) return "";
                    const hash = url.slice(6);
                    if (!digestPattern.test(hash)) throw new Error(errorTexts.invalid);
                    if (!manifest.files[hash]) {
                        skippedMediaHashes.add(hash);
                        return "";
                    }
                    hashes.add(hash);
                    return url;
                },
                session.catalog,
                undefined,
                { mode: "backup" },
            );
        } else {
            validateAndCollectV2MediaRefs(pendingBundle, manifest.files, hashes, skippedMediaHashes);
        }

        const urls = new Map<string, string>();
        const storedKeys = new Map<string, string>();
        let processedCount = 0;
        for (const hash of hashes) {
            session.check();
            processedCount += 1;
            onProgress?.({ stage: stageLabels.media, current: processedCount, total: hashes.size });
            const record = manifest.files[hash];
            const blob = await download(config, `${session.path}/files/${hash}`, session.signal).catch((error) => {
                if (session.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) throw error;
                return null;
            });
            session.check();
            if (!blob || blob.size !== record.bytes || (await digest(blob)) !== hash) {
                skippedMediaHashes.add(hash);
                continue;
            }
            session.check();
            const typedBlob = blob.slice(0, blob.size, record.mime);
            const serverUrl = await uploadAsset(typedBlob, `restore.${mimeExtensions[record.mime]}`, session.signal, "generated");
            const path = sitePath(serverUrl);
            if (!serverMedia.test(path)) {
                skippedMediaHashes.add(hash);
                continue;
            }
            session.check();
            const kind = record.mime === "model/gltf-binary" ? "model3d" : record.mime.split("/")[0];
            const key = `${kind}:wd-${hash}`;
            await writeBlobToStorage(key, typedBlob, makeThumbnail);
            storedKeys.set(path, key);
            urls.set(`media:${hash}`, path);
        }

        session.check();
        onProgress?.({ stage: stageLabels.restoring });

        let restoredProjects: CanvasProject[] = [];
        let restoredAssets: Asset[] = [];
        let restoredImageLogs: BackupLog[] = [];
        let restoredVideoLogs: BackupLog[] = [];
        let restoredAudioLogs: BackupLog[] = [];
        let restoredModel3DLogs: BackupLog[] = [];

        if (manifest.version === 3 && cleanedV3) {
            const finalized = projectBackupData(
                cleanedV3,
                (url) => urls.get(url) || (presetPaths.has(url) ? url : ""),
                session.catalog,
                storedKeys,
                { mode: "restore" },
            );
            restoredProjects = finalized.projects.filter((project) => canvasDocumentSchema.safeParse(project).success);
            restoredAssets = finalized.assets.filter((asset) => assetSchema.safeParse(asset).success);
            const hasRefMedia = (entry: Record<string, unknown>) => Boolean(entry.storageKey || (typeof entry.url === "string" && entry.url) || (typeof entry.dataUrl === "string" && entry.dataUrl));
            const parseRecord = <T>(schema: { safeParse: (v: unknown) => { success: boolean; data?: T } }, candidate: unknown): T | null => {
                try {
                    const res = schema.safeParse(candidate);
                    return res.success && res.data ? res.data : null;
                } catch {
                    return null;
                }
            };
            restoredImageLogs = finalized.imageLogs
                .map((log) => ({
                    ...log,
                    references: Array.isArray(log.references) ? log.references.filter((r) => hasRefMedia(r as Record<string, unknown>)) : [],
                    images: Array.isArray(log.images) ? log.images.filter((img) => hasRefMedia(img as Record<string, unknown>)) : [],
                }))
                .map((log) => parseRecord<BackupLog>(generationRecordSchemas.image, log))
                .filter((item): item is BackupLog => Boolean(item));
            restoredVideoLogs = finalized.videoLogs
                .map((log) => ({
                    ...log,
                    references: Array.isArray(log.references) ? log.references.filter((r) => hasRefMedia(r as Record<string, unknown>)) : [],
                    ...(log.video && !hasRefMedia(log.video as Record<string, unknown>) ? { video: undefined } : {}),
                }))
                .map((log) => parseRecord<BackupLog>(generationRecordSchemas.video, log))
                .filter((item): item is BackupLog => Boolean(item));
            restoredAudioLogs = finalized.audioLogs
                .map((log) => ({
                    ...log,
                    references: Array.isArray(log.references) ? log.references.filter((r) => hasRefMedia(r as Record<string, unknown>)) : [],
                    ...(log.audio && !hasRefMedia(log.audio as Record<string, unknown>) ? { audio: undefined } : {}),
                }))
                .map((log) => parseRecord<BackupLog>(generationRecordSchemas.audio, log))
                .filter((item): item is BackupLog => Boolean(item));
            restoredModel3DLogs = finalized.model3dLogs
                .map((log) => ({
                    ...log,
                    references: Array.isArray(log.references) ? log.references.filter((r) => hasRefMedia(r as Record<string, unknown>)) : [],
                    ...(log.model3d && !hasRefMedia(log.model3d as Record<string, unknown>) ? { model3d: undefined } : {}),
                }))
                .map((log) => parseRecord<BackupLog>(generationRecordSchemas.model3d, log))
                .filter((item): item is BackupLog => Boolean(item));
        } else {
            const hydratedBundle = replaceV2MediaRefs(pendingBundle, urls, storedKeys) as {
                projects: Array<Record<string, unknown>>;
                assets: Array<Record<string, unknown>>;
                imageLogs: BackupLog[];
                videoLogs: BackupLog[];
            };
            for (const rawProj of hydratedBundle.projects) {
                const candidate = ensureV2NodeDefaults(rawProj);
                const originalId = String(candidate.id || "");
                const originalTitle = String(candidate.title || "");
                const converted = convertV020Project(candidate);
                if (converted.kind === "ok") {
                    const normalized = filterModelsByCatalog(
                        { ...converted.project, id: originalId, title: originalTitle },
                        session.catalog,
                    );
                    if (canvasDocumentSchema.safeParse(normalized).success) {
                        restoredProjects.push(normalized);
                    }
                }
            }
            for (const rawAsset of hydratedBundle.assets) {
                const converted = convertV020Asset(rawAsset);
                if (converted.kind === "ok") restoredAssets.push(converted.asset);
            }
            for (const rawLog of hydratedBundle.imageLogs) {
                const converted = convertV020Log("image", rawLog);
                if (converted.kind === "ok") restoredImageLogs.push(converted.record as BackupLog);
            }
            for (const rawLog of hydratedBundle.videoLogs) {
                const converted = convertV020Log("video", rawLog);
                if (converted.kind === "ok") restoredVideoLogs.push(converted.record as BackupLog);
            }
        }

        session.check();
        const latestCanvas = await resolveCanvasStore();
        const existingProjectIds = new Set(latestCanvas.projects.map(({ id }) => id));
        const deletedProjectIds = new Set(latestCanvas.deletedProjects.map(({ id }) => id));
        const projectsToAdd = restoredProjects.filter(({ id }) => !existingProjectIds.has(id) && !deletedProjectIds.has(id) && existingProjectIds.add(id));
        const restoredProjectIds = restoredProjects.filter(({ id }) => !deletedProjectIds.has(id)).map(({ id }) => id);

        const latestAssetStore = await resolveAssetStore();
        const existingAssetIds = new Set(latestAssetStore.assets.map(({ id }) => id));
        const assetsToAdd = restoredAssets.filter(({ id }) => !existingAssetIds.has(id) && existingAssetIds.add(id));

        const importedImages = await restoreLogEntries("image", restoredImageLogs, session);
        const importedVideos = await restoreLogEntries("video", restoredVideoLogs, session);
        const importedAudios = await restoreLogEntries("audio", restoredAudioLogs, session);
        const importedModel3Ds = await restoreLogEntries("model3d", restoredModel3DLogs, session);
        session.check();

        if (assetsToAdd.length) {
            await latestAssetStore.replaceAssets([...assetsToAdd, ...latestAssetStore.assets]);
            await latestAssetStore.flushAssetWrites();
        }
        session.check();

        if (projectsToAdd.length || restoredProjectIds.length) {
            const currentCanvas = await resolveCanvasStore();
            if (currentCanvas.loadError || Object.keys(currentCanvas.projectDeletions).length > 0) {
                throw new Error(errorTexts.storeBusy);
            }
            currentCanvas.replaceProjects([...projectsToAdd, ...currentCanvas.projects], currentCanvas.deletedProjects);
            await currentCanvas.flush();
            session.check();
            const afterFlush = await resolveCanvasStore();
            await syncNow(afterFlush.projects, afterFlush.deletedProjects.map(({ id }) => id));
            session.check();
            for (const projectId of restoredProjectIds) {
                const revision = await getRevision(projectId);
                if (!revision || revision <= 0) {
                    throw new Error(errorTexts.cloudIncomplete);
                }
            }
        }

        return {
            syncedAt: new Date().toISOString(),
            projects: projectsToAdd.length,
            assets: assetsToAdd.length,
            imageLogs: importedImages,
            videoLogs: importedVideos,
            audioLogs: importedAudios,
            model3dLogs: importedModel3Ds,
            files: urls.size,
            missingFiles: (manifest.missingFiles || 0) + skippedMediaHashes.size,
        };
    });
}
