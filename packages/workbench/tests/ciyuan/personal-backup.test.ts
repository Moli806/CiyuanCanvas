import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after, afterEach } from "node:test";
import type { StorageAdapter } from "@infinite-canvas/shared/storage";
import type { CanvasDeletedProject, CanvasProject, CanvasSaveReceipt, CanvasStore } from "../../src/stores/canvas/use-canvas-store.ts";
import type { Asset } from "../../src/stores/use-asset-store.ts";

registerHooks({
    load(url, context, nextLoad) {
        if (/\.(png|jpe?g|webp|svg|css)$/i.test(url)) {
            return { format: "module", source: `export default ${JSON.stringify(url)};`, shortCircuit: true };
        }
        return nextLoad(url, context);
    },
});

function createMemoryCollection() {
    const map = new Map<string, unknown>();
    return {
        map,
        async getItem<T>(key: string) { return (map.get(key) as T | undefined) ?? null; },
        async setItem<T>(key: string, value: T) { map.set(key, value); return value; },
        async removeItem(key: string) { map.delete(key); },
        async iterate<T, R>(iterator: (value: T, key: string, iterationNumber: number) => R) {
            let idx = 0;
            for (const [key, value] of map.entries()) {
                const res = iterator(value as T, key, idx++);
                if (res !== undefined) return res;
            }
            return undefined;
        },
        async clear() { map.clear(); },
    };
}

const localStorageValues = new Map<string, string>();
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
        getItem: (key: string) => localStorageValues.get(key) ?? null,
        setItem: (key: string, value: string) => localStorageValues.set(key, value),
        removeItem: (key: string) => localStorageValues.delete(key),
    },
});

const { initializeStorage } = await import("../../src/services/storage/runtime.ts");
initializeStorage({
    kind: "browser",
    state: createMemoryCollection(),
    preferences: createMemoryCollection(),
    projects: createMemoryCollection(),
    works: createMemoryCollection(),
    images: createMemoryCollection(),
    previews: createMemoryCollection(),
    media: createMemoryCollection(),
    imageRecords: createMemoryCollection(),
    videoRecords: createMemoryCollection(),
    audioRecords: createMemoryCollection(),
    model3dRecords: createMemoryCollection(),
    agentRecords: createMemoryCollection(),
    chats: createMemoryCollection(),
    pluginData: () => createMemoryCollection(),
    pluginFiles: () => createMemoryCollection(),
    installArchive: async () => undefined,
    editAssetLibrary: async () => undefined,
    comparePluginSyncData: async () => true,
    claimVideoTask: async () => null,
} as unknown as StorageAdapter);

const { bindCanvasSyncContext, getCanvasCloudRevision, resetCanvasSyncState, syncCanvasProjectsNow } = await import("../../src/ciyuan/project-sync.ts");
const { bindPersonalBackupContext, backupToWebdav, restoreFromWebdav } = await import("../../src/ciyuan/personal-backup.ts");
const { resetCiyuanSession } = await import("../../src/ciyuan/session.ts");

const originalFetch = globalThis.fetch;
const cloudPath = `/canvas-assets/${"a".repeat(32)}.png`;
const localBytes = new Blob(["local-original"], { type: "image/png" });
const serverBytes = new Blob(["server-original"], { type: "image/png" });
const savedAt = "2026-11-24T10:00:00.000Z";
const emptyProfile = { url: "https://nas.example.test/dav", username: "u", password: "p", directory: "ciyuan-canvas", lastSyncedAt: "" };

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((res) => { resolve = res; });
    return { promise, resolve };
}

