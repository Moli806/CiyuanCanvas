import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after, beforeEach } from "node:test";
import type { CanvasDocument } from "@infinite-canvas/shared/canvas/schema/canvas";
import type { StorageAdapter } from "@infinite-canvas/shared/storage";
import type { CanvasDeletedProject, CanvasProject, CanvasSaveReceipt } from "../../src/stores/canvas/use-canvas-store.ts";

registerHooks({
    load(url, context, nextLoad) {
        if (/\.(png|jpe?g|webp|svg|css)$/i.test(url)) {
            return { format: "module", source: `export default ${JSON.stringify(url)};`, shortCircuit: true };
        }
        return nextLoad(url, context);
    },
});

const values = new Map<string, string>();
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
    },
});

const originalFetch = globalThis.fetch;
after(() => {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
});

function createMemoryCollection() {
    const map = new Map<string, unknown>();
    return {
        async getItem<T>(key: string) {
            return (map.get(key) as T | undefined) ?? null;
        },
        async setItem<T>(key: string, value: T) {
            map.set(key, value);
            return value;
        },
        async removeItem(key: string) {
            map.delete(key);
        },
        async iterate<T, R>(iterator: (value: T, key: string, iterationNumber: number) => R) {
            let idx = 0;
            for (const [key, value] of map.entries()) {
                const res = iterator(value as T, key, idx++);
                if (res !== undefined) return res;
            }
            return undefined;
        },
        async clear() {
            map.clear();
        },
    };
}

const { initializeStorage } = await import("../../src/services/storage/runtime.ts");
initializeStorage({
    kind: "browser",
    state: createMemoryCollection(),
    preferences: createMemoryCollection(),
    projects: createMemoryCollection(),
    works: createMemoryCollection(),
    images: createMemoryCollection(),
    media: createMemoryCollection(),
    chats: createMemoryCollection(),
    imageRecords: createMemoryCollection(),
    videoRecords: createMemoryCollection(),
    audioRecords: createMemoryCollection(),
    agentRecords: createMemoryCollection(),
    previews: createMemoryCollection(),
} as unknown as StorageAdapter);

const {
    bindCanvasSyncContext,
    flushCanvasSyncNow,
    getLegacyServerProjects,
    pullAndMergeCanvasProjects,
    resetCanvasSyncState,
    scheduleCanvasSync,
} = await import("../../src/ciyuan/project-sync.ts");
const { resetCiyuanSession } = await import("../../src/ciyuan/session.ts");

function makeDoc(id: string, title: string, updatedAt: string): CanvasDocument {
    return {
        schemaVersion: 1,
        id,
        title,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt,
        nodes: [],
        connections: [],
    };
}

function makeProject(id: string, title: string, updatedAt: string): CanvasProject {
    return {
        ...makeDoc(id, title, updatedAt),
        viewport: { x: 0, y: 0, k: 1 },
        backgroundMode: "lines",
        showImageInfo: false,
    };
}

function createFakeStore(initialProjects: CanvasProject[] = [], initialDeleted: CanvasDeletedProject[] = []) {
    let projects = [...initialProjects];
    let deletedProjects = [...initialDeleted];
    const listeners = new Set<(state: ReturnType<typeof getState>, prev: ReturnType<typeof getState>) => void>();
    const saveListeners = new Set<(receipt: CanvasSaveReceipt) => void>();
    const replaceProjects = (next: CanvasProject[], nextDeleted: CanvasDeletedProject[] = []) => {
        const prev = getState();
        projects = [...next];
        deletedProjects = [...nextDeleted];
        const current = getState();
        for (const l of listeners) l(current, prev);
    };
    const subscribeSaves = (listener: (receipt: CanvasSaveReceipt) => void) => {
        saveListeners.add(listener);
        return () => saveListeners.delete(listener);
    };
    const getState = () => ({
        hydrated: true,
        projects,
        deletedProjects,
        projectDeletions: {},
        replaceProjects,
        subscribeSaves,
    });
    return {
        getState,
        subscribe(listener: (state: ReturnType<typeof getState>, prev: ReturnType<typeof getState>) => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };
}

let prefs: ReturnType<typeof createMemoryCollection>;
let store: ReturnType<typeof createFakeStore>;

beforeEach(() => {
    resetCiyuanSession();
    prefs = createMemoryCollection();
    store = createFakeStore();
    bindCanvasSyncContext({ store, preferences: prefs });
});

function installFetchMock(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url === "/api/user/auth/refresh") {
            return new Response(
                JSON.stringify({
                    success: true,
                    data: { access_token: "tok", access_expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 7 } },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        }
        return handler(url, init);
    }) as typeof fetch;
}

