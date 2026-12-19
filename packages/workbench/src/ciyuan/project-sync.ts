import { nanoid } from "nanoid";
import { canvasDocumentSchema } from "@infinite-canvas/shared/canvas/schema/canvas";
import type { StorageCollection } from "@infinite-canvas/shared/storage";
import { storage } from "@workbench/services/storage/runtime";
import { initialPreferences, type CanvasDeletedProject, type CanvasProject, type CanvasSaveReceipt, type CanvasStore } from "@workbench/stores/canvas/use-canvas-store";
import {
    CiyuanCanvasProjectConflictError,
    CiyuanCanvasProjectDeletedError,
    deleteServerCanvasProject,
    fetchServerCanvasProjects,
    getServerCanvasProject,
    saveServerCanvasProject,
    type CiyuanServerProject,
} from "./catalog";
import { registerCiyuanSessionReset } from "./session";

// 项目 JSON 保存在服务端，本地 IndexedDB 作为加速缓存。
// 写入按 updatedAt 去重并在 1200ms 防抖后差量 PUT；墓碑（deleted_projects）永远优先，拉取不会复活已删项目。

const CLOUD_SYNC_KEY = "ciyuan-cloud-sync";
const SYNC_DEBOUNCE_MS = 1200;

export type CloudSyncMeta = {
    revision: number;
    updatedAt: string;
};

export type LegacyServerProject = {
    meta: CiyuanServerProject;
    data: unknown;
};

type SyncStoreState = Pick<CanvasStore, "hydrated" | "projects" | "deletedProjects" | "projectDeletions" | "replaceProjects" | "subscribeSaves"> & {
    flush?: CanvasStore["flush"];
};

type SyncStoreApi = {
    getState: () => SyncStoreState;
    subscribe: (listener: (state: SyncStoreState, prev: SyncStoreState) => void) => () => void;
};

type SyncContextOverride = {
    store?: SyncStoreApi;
    preferences?: Pick<StorageCollection, "getItem" | "setItem" | "removeItem">;
};

let contextOverride: SyncContextOverride | null = null;
const cloudMeta = new Map<string, CloudSyncMeta>();
let cloudMetaLoaded = false;
const syncedUpdatedAt = new Map<string, string>();
const confirmedDeletes = new Set<string>();
const needsDownload = new Set<string>();
const legacyProjectIds = new Set<string>();
const legacyServerProjects = new Map<string, LegacyServerProject>();
let timer: ReturnType<typeof setTimeout> | null = null;
let queue: { projects: CanvasProject[]; deleted: string[] } | null = null;
let syncController = new AbortController();
let flushing: AbortController | null = null;
let flushPromise: Promise<void> | null = null;
let storeSyncStop: (() => void) | null = null;

async function resolveStore(): Promise<SyncStoreApi> {
    if (contextOverride?.store) return contextOverride.store;
    const mod = await import("@workbench/stores/canvas/use-canvas-store");
    return mod.useCanvasStore;
}

function resolvePreferences() {
    return contextOverride?.preferences ?? storage.preferences;
}

/** 仅供测试注入内存 store 与 preferences。 */
export function bindCanvasSyncContext(override: SyncContextOverride | null) {
    contextOverride = override;
    resetCanvasSyncState();
}

export function getLegacyServerProjects(): LegacyServerProject[] {
    return Array.from(legacyServerProjects.values());
}

export function clearLegacyServerProject(id: string) {
    legacyProjectIds.delete(id);
    legacyServerProjects.delete(id);
}

/** 将服务端旧格式项目升级为 v1 后登记其服务端版本，避免后续上传触发 409。 */
export async function registerLegacyServerCloudMeta(id: string, revision: number) {
    await ensureCloudMetaLoaded();
    if (revision > 0) {
        cloudMeta.set(id, { revision, updatedAt: "" });
    }
    syncedUpdatedAt.delete(id);
    needsDownload.delete(id);
    legacyProjectIds.delete(id);
    legacyServerProjects.delete(id);
    await persistCloudMeta();
}

async function ensureCloudMetaLoaded() {
    if (cloudMetaLoaded) return;
    cloudMetaLoaded = true;
    try {
        const stored = await resolvePreferences().getItem<Record<string, CloudSyncMeta>>(CLOUD_SYNC_KEY);
        if (!stored || typeof stored !== "object") return;
        for (const [id, entry] of Object.entries(stored)) {
            if (entry && typeof entry.updatedAt === "string" && typeof entry.revision === "number") {
                cloudMeta.set(id, { revision: entry.revision, updatedAt: entry.updatedAt });
            }
        }
    } catch {
        // 偏好库不可用时仅保留内存状态。
    }
}