function harness({ onCloudPut, onFlush }: { onCloudPut?: (id: string) => Promise<void> | void; onFlush?: () => Promise<void> | void } = {}) {
    const dav = new Map<string, Blob>();
    const images = createMemoryCollection();
    const previews = createMemoryCollection();
    const media = createMemoryCollection();
    const imageRecords = createMemoryCollection();
    const videoRecords = createMemoryCollection();
    const audioRecords = createMemoryCollection();
    const model3dRecords = createMemoryCollection();
    const preferences = createMemoryCollection();

    void images.map.set("image:local", localBytes);
    void imageRecords.map.set("history", {
        id: "history",
        createdAt: 12,
        title: "History",
        time: "10:00",
        prompt: "p",
        model: "outside::approved",
        references: [],
        durationMs: 100,
        size: "1024x1024",
        status: "success",
        config: { apiKey: "PRIVATE-HISTORY", model: "outside::approved", size: "1024x1024", imageModel: "outside::approved", quality: "high", count: "1" },
        successCount: 1,
        failCount: 0,
        imageCount: 1,
        quality: "high",
        images: [{ id: "image", dataUrl: cloudPath, width: 100, height: 100, bytes: 15, mimeType: "image/png", durationMs: 0 }],
    });
    void imageRecords.map.set("ongoing", { id: "ongoing", createdAt: 13, status: "pending", requestIds: ["PRIVATE-TASK"] });

    const uploaded: string[] = [];
    const savedProjects: string[] = [];
    const remoteReads: string[] = [];
    let flushCount = 0;
    let serverAvailable = true;
    let userId = 12;
    const ciyuanListeners = new Set<(state: { user: { id: number } | null; status: string }) => void>();
    localStorageValues.set("ciyuan-canvas-owner", String(userId));

    const project: CanvasProject = {
        schemaVersion: 1,
        id: "original",
        title: "Original",
        createdAt: savedAt,
        updatedAt: savedAt,
        viewport: { x: 0, y: 0, k: 1 },
        backgroundMode: "dots",
        showImageInfo: false,
        nodes: [
            { id: "photo", type: "image", title: "Photo", position: { x: 5, y: 1 }, width: 320, height: 240, metadata: { content: cloudPath, model: "outside::approved", baseUrl: "PRIVATE-ENDPOINT", apiKey: "PRIVATE-KEY" } },
            { id: "local", type: "image", title: "Local", position: { x: 0, y: 0 }, width: 320, height: 240, metadata: { storageKey: "image:local", content: "blob:expired" } },
            { id: "external", type: "video", title: "Ext", position: { x: 0, y: 0 }, width: 320, height: 240, metadata: { content: "https://private.example/video?token=PRIVATE-TOKEN", webVideoSubmissionId: "PRIVATE-TASK" } },
        ],
        connections: [],
    };

    const canvasListeners = new Set<(state: CanvasStore, prev: CanvasStore) => void>();
    const saveListeners = new Set<(receipt: CanvasSaveReceipt) => void>();
    const canvasState = {
        hydrated: true,
        loadError: "",
        projects: [project] as CanvasProject[],
        deletedProjects: [{ id: "deleted", deletedAt: savedAt }] as CanvasDeletedProject[],
        projectDeletions: {},
        replaceProjects(projects: CanvasProject[], deletedProjects: CanvasDeletedProject[] = canvasState.deletedProjects) {
            const prev = { ...canvasState } as unknown as CanvasStore;
            canvasState.projects = projects;
            canvasState.deletedProjects = deletedProjects;
            canvasListeners.forEach((cb) => cb(canvasState as unknown as CanvasStore, prev));
        },
        subscribeSaves(listener: (receipt: CanvasSaveReceipt) => void) {
            saveListeners.add(listener);
            return () => saveListeners.delete(listener);
        },
        async flush() {
            flushCount += 1;
            await onFlush?.();
        },
    };

    const assetState = {
        hydrated: true,
        loadError: "",
        assets: [{
            id: "asset",
            kind: "image" as const,
            title: "Photo",
            coverUrl: cloudPath,
            createdAt: savedAt,
            updatedAt: savedAt,
            data: { dataUrl: cloudPath, width: 100, height: 100, bytes: 15, mimeType: "image/png" },
            metadata: { token: "PRIVATE-ASSET" },
        }] as Asset[],
        async replaceAssets(assets: Asset[]) {
            assetState.assets = assets;
        },
        async flushAssetWrites() {},
    };

    bindCanvasSyncContext({
        store: {
            getState: () => canvasState as unknown as CanvasStore,
            subscribe: (cb) => {
                canvasListeners.add(cb);
                return () => canvasListeners.delete(cb);
            },
        },
        preferences,
    });

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/user/auth/refresh") {
            return Response.json({
                success: true,
                data: { access_token: "tok", access_expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: userId } },
            });
        }
        if (url.startsWith("/api/canvas/projects/") && init?.method === "PUT") {
            const id = url.slice("/api/canvas/projects/".length);
            savedProjects.push(id);
            await onCloudPut?.(id);
            return Response.json({ success: true, data: { id, bytes: 100, saved_at: 100, revision: 1 } });
        }
        remoteReads.push(url);
        if (url.startsWith("blob:")) throw new TypeError("Expired");
        assert.equal(url, cloudPath);
        assert.equal(init?.credentials, "omit");
        return serverAvailable ? new Response(serverBytes) : new Response(null, { status: 404 });
    }) as typeof fetch;

    const davApi = {
        downloadWebdavFile: async (_cfg: typeof emptyProfile, path: string) => dav.get(path) ?? null,
        uploadWebdavFile: async (_cfg: typeof emptyProfile, path: string, blob: Blob) => { dav.set(path, blob); },
        webdavFileHasSize: async (_cfg: typeof emptyProfile, path: string, size: number) => dav.get(path)?.size === size,
    };

    bindPersonalBackupContext({
        canvasStore: canvasState,
        assetStore: assetState,
        ciyuanStore: {
            getState: () => ({ user: { id: userId }, status: "ready", models: [{ id: "approved" }] }),
            subscribe: (cb) => {
                ciyuanListeners.add(cb);
                return () => ciyuanListeners.delete(cb);
            },
        },
        images,
        previews,
        media,
        imageRecords,
        videoRecords,
        audioRecords,
        model3dRecords,
        pullProjects: async () => 0,
        syncProjectsNow: syncCanvasProjectsNow,
        getCloudRevision: getCanvasCloudRevision,
        uploadAsset: async (blob) => {
            const textBody = blob instanceof Blob ? await blob.text() : String(blob);
            uploaded.push(textBody);
            return `/canvas-assets/${String(uploaded.length).padStart(32, "0")}.png`;
        },
        makeThumbnail: async (blob) => blob,
        dav: davApi,
    });

    return {
        dav,
        davApi,
        images,
        previews,
        media,
        imageRecords,
        model3dRecords,
        preferences,
        uploaded,
        remoteReads,
        canvasState,
        assetState,
        savedProjects,
        get flushCount() { return flushCount; },
        expireOriginals() {
            serverAvailable = false;
            images.map.clear();
        },
        changeOwner(id: number) {
            userId = id;
            localStorageValues.set("ciyuan-canvas-owner", String(id));
            ciyuanListeners.forEach((cb) => cb({ status: "ready", user: { id } }));
        },
        manifest: async () => JSON.parse(await dav.get("ciyuan/12/manifest.json")!.text()),
        writeManifest: (value: unknown) => dav.set("ciyuan/12/manifest.json", new Blob([JSON.stringify(value)])),
    };
}