test("only PUTs changed projects with X-Canvas-Base-Revision and persists revision in ciyuan-cloud-sync", async () => {
    const putCalls: Array<{ url: string; baseRev: string | null; body: unknown }> = [];
    installFetchMock(async (url, init) => {
        if (init?.method === "PUT" && url.startsWith("/api/canvas/projects/")) {
            putCalls.push({
                url,
                baseRev: new Headers(init.headers).get("X-Canvas-Base-Revision"),
                body: JSON.parse(String(init.body)),
            });
            return new Response(
                JSON.stringify({ success: true, data: { id: "p1", bytes: 42, saved_at: 100, revision: 2 } }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        }
        return new Response("not found", { status: 404 });
    });

    const p1 = makeProject("p1", "图1", "2026-12-01T01:00:00.000Z");
    const p2 = makeProject("p2", "图2", "2026-12-01T01:00:00.000Z");
    await prefs.setItem("ciyuan-cloud-sync", {
        p1: { revision: 1, updatedAt: "2026-12-01T00:00:00.000Z" },
        p2: { revision: 3, updatedAt: "2026-12-01T01:00:00.000Z" },
    });

    scheduleCanvasSync([p1, p2], []);
    await flushCanvasSyncNow();

    assert.equal(putCalls.length, 1);
    assert.equal(putCalls[0].url, "/api/canvas/projects/p1");
    assert.equal(putCalls[0].baseRev, "1");
    assert.equal((putCalls[0].body as Record<string, unknown>).viewport, undefined);

    const savedMeta = await prefs.getItem<Record<string, { revision: number; updatedAt: string }>>("ciyuan-cloud-sync");
    assert.deepEqual(savedMeta?.p1, { revision: 2, updatedAt: "2026-12-01T01:00:00.000Z" });
    assert.deepEqual(savedMeta?.p2, { revision: 3, updatedAt: "2026-12-01T01:00:00.000Z" });
});

test("tombstones win on pull: server project matching deletedProjects is never resurrected", async () => {
    const getCalls: string[] = [];
    store = createFakeStore([makeProject("p-keep", "保留", "2026-12-01T01:00:00.000Z")], [{ id: "p-del", deletedAt: "2026-12-01T00:30:00.000Z" }]);
    bindCanvasSyncContext({ store, preferences: prefs });

    installFetchMock(async (url, init) => {
        if (url === "/api/canvas/projects") {
            return new Response(
                JSON.stringify({
                    success: true,
                    data: {
                        projects: [{ id: "p-del", title: "复活测试", bytes: 10, created_at: 1, updated_at: 2, revision: 5 }],
                        deleted_projects: [{ id: "p-keep", deleted_at: 1700000000 }],
                    },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        }
        if (url.startsWith("/api/canvas/projects/")) {
            getCalls.push(url);
        }
        if (init?.method === "DELETE") {
            return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
        }
        return new Response("not found", { status: 404 });
    });

    await pullAndMergeCanvasProjects();
    assert.deepEqual(getCalls, []);
    assert.equal(store.getState().projects.length, 0);
    assert.equal(store.getState().deletedProjects.some((d) => d.id === "p-del"), true);
    assert.equal(store.getState().deletedProjects.some((d) => d.id === "p-keep"), true);
});

test("410 Gone on PUT removes local project and records tombstone", async () => {
    const p1 = makeProject("p-gone", "已删项目", "2026-12-01T02:00:00.000Z");
    store = createFakeStore([p1], []);
    bindCanvasSyncContext({ store, preferences: prefs });

    installFetchMock(async (url, init) => {
        if (init?.method === "PUT" && url === "/api/canvas/projects/p-gone") {
            return new Response(JSON.stringify({ success: false, message: "already deleted" }), { status: 410 });
        }
        return new Response("not found", { status: 404 });
    });

    scheduleCanvasSync([p1], []);
    await flushCanvasSyncNow();

    assert.equal(store.getState().projects.length, 0);
    assert.equal(store.getState().deletedProjects.some((d) => d.id === "p-gone"), true);
});

test("409 Conflict marks needsDownload and next pull forks local edits into a conflict copy", async () => {
    const local = makeProject("p-conf", "本地修改版", "2026-12-01T03:00:00.000Z");
    store = createFakeStore([local], []);
    bindCanvasSyncContext({ store, preferences: prefs });
    await prefs.setItem("ciyuan-cloud-sync", {
        "p-conf": { revision: 1, updatedAt: "2026-12-01T01:00:00.000Z" },
    });

    installFetchMock(async (url, init) => {
        if (init?.method === "PUT" && url === "/api/canvas/projects/p-conf") {
            return new Response(JSON.stringify({ success: false, message: "conflict" }), { status: 409 });
        }
        if (url === "/api/canvas/projects") {
            return new Response(
                JSON.stringify({
                    success: true,
                    data: { projects: [{ id: "p-conf", title: "远端最新版", bytes: 20, created_at: 1, updated_at: 2, revision: 2 }] },
                }),
                { status: 200 },
            );
        }
        if (url === "/api/canvas/projects/p-conf") {
            return new Response(
                JSON.stringify({
                    success: true,
                    data: { id: "p-conf", title: "远端最新版", revision: 2, data: makeDoc("p-conf", "远端最新版", "2026-12-01T02:00:00.000Z") },
                }),
                { status: 200 },
            );
        }
        return new Response("not found", { status: 404 });
    });

    scheduleCanvasSync([local], []);
    await flushCanvasSyncNow();

    // 冲突后再调度一次 PUT 应被 needsDownload 阻断，直到拉取合并。
    await pullAndMergeCanvasProjects();

    const titles = store.getState().projects.map((p) => p.title);
    assert.equal(titles.includes("远端最新版"), true);
    assert.equal(titles.includes("本地修改版（冲突副本）"), true);
    assert.equal(store.getState().projects.length, 2);
});

test("skips invalid v0.20 server projects and collects them into getLegacyServerProjects", async () => {
    installFetchMock(async (url) => {
        if (url === "/api/canvas/projects") {
            return new Response(
                JSON.stringify({
                    success: true,
                    data: { projects: [{ id: "legacy-1", title: "老版本项目", bytes: 10, created_at: 1, updated_at: 2, revision: 1 }] },
                }),
                { status: 200 },
            );
        }
        if (url === "/api/canvas/projects/legacy-1") {
            return new Response(
                JSON.stringify({
                    success: true,
                    data: {
                        id: "legacy-1",
                        title: "老版本项目",
                        revision: 1,
                        data: { id: "legacy-1", title: "老版本项目", nodes: [{ id: "n1", type: "config" }], connections: [] },
                    },
                }),
                { status: 200 },
            );
        }
        return new Response("not found", { status: 404 });
    });

    const changed = await pullAndMergeCanvasProjects();
    assert.equal(changed, 0);
    assert.equal(store.getState().projects.length, 0);
    const legacy = getLegacyServerProjects();
    assert.equal(legacy.length, 1);
    assert.equal(legacy[0].meta.id, "legacy-1");
});

test("resetCanvasSyncState aborts queued sync and stops further network calls", async () => {
    let calls = 0;
    installFetchMock(async () => {
        calls += 1;
        return new Response(JSON.stringify({ success: true, data: { id: "p1", revision: 1 } }), { status: 200 });
    });

    scheduleCanvasSync([makeProject("p1", "图1", "2026-12-01T01:00:00.000Z")], []);
    resetCanvasSyncState();
    await flushCanvasSyncNow();

    assert.equal(calls, 0);
});

test("pullAndMergeCanvasProjects does not persist cloudMeta when aborted during flush", async () => {
    let flushStarted!: () => void;
    let releaseFlush!: () => void;
    const onFlushStarted = new Promise<void>((res) => { flushStarted = res; });
    const waitFlush = new Promise<void>((res) => { releaseFlush = res; });

    store = createFakeStore([], []);
    const baseGetState = store.getState;
    store.getState = () => ({
        ...baseGetState(),
        async flush() {
            flushStarted();
            await waitFlush;
        },
    });
    bindCanvasSyncContext({ store, preferences: prefs });

    installFetchMock(async (url) => {
        if (url === "/api/canvas/projects") {
            return new Response(
                JSON.stringify({
                    success: true,
                    data: { projects: [{ id: "p-abort", title: "远端", bytes: 10, created_at: 1, updated_at: 2, revision: 3 }] },
                }),
                { status: 200 },
            );
        }
        if (url === "/api/canvas/projects/p-abort") {
            return new Response(
                JSON.stringify({
                    success: true,
                    data: { id: "p-abort", title: "远端", revision: 3, data: makeDoc("p-abort", "远端", "2026-12-01T02:00:00.000Z") },
                }),
                { status: 200 },
            );
        }
        return new Response("not found", { status: 404 });
    });

    const pullPromise = pullAndMergeCanvasProjects();
    await onFlushStarted;
    resetCanvasSyncState();
    releaseFlush();

    const changed = await pullPromise;
    assert.equal(changed, 0);
    assert.equal(await prefs.getItem("ciyuan-cloud-sync"), null);
});

test("pullAndMergeCanvasProjects re-downloads body when cloudMeta matches but local project body is missing", async () => {
    store = createFakeStore([], []);
    bindCanvasSyncContext({ store, preferences: prefs });
    await prefs.setItem("ciyuan-cloud-sync", {
        "p-missing": { revision: 2, updatedAt: "2026-12-01T02:00:00.000Z" },
    });

    let detailReads = 0;
    installFetchMock(async (url) => {
        if (url === "/api/canvas/projects") {
            return new Response(
                JSON.stringify({
                    success: true,
                    data: { projects: [{ id: "p-missing", title: "缺失正文", bytes: 10, created_at: 1, updated_at: 2, revision: 2 }] },
                }),
                { status: 200 },
            );
        }
        if (url === "/api/canvas/projects/p-missing") {
            detailReads += 1;
            return new Response(
                JSON.stringify({
                    success: true,
                    data: { id: "p-missing", title: "缺失正文", revision: 2, data: makeDoc("p-missing", "缺失正文", "2026-12-01T02:00:00.000Z") },
                }),
                { status: 200 },
            );
        }
        return new Response("not found", { status: 404 });
    });

    const changed = await pullAndMergeCanvasProjects();
    assert.equal(changed, 1);
    assert.equal(detailReads, 1);
    assert.equal(store.getState().projects.length, 1);
    assert.equal(store.getState().projects[0].id, "p-missing");
});