async function persistCloudMeta() {
    const payload: Record<string, CloudSyncMeta> = {};
    for (const [id, entry] of cloudMeta.entries()) {
        payload[id] = entry;
    }
    try {
        await resolvePreferences().setItem(CLOUD_SYNC_KEY, payload);
    } catch {
        // 下次同步成功会继续更新。
    }
}

function documentPayloadOf(project: CanvasProject) {
    const { viewport: _viewport, backgroundMode: _bg, showImageInfo: _info, ...document } = project;
    return document;
}

export function scheduleCanvasSync(projects: CanvasProject[], deletedIds: string[]) {
    queue = { projects, deleted: deletedIds };
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
        timer = null;
        void flushCanvasSync();
    }, SYNC_DEBOUNCE_MS);
}

/** 立即触发已排队的云端同步；无排队时直接返回。 */
export async function flushCanvasSyncNow() {
    if (timer) {
        clearTimeout(timer);
        timer = null;
    }
    await flushCanvasSync();
}

export async function getCanvasCloudRevision(id: string): Promise<number | undefined> {
    await ensureCloudMetaLoaded();
    return cloudMeta.get(id)?.revision;
}

/** 强制排队并等待本轮（含在途同步之后的追赶同步）全部落云。 */
export async function syncCanvasProjectsNow(projects: CanvasProject[], deletedIds: string[]) {
    queue = { projects, deleted: deletedIds };
    if (timer) {
        clearTimeout(timer);
        timer = null;
    }
    while (queue || flushPromise) {
        if (flushPromise) {
            await flushPromise;
            continue;
        }
        await flushCanvasSync();
    }
}

async function flushCanvasSync() {
    if (flushing || !queue) return;
    const controller = syncController;
    const { signal } = controller;
    flushing = controller;
    const current = queue;
    queue = null;
    const pendingDeletes = new Set(current.deleted);
    let metaDirty = false;
    let run!: Promise<void>;
    run = (async () => {
        try {
            await ensureCloudMetaLoaded();
            if (signal.aborted) return;

            for (const id of current.deleted) {
                if (signal.aborted) return;
                if (confirmedDeletes.has(id)) continue;
                try {
                    await deleteServerCanvasProject(id, signal);
                    if (signal.aborted) return;
                    confirmedDeletes.add(id);
                    syncedUpdatedAt.delete(id);
                    if (cloudMeta.delete(id)) metaDirty = true;
                } catch {
                    // 下次保存时继续重试删除。
                }
            }

            for (const project of current.projects) {
                if (signal.aborted) return;
                if (pendingDeletes.has(project.id) || confirmedDeletes.has(project.id) || needsDownload.has(project.id) || legacyProjectIds.has(project.id)) continue;
                const meta = cloudMeta.get(project.id);
                if (meta?.updatedAt === project.updatedAt || syncedUpdatedAt.get(project.id) === project.updatedAt) continue;
                try {
                    const saved = await saveServerCanvasProject(project.id, documentPayloadOf(project), signal, meta?.revision ?? 0);
                    if (signal.aborted) return;
                    syncedUpdatedAt.set(project.id, project.updatedAt);
                    if (typeof saved?.revision === "number" && saved.revision > 0) {
                        const existing = cloudMeta.get(project.id);
                        if (!existing || existing.revision <= saved.revision) {
                            cloudMeta.set(project.id, { revision: saved.revision, updatedAt: project.updatedAt });
                            metaDirty = true;
                        }
                    }
                } catch (error) {
                    if (signal.aborted) return;
                    if (error instanceof CiyuanCanvasProjectConflictError) {
                        needsDownload.add(project.id);
                    } else if (error instanceof CiyuanCanvasProjectDeletedError) {
                        const store = await resolveStore();
                        if (signal.aborted) return;
                        applyConfirmedDeletions(store, [{ id: project.id, deletedAt: new Date().toISOString() }]);
                        metaDirty = true;
                    }
                }
            }

            if (metaDirty && !signal.aborted) {
                await persistCloudMeta();
            }
        } finally {
            if (flushing === controller) {
                flushing = null;
                if (flushPromise === run) flushPromise = null;
                if (queue) void flushCanvasSync();
            } else if (flushPromise === run) {
                flushPromise = null;
            }
        }
    })();
    flushPromise = run;
    await run;
}