afterEach(() => {
    globalThis.fetch = originalFetch;
    bindPersonalBackupContext(null);
    bindCanvasSyncContext(null);
    resetCanvasSyncState();
    resetCiyuanSession();
    localStorageValues.clear();
});

after(() => {
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
});

test("backs up real local and server bytes, then restores copies, safe model choices and reusable local media", async () => {
    const fixture = harness();
    const summary = await backupToWebdav(emptyProfile);
    assert.equal(summary.files, 2);
    assert.equal(summary.missingFiles, 1);
    assert.ok(fixture.remoteReads.every((path) => path === cloudPath));

    const manifest = await fixture.manifest();
    assert.equal(manifest.version, 3);
    assert.equal(manifest.format, "v1");
    assert.doesNotMatch(JSON.stringify(manifest), /PRIVATE|private\.example|webVideoSubmissionId|revision|deletedProjects|blob:expired/);
    assert.equal(manifest.data.projects[0].nodes[0].metadata.model, "ciyuan::approved");
    assert.equal(manifest.data.imageLogs[0].status, "success");
    assert.equal(manifest.data.imageLogs.length, 1);

    const binary = [...fixture.dav].filter(([path]) => path.includes("/files/"));
    assert.deepEqual((await Promise.all(binary.map(([, blob]) => blob.text()))).sort(), ["local-original", "server-original"]);

    fixture.images.map.clear();
    fixture.previews.map.clear();
    fixture.assetState.assets = [];
    fixture.imageRecords.map.clear();
    const original = { ...fixture.canvasState.projects[0], updatedAt: "newer", title: "Still editing" };
    fixture.canvasState.projects = [original];
    await fixture.preferences.setItem("ciyuan-cloud-sync", { original: { revision: 41, updatedAt: "newer" } });

    const result = await restoreFromWebdav(emptyProfile);
    assert.equal(result.projects, 1);
    assert.equal(result.assets, 1);
    assert.equal(result.imageLogs, 1);
    assert.deepEqual(fixture.uploaded.sort(), ["local-original", "server-original"]);

    const [copy, retained] = fixture.canvasState.projects;
    assert.equal(retained, original);
    assert.equal(await getCanvasCloudRevision(retained.id), 41);
    assert.equal(await getCanvasCloudRevision(copy.id), 1);
    assert.deepEqual(fixture.savedProjects, [copy.id]);
    assert.equal(fixture.flushCount, 1);
    assert.notEqual(copy.id, original.id);
    const restoredMedia = copy.nodes[1].metadata!;
    assert.match(restoredMedia.content || "", /^\/canvas-assets\//);
    assert.equal(await (fixture.images.map.get(restoredMedia.storageKey!) as Blob).text(), "local-original");
    assert.ok(fixture.previews.map.has(restoredMedia.storageKey!));
    assert.match((fixture.assetState.assets[0] as Extract<Asset, { kind: "image" }>).data.dataUrl || "", /^\/canvas-assets\//);

    const second = await restoreFromWebdav(emptyProfile);
    assert.deepEqual([second.projects, second.assets, second.imageLogs, second.files], [0, 0, 0, 0]);
    assert.equal(fixture.canvasState.deletedProjects.length, 1);

    fixture.dav.delete(binary[0][0]);
    await backupToWebdav(emptyProfile);
    assert.ok(fixture.dav.has(binary[0][0]));
});

test("a deliberately deleted restore copy can be recovered again without reviving its tombstone", async () => {
    const fixture = harness();
    await backupToWebdav(emptyProfile);
    await restoreFromWebdav(emptyProfile);
    const firstCopy = fixture.canvasState.projects.shift()!;
    fixture.canvasState.deletedProjects.push({ id: firstCopy.id, deletedAt: savedAt });
    const again = await restoreFromWebdav(emptyProfile);
    assert.equal(again.projects, 1);
    assert.notEqual(fixture.canvasState.projects[0].id, firstCopy.id);
    assert.equal(fixture.canvasState.deletedProjects.at(-1)!.id, firstCopy.id);
    assert.equal((await restoreFromWebdav(emptyProfile)).projects, 0);
});

test("restore resolves only after both the browser flush and the cloud sync have completed", async () => {
    const flushing = deferred();
    const flushed = deferred();
    const saving = deferred();
    const saved = deferred();
    const fixture = harness({
        onFlush: () => { flushing.resolve(); return flushed.promise; },
        onCloudPut: () => { saving.resolve(); return saved.promise; },
    });
    await backupToWebdav(emptyProfile);
    let finished = false;
    const restore = restoreFromWebdav(emptyProfile).then(() => { finished = true; });
    await flushing.promise;
    assert.equal(finished, false);
    flushed.resolve();
    await saving.promise;
    assert.equal(finished, false);
    saved.resolve();
    await restore;
    assert.equal(fixture.canvasState.projects.length, 2);
});

test("a later backup recovers expired originals from the preceding archive and keeps its last good manifest on corruption", async () => {
    const fixture = harness();
    const original = await backupToWebdav(emptyProfile);
    fixture.expireOriginals();
    const second = await backupToWebdav(emptyProfile);
    assert.equal(second.files, original.files);
    assert.equal(second.missingFiles, original.missingFiles);

    const lastGood = fixture.dav.get("ciyuan/12/manifest.json");
    const hash = Object.keys((await fixture.manifest()).files)[0];
    fixture.dav.delete(`ciyuan/12/files/${hash}`);
    await assert.rejects(backupToWebdav(emptyProfile), /缺失或损坏/);
    assert.equal(fixture.dav.get("ciyuan/12/manifest.json"), lastGood);
});

test("rejects legacy, foreign-owner and malformed manifests, while skipping missing or damaged individual remote media", async () => {
    const fixture = harness();
    fixture.dav.set("canvas/manifest.json", new Blob(["legacy"]));
    await assert.rejects(restoreFromWebdav(emptyProfile), /还没有备份/);
    await backupToWebdav(emptyProfile);
    const manifest = await fixture.manifest();
    fixture.writeManifest({ ...manifest, ownerId: 13 });
    await assert.rejects(restoreFromWebdav(emptyProfile), /其他词元账号/);
    fixture.writeManifest({ ...manifest, version: 99 });
    await assert.rejects(restoreFromWebdav(emptyProfile), /格式或内容有误/);

    const badRefManifest = structuredClone(manifest);
    badRefManifest.data.projects[0].nodes[0].metadata.content = "media:not-a-valid-sha256";
    fixture.writeManifest(badRefManifest);
    await assert.rejects(restoreFromWebdav(emptyProfile), /格式或内容有误/);
    assert.equal(fixture.canvasState.projects.length, 1);
    assert.equal(fixture.uploaded.length, 0);

    fixture.writeManifest(manifest);
    const hashes = Object.keys(manifest.files);
    assert.equal(hashes.length, 2);
    fixture.dav.set(`ciyuan/12/files/${hashes[0]}`, new Blob(["x".repeat(manifest.files[hashes[0]].bytes)]));
    fixture.images.map.clear();
    fixture.assetState.assets = [];
    fixture.imageRecords.map.clear();
    const partial = await restoreFromWebdav(emptyProfile);
    assert.equal(partial.projects, 1);
    assert.equal(partial.files, 1);
    assert.equal(partial.missingFiles, (manifest.missingFiles || 0) + 1);
    assert.equal(fixture.uploaded.length, 1);
});

test("merges duplicate storageKey slots with a later valid server path and sanitizes out-of-range numeric backup fields", async () => {
    const fixture = harness();
    fixture.images.map.clear();
    fixture.canvasState.projects = [
        {
            schemaVersion: 1,
            id: "dup-slot",
            title: "Slot merge",
            createdAt: savedAt,
            updatedAt: savedAt,
            nodes: [
                { id: "n1", type: "image", title: "n1", width: -300, height: Number.NaN, position: { x: 0, y: 0 }, metadata: { storageKey: "image:shared", content: "blob:expired", fontSize: -12, count: 0 } },
                { id: "n2", type: "image", title: "n2", width: 480, height: 320, position: { x: 10, y: 20 }, metadata: { storageKey: "image:shared", content: cloudPath, fontSize: 18, count: 3 } },
            ],
            connections: [],
            viewport: { x: 0, y: 0, k: -5 },
            backgroundMode: "dots",
            showImageInfo: false,
        },
    ];
    fixture.assetState.assets = [];
    fixture.imageRecords.map.clear();

    const summary = await backupToWebdav(emptyProfile);
    assert.equal(summary.files, 1);
    assert.equal(summary.missingFiles, 0);

    const manifest = await fixture.manifest();
    const [n1, n2] = manifest.data.projects[0].nodes;
    assert.match(n1.metadata.content, /^media:[a-f0-9]{64}$/);
    assert.equal(n1.metadata.content, n2.metadata.content);
    assert.equal(n1.width, undefined);
    assert.equal(n1.height, undefined);
    assert.equal(n1.metadata.fontSize, undefined);
    assert.equal(n1.metadata.count, undefined);
    assert.equal(n2.width, 480);
    assert.equal(n2.height, 320);
    assert.equal(n2.metadata.fontSize, 18);
    assert.equal(n2.metadata.count, 3);
    assert.equal(manifest.data.projects[0].viewport.k, 1);
});

test("switching accounts during a delayed WebDAV file download prevents upload and data application", async () => {
    const fixture = harness();
    await backupToWebdav(emptyProfile);
    const previous = fixture.davApi.downloadWebdavFile;
    fixture.davApi.downloadWebdavFile = async (config, path, signal) => {
        if (path.includes("/files/")) {
            fixture.changeOwner(13);
            assert.equal(signal?.aborted, true);
        }
        return previous(config, path);
    };
    await assert.rejects(restoreFromWebdav(emptyProfile), { name: "AbortError" });
    assert.deepEqual(fixture.uploaded, []);
    assert.equal(fixture.canvasState.projects.length, 1);
    await assert.rejects(restoreFromWebdav(emptyProfile), /还没有备份/);
});

test("version 2 legacy v0.20 backup is migrated through convertV020* converters including config-node lowering", async () => {
    const fixture = harness();
    fixture.images.map.clear();
    fixture.assetState.assets = [];
    fixture.imageRecords.map.clear();

    const payloadBytes = new Blob(["legacy-v2-png"], { type: "image/png" });
    const digestBuf = await crypto.subtle.digest("SHA-256", await payloadBytes.arrayBuffer());
    const hash = Array.from(new Uint8Array(digestBuf), (b) => b.toString(16).padStart(2, "0")).join("");
    fixture.dav.set(`ciyuan/12/files/${hash}`, payloadBytes);

    const v2Manifest = {
        app: "ciyuan-canvas",
        version: 2,
        ownerId: 12,
        syncedAt: savedAt,
        missingFiles: 0,
        files: { [hash]: { mime: "image/png", bytes: payloadBytes.size } },
        data: {
            projects: [{
                id: "old_proj_1",
                title: "旧项目",
                createdAt: savedAt,
                updatedAt: savedAt,
                viewport: { x: 10, y: 20, k: 0.8 },
                nodes: [
                    { id: "cfg1", type: "config", position: { x: 0, y: 0 }, metadata: { prompt: "赛博城市", model: "outside::approved", size: "1024x1024", status: "idle" } },
                    { id: "img1", type: "image", position: { x: 200, y: 0 }, metadata: { content: `media:${hash}`, status: "loading", references: [`media:${hash}`] } },
                ],
                connections: [{ id: "c1", fromNodeId: "cfg1", toNodeId: "img1" }],
                chatSessions: [{ id: "chat1", title: "old" }],
            }],
            assets: [{
                id: "old_asset_1",
                kind: "image",
                title: "旧资产",
                coverUrl: `media:${hash}`,
                createdAt: savedAt,
                updatedAt: savedAt,
                data: { dataUrl: `media:${hash}`, width: 100, height: 100, bytes: payloadBytes.size, mimeType: "image/png" },
            }],
            imageLogs: [{
                id: "old_log_1",
                createdAt: 100,
                status: "success",
                model: "approved",
                config: { imageModel: "approved", size: "1024x1024", quality: "high", count: "1" },
                references: [],
                images: [{ id: "i1", dataUrl: `media:${hash}`, width: 100, height: 100, bytes: payloadBytes.size, mimeType: "image/png", durationMs: 0 }],
            }],
            videoLogs: [],
        },
    };
    fixture.writeManifest(v2Manifest);

    const summary = await restoreFromWebdav(emptyProfile);
    assert.equal(summary.projects, 1);
    assert.equal(summary.assets, 1);
    assert.equal(summary.imageLogs, 1);
    assert.equal(summary.files, 1);

    const restored = fixture.canvasState.projects[0];
    assert.equal(restored.schemaVersion, 1);
    assert.match(restored.title, /^旧项目（备份副本）$/);
    assert.equal(restored.nodes.length, 1);
    assert.equal(restored.nodes[0].id, "img1");
    assert.equal(restored.nodes[0].metadata?.prompt, "赛博城市");
    assert.equal(restored.nodes[0].metadata?.model, "ciyuan::approved");
    assert.equal(restored.nodes[0].metadata?.status, "error");
    assert.match(restored.nodes[0].metadata?.content || "", /^\/canvas-assets\//);
    assert.deepEqual(restored.connections, []);
    assert.equal((await getCanvasCloudRevision(restored.id)), 1);
    assert.equal(fixture.assetState.assets.length, 1);
});

test("backs up and restores 3D generation records with .glb media bytes", async () => {
    const fixture = harness();
    const glbBytes = new Blob(["glTF-binary-payload"], { type: "model/gltf-binary" });
    fixture.media.map.set("model3d:mesh1", glbBytes);
    fixture.model3dRecords.map.set("m3d-1", {
        id: "m3d-1",
        createdAt: 20,
        title: "3D 测试",
        time: "10:05",
        prompt: "robot",
        model: "outside::approved",
        references: [],
        durationMs: 250,
        size: "medium",
        status: "success",
        config: {
            model: "outside::approved",
            model3dModel: "outside::approved",
            model3dQuality: "medium",
            model3dSmoothness: "smooth",
            model3dTexture: "standard",
            model3dFormat: "glb",
        },
        model3d: {
            id: "mesh-out-1",
            storageKey: "model3d:mesh1",
            width: 0,
            height: 0,
            bytes: glbBytes.size,
            mimeType: "model/gltf-binary",
            durationMs: 0,
        },
    });

    const backupSummary = await backupToWebdav(emptyProfile);
    assert.equal(backupSummary.model3dLogs, 1);

    fixture.media.map.clear();
    fixture.model3dRecords.map.clear();
    fixture.images.map.clear();
    fixture.imageRecords.map.clear();
    fixture.assetState.assets = [];
    fixture.canvasState.projects = [];

    const restoreSummary = await restoreFromWebdav(emptyProfile);
    assert.equal(restoreSummary.model3dLogs, 1);
    const restoredLog = fixture.model3dRecords.map.get("m3d-1") as { model3d?: { storageKey?: string; mimeType?: string } } | undefined;
    assert.ok(restoredLog?.model3d?.storageKey);
    assert.equal(restoredLog?.model3d?.mimeType, "model/gltf-binary");
    const restoredBlob = fixture.media.map.get(restoredLog!.model3d!.storageKey!) as Blob | undefined;
    assert.ok(restoredBlob);
    assert.equal(await restoredBlob!.text(), "glTF-binary-payload");
});

test("restore skips tombstoned projects without failing with cloudIncomplete", async () => {
    const fixture = harness();
    const tombstonedCopyId = `wd-copy-${"b".repeat(40)}`;
    fixture.canvasState.projects = [{ ...fixture.canvasState.projects[0], id: tombstonedCopyId }];
    await backupToWebdav(emptyProfile);

    // 模拟在拉取检查后、应用恢复前，该副本项目被并发标记为墓碑；恢复必须跳过且不抛 cloudIncomplete。
    fixture.canvasState.projects = [];
    fixture.canvasState.deletedProjects = [];
    fixture.images.map.clear();
    fixture.imageRecords.map.clear();
    fixture.assetState.assets = [];
    const previousDownload = fixture.davApi.downloadWebdavFile;
    let markedDeleted = false;
    fixture.davApi.downloadWebdavFile = async (cfg, path, signal) => {
        if (!markedDeleted && path.includes("/files/")) {
            markedDeleted = true;
            fixture.canvasState.deletedProjects = [{ id: tombstonedCopyId, deletedAt: savedAt }];
        }
        return previousDownload(cfg, path, signal);
    };

    const restoreSummary = await restoreFromWebdav(emptyProfile);
    assert.equal(restoreSummary.projects, 0);
    assert.equal(fixture.canvasState.projects.length, 0);
});