/** 登出或切号时清空全部内存同步状态并中止在途请求。 */
export function resetCanvasSyncState() {
    syncController.abort();
    syncController = new AbortController();
    flushing = null;
    flushPromise = null;
    if (timer) {
        clearTimeout(timer);
        timer = null;
    }
    queue = null;
    cloudMeta.clear();
    cloudMetaLoaded = false;
    syncedUpdatedAt.clear();
    confirmedDeletes.clear();
    needsDownload.clear();
    legacyProjectIds.clear();
    legacyServerProjects.clear();
}

registerCiyuanSessionReset(() => {
    resetCanvasSyncState();
});

function applyConfirmedDeletions(store: SyncStoreApi, deletions: CanvasDeletedProject[]) {
    if (!deletions.length) return false;
    const state = store.getState();
    const recorded = new Set(state.deletedProjects.map(({ id }) => id));
    let metaChanged = false;
    for (const { id } of deletions) {
        confirmedDeletes.add(id);
        needsDownload.delete(id);
        syncedUpdatedAt.delete(id);
        if (cloudMeta.delete(id)) metaChanged = true;
    }
    const projects = state.projects.filter(({ id }) => !confirmedDeletes.has(id));
    const added = deletions.filter(({ id }) => !recorded.has(id));
    if ((added.length || projects.length !== state.projects.length) && !Object.keys(state.projectDeletions).length) {
        state.replaceProjects(projects, [...state.deletedProjects, ...added]);
    }
    return metaChanged;
}

function waitForCanvasHydration(store: SyncStoreApi): Promise<void> {
    if (store.getState().hydrated) return Promise.resolve();
    return new Promise((resolve) => {
        const timeout = setTimeout(() => {
            unsubscribe();
            resolve();
        }, 3000);
        const unsubscribe = store.subscribe((state) => {
            if (!state.hydrated) return;
            clearTimeout(timeout);
            unsubscribe();
            resolve();
        });
    });
}

function hydrateProjectFromDocument(doc: ReturnType<typeof canvasDocumentSchema.parse>, existing?: CanvasProject): CanvasProject {
    return {
        ...initialPreferences,
        ...(existing
            ? {
                  viewport: existing.viewport,
                  backgroundMode: existing.backgroundMode,
                  showImageInfo: existing.showImageInfo,
              }
            : {}),
        ...doc,
    };
}

/** 从服务端拉取项目列表并按需下载合并到本地 store；不合规旧格式项目跳过并记入 legacy 列表。 */
export async function pullAndMergeCanvasProjects({ deletionsOnly = false, requireComplete = false } = {}): Promise<number> {
    const { signal } = syncController;
    const store = await resolveStore();
    await waitForCanvasHydration(store);
    await ensureCloudMetaLoaded();
    if (signal.aborted) return 0;

    const { projects: serverProjects, deleted_projects: deleted = [] } = await fetchServerCanvasProjects(signal);
    if (signal.aborted) return 0;

    let metaDirty = applyConfirmedDeletions(
        store,
        deleted.map(({ id, deleted_at }) => ({ id, deletedAt: new Date(deleted_at * 1000).toISOString() })),
    );

    const before = store.getState();
    const tombstoned = new Set(before.deletedProjects.map((project) => project.id));
    const fetched: Array<{ doc: ReturnType<typeof canvasDocumentSchema.parse>; revision: number }> = [];

    for (const meta of serverProjects) {
        if (signal.aborted) return 0;
        if (tombstoned.has(meta.id)) continue;
        const localCloud = cloudMeta.get(meta.id);
        // 版本号相同只有在本机确实有项目正文时才能跳过下载。正文缺失时必须重新拉取。
        const localProject = before.projects.find(({ id }) => id === meta.id);
        if (meta.revision && localCloud?.revision === meta.revision && localProject?.updatedAt === localCloud.updatedAt) {
            needsDownload.delete(meta.id);
            continue;
        }
        if (deletionsOnly && !needsDownload.has(meta.id) && !localCloud) continue;
        needsDownload.add(meta.id);
        try {
            const full = await getServerCanvasProject(meta.id, signal);
            if (signal.aborted) return 0;
            const parsed = canvasDocumentSchema.safeParse(full?.data);
            if (!parsed.success) {
                legacyProjectIds.add(meta.id);
                legacyServerProjects.set(meta.id, { meta, data: full?.data });
                needsDownload.delete(meta.id);
                continue;
            }
            if (parsed.data.id === meta.id && parsed.data.updatedAt) {
                clearLegacyServerProject(meta.id);
                fetched.push({ doc: parsed.data, revision: full.revision ?? 0 });
            } else if (requireComplete) {
                throw new Error("云端画布数据读取失败，请稍后重试。");
            }
        } catch (error) {
            if (requireComplete) throw error;
            // 个别不可读载荷跳过，留待下次拉取重试。
        }
    }

    if (signal.aborted) return 0;
    const state = store.getState();
    if (Object.keys(state.projectDeletions).length) {
        if (metaDirty) await persistCloudMeta();
        return 0;
    }

    // 拉取期间用户可能已经编辑了其他画布，必须从最新状态合并，不能使用请求开始时的快照。
    const latestState = store.getState();
    const skip = new Set(latestState.deletedProjects.map((project) => project.id));
    const merged = [...latestState.projects];
    const indexById = new Map(merged.map((project, index) => [project.id, index]));
    const appliedRemoteIds = new Set<string>();
    let changed = 0;

    for (const { doc, revision: remoteRevision } of fetched) {
        if (skip.has(doc.id) || confirmedDeletes.has(doc.id)) continue;
        const index = indexById.get(doc.id);
        if (index === undefined) {
            indexById.set(doc.id, merged.length);
            merged.push(hydrateProjectFromDocument(doc, undefined));
        } else {
            const local = merged[index];
            const localCloud = cloudMeta.get(doc.id);
            if (remoteRevision && (localCloud?.revision ?? 0) > remoteRevision) continue;
            if (
                (remoteRevision && localCloud?.revision === remoteRevision) ||
                (!remoteRevision && localCloud?.revision === 0 && localCloud.updatedAt === doc.updatedAt)
            ) {
                needsDownload.delete(doc.id);
                continue;
            }
            const localChanged = local.updatedAt !== doc.updatedAt && (localCloud
                ? local.updatedAt !== localCloud.updatedAt
                : Date.parse(local.updatedAt) > Date.parse(doc.updatedAt));
            if (localChanged && local.updatedAt !== doc.updatedAt) {
                merged.push({ ...local, id: nanoid(), title: `${local.title}（冲突副本）` });
            }
            merged[index] = hydrateProjectFromDocument(doc, local);
        }
        needsDownload.delete(doc.id);
        appliedRemoteIds.add(doc.id);
        changed += 1;
    }

    if (changed > 0) {
        store.getState().replaceProjects(merged, latestState.deletedProjects);
        // 版本信息必须在正文成功落到本地后再持久化，否则重启会跳过正文下载并把旧内容上传回云端。
        await store.getState().flush?.();
        if (signal.aborted) return 0;
        for (const { doc, revision } of fetched) {
            if (!appliedRemoteIds.has(doc.id) || skip.has(doc.id) || confirmedDeletes.has(doc.id)) continue;
            needsDownload.delete(doc.id);
            syncedUpdatedAt.set(doc.id, doc.updatedAt);
            cloudMeta.set(doc.id, { revision, updatedAt: doc.updatedAt });
            metaDirty = true;
        }
    }
    if (metaDirty) await persistCloudMeta();

    const latest = store.getState();
    const hasUnsyncedProjects = latest.projects.some(({ id, updatedAt }) => {
        if (confirmedDeletes.has(id) || needsDownload.has(id) || legacyProjectIds.has(id)) return false;
        const meta = cloudMeta.get(id);
        return meta?.updatedAt !== updatedAt && syncedUpdatedAt.get(id) !== updatedAt;
    });
    const hasPendingDeletes = latest.deletedProjects.some(({ id }) => !confirmedDeletes.has(id));
    if (hasUnsyncedProjects || hasPendingDeletes) {
        scheduleCanvasSync(
            latest.projects,
            latest.deletedProjects.map(({ id }) => id),
        );
    }
    return changed;
}

/** 订阅本地画布 store 保存与删除事件，自动调度云端差量同步。 */
export function startCanvasProjectSync() {
    if (storeSyncStop) return storeSyncStop;
    let active = true;
    let unsubSaves: (() => void) | undefined;
    let unsubStore: (() => void) | undefined;

    void resolveStore().then((store) => {
        if (!active) return;
        const scheduleCurrent = () => {
            const state = store.getState();
            scheduleCanvasSync(
                state.projects,
                state.deletedProjects.map(({ id }) => id),
            );
        };
        unsubSaves = store.getState().subscribeSaves((receipt) => {
            if (receipt.status === "saved") scheduleCurrent();
        });
        unsubStore = store.subscribe((state, prev) => {
            if (state.deletedProjects !== prev.deletedProjects && !Object.keys(state.projectDeletions).length) {
                scheduleCurrent();
            }
        });
    });

    storeSyncStop = () => {
        active = false;
        unsubSaves?.();
        unsubStore?.();
        storeSyncStop = null;
    };
    return storeSyncStop;
}
