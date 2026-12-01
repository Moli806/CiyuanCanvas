import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after, beforeEach } from "node:test";
import type { StorageAdapter } from "@infinite-canvas/shared/storage";
import { assetLibraryKey } from "@infinite-canvas/shared/sync-records";
import type { LegacySource } from "../../src/ciyuan/migrate-v020.ts";
import type { CanvasDeletedProject, CanvasProject } from "../../src/stores/canvas/use-canvas-store.ts";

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

const stateCol = createMemoryCollection();
const prefCol = createMemoryCollection();
const imagesCol = createMemoryCollection();
const previewsCol = createMemoryCollection();
const mediaCol = createMemoryCollection();
const imageRecordsCol = createMemoryCollection();
const videoRecordsCol = createMemoryCollection();

const { initializeStorage } = await import("../../src/services/storage/runtime.ts");
initializeStorage({
    kind: "browser",
    state: stateCol,
    preferences: prefCol,
    projects: createMemoryCollection(),
    works: createMemoryCollection(),
    images: imagesCol,
    previews: previewsCol,
    media: mediaCol,
    imageRecords: imageRecordsCol,
    videoRecords: videoRecordsCol,
    audioRecords: createMemoryCollection(),
    agentRecords: createMemoryCollection(),
    chats: createMemoryCollection(),
    pluginData: () => createMemoryCollection(),
    pluginFiles: () => createMemoryCollection(),
    installArchive: async () => undefined,
    editAssetLibrary: async () => undefined,
    comparePluginSyncData: async () => true,
    claimVideoTask: async () => null,
} as unknown as StorageAdapter);

const {
    V020_MIGRATION_PREFERENCE_KEY,
    convertLegacyServerProjects,
    convertV020Project,
    migrateV020LocalData,
    normalizeV020ModelValue,
} = await import("../../src/ciyuan/migrate-v020.ts");
const { createV020PresetWorkflowProject, V020_PRESET_NODE_IDS } = await import("../../src/ciyuan/legacy/v020-preset.ts");
const { createPresetWorkflowProject, PRESET_WORKFLOW_PROJECT_ID } = await import("../../src/ciyuan/preset-workflow.ts");
const {
    bindCanvasSyncContext,
    flushCanvasSyncNow,
    getLegacyServerProjects,
    pullAndMergeCanvasProjects,
    resetCanvasSyncState,
} = await import("../../src/ciyuan/project-sync.ts");

function createMemoryStore(initialProjects: CanvasProject[] = [], initialDeleted: CanvasDeletedProject[] = []) {
    const state = {
        hydrated: true,
        projects: [...initialProjects],
        deletedProjects: [...initialDeleted],
        projectDeletions: {} as Record<string, "pending" | "error">,
        replaceProjects(projects: CanvasProject[], deletedProjects: CanvasDeletedProject[] = []) {
            state.projects = projects;
            state.deletedProjects = deletedProjects;
        },
        subscribeSaves() {
            return () => undefined;
        },
    };
    return {
        getState: () => state,
        subscribe: () => () => undefined,
    };
}

function createMemoryLegacySource(opts: {
    exists?: boolean;
    owner?: string | null;
    states?: Record<string, unknown>;
    imageLogs?: Array<[string, unknown]>;
    videoLogs?: Array<[string, unknown]>;
    blobs?: Record<string, Record<string, Blob>>;
}): LegacySource {
    const states = new Map<string, string>(
        Object.entries(opts.states ?? {}).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]),
    );
    return {
        exists: async () => opts.exists ?? true,
        ownerId: () => opts.owner ?? null,
        readState: async (key) => states.get(key) ?? null,
        iterateStore: async (storeName, fn) => {
            const list = storeName === "image_generation_logs"
                ? (opts.imageLogs ?? [])
                : storeName === "video_generation_logs"
                    ? (opts.videoLogs ?? [])
                    : [];
            for (const [k, v] of list) {
                await fn(v as any, k);
            }
        },
        readBlob: async (storeName, key) => opts.blobs?.[storeName]?.[key] ?? null,
    };
}

beforeEach(async () => {
    values.clear();
    await stateCol.clear();
    await prefCol.clear();
    await imagesCol.clear();
    await previewsCol.clear();
    await mediaCol.clear();
    await imageRecordsCol.clear();
    await videoRecordsCol.clear();
    resetCanvasSyncState();
    bindCanvasSyncContext(null);
});

test("transfers Config parameters and prompt downstream, rewires upstream, and removes Config", () => {
    const raw = {
        id: "proj-config",
        title: "Config 链测试",
        createdAt: "2026-10-01T00:00:00.000Z",
        updatedAt: "2026-10-02T00:00:00.000Z",
        nodes: [
            { id: "in-1", type: "image", title: "参考图", position: { x: 0, y: 0 }, width: 200, height: 200, metadata: { content: "https://example.com/a.png" } },
            {
                id: "cfg-1",
                type: "config",
                title: "配置节点",
                position: { x: 250, y: 0 },
                width: 300,
                height: 200,
                metadata: {
                    generationMode: "image",
                    model: "gpt-image-2.6-flare",
                    size: "16:9",
                    quality: "high",
                    count: 2,
                    prompt: "生成海报",
                },
            },
            {
                id: "out-1",
                type: "image",
                title: "输出图",
                position: { x: 600, y: 0 },
                width: 300,
                height: 200,
                metadata: { content: "blob:http://localhost/old", storageKey: "image:k1", generationMode: "image" },
            },
        ],
        connections: [
            { id: "c1", fromNodeId: "in-1", toNodeId: "cfg-1" },
            { id: "c2", fromNodeId: "cfg-1", toNodeId: "out-1" },
        ],
        chatSessions: [{ id: "chat-1", title: "旧对话", messages: [], createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z" }],
        activeChatId: "chat-1",
    };

    const result = convertV020Project(raw);
    assert.equal(result.kind, "ok");
    assert.equal(result.discardedChatSessions, 1);
    assert.deepEqual(result.storageKeys, ["image:k1"]);
    assert.equal(result.project.nodes.some((n) => n.id === "cfg-1" || n.type === "config"), false);

    const out = result.project.nodes.find((n) => n.id === "out-1");
    assert.ok(out);
    assert.equal(out.metadata?.model, "ciyuan::gpt-image-2.6-flare");
    assert.equal(out.metadata?.size, "16:9");
    assert.equal(out.metadata?.quality, "high");
    assert.equal(out.metadata?.count, 2);
    assert.equal(out.metadata?.composerContent, "生成海报");
    assert.equal(out.metadata?.prompt, "生成海报");
    assert.equal(out.metadata?.content, "");
    assert.equal((out.metadata as Record<string, unknown>)?.generationMode, undefined);

    assert.equal(result.project.connections.length, 1);
    assert.equal(result.project.connections[0].fromNodeId, "in-1");
    assert.equal(result.project.connections[0].toNodeId, "out-1");
});

test("converts standalone Config node without downstream into generation node with idle status", () => {
    const raw = {
        id: "proj-orphan-cfg",
        title: "孤立 Config",
        createdAt: "2026-10-01T00:00:00.000Z",
        updatedAt: "2026-10-02T00:00:00.000Z",
        nodes: [
            {
                id: "cfg-only",
                type: "config",
                title: "视频配置",
                position: { x: 100, y: 100 },
                width: 300,
                height: 220,
                metadata: {
                    generationMode: "video",
                    model: "Seedance-2.5-720p",
                    seconds: "8",
                    prompt: "霓虹都市雨夜",
                    content: "should-clear",
                },
            },
        ],
        connections: [],
    };

    const result = convertV020Project(raw);
    assert.equal(result.kind, "ok");
    const node = result.project.nodes[0];
    assert.equal(node.type, "video");
    assert.equal(node.metadata?.model, "ciyuan::Seedance-2.5-720p");
    assert.equal(node.metadata?.seconds, "8");
    assert.equal(node.metadata?.composerContent, "霓虹都市雨夜");
    assert.equal(node.metadata?.status, "idle");
    assert.equal(node.metadata?.content, undefined);
});

test("marks loading video nodes and image slots as error and strips legacy task fields", () => {
    const raw = {
        id: "proj-loading",
        title: "进行中任务",
        createdAt: "2026-10-01T00:00:00.000Z",
        updatedAt: "2026-10-02T00:00:00.000Z",
        nodes: [
            {
                id: "vid-1",
                type: "video",
                title: "生成中视频",
                position: { x: 0, y: 0 },
                width: 400,
                height: 225,
                metadata: {
                    status: "loading",
                    progressLabel: "52%",
                    videoTaskId: "task_abc",
                    videoTaskProvider: "ciyuan",
                },
            },
            {
                id: "img-1",
                type: "image",
                title: "生成中图片",
                position: { x: 450, y: 0 },
                width: 300,
                height: 300,
                metadata: {
                    status: "loading",
                    images: [{ id: "s1", status: "loading", content: "", naturalWidth: 0, naturalHeight: 0, bytes: 0, mimeType: "" }],
                },
            },
        ],
        connections: [],
    };

    const result = convertV020Project(raw);
    assert.equal(result.kind, "ok");
    const vid = result.project.nodes[0];
    assert.equal(vid.metadata?.status, "error");
    assert.match(vid.metadata?.errorDetails ?? "", /旧版本未完成的任务/);
    assert.equal((vid.metadata as Record<string, unknown>)?.videoTaskId, undefined);
    assert.equal((vid.metadata as Record<string, unknown>)?.videoTaskProvider, undefined);
    assert.equal((vid.metadata as Record<string, unknown>)?.progressLabel, undefined);

    const img = result.project.nodes[1];
    assert.equal(img.metadata?.status, "error");
    assert.equal(img.metadata?.images?.[0]?.status, "error");
    assert.match(img.metadata?.images?.[0]?.errorDetails ?? "", /旧版本未完成的任务/);
});

test("maps data:, http:, relative URLs in references and drops blob: references", () => {
    const raw = {
        id: "proj-refs",
        title: "引用映射",
        createdAt: "2026-10-01T00:00:00.000Z",
        updatedAt: "2026-10-02T00:00:00.000Z",
        nodes: [
            {
                id: "vid-ref",
                type: "video",
                title: "视频引用",
                position: { x: 0, y: 0 },
                width: 320,
                height: 200,
                metadata: {
                    references: [
                        "data:image/png;base64,AAAA",
                        "https://ciyuanweb.cn/canvas-assets/abc.png",
                        "blob:http://localhost/dropped",
                        "/templates/a.jpg",
                    ],
                },
            },
        ],
        connections: [],
    };

    const result = convertV020Project(raw);
    assert.equal(result.kind, "ok");
    assert.deepEqual(result.project.nodes[0].metadata?.references, [
        { kind: "image", url: "data:image/png;base64,AAAA" },
        { kind: "image", url: "https://ciyuanweb.cn/canvas-assets/abc.png" },
        { kind: "image", url: "/templates/a.jpg" },
    ]);
});

test("normalizes bare, channel-prefixed, and empty model names", () => {
    assert.equal(normalizeV020ModelValue("banana-2.1"), "ciyuan::banana-2.1");
    assert.equal(normalizeV020ModelValue("old-ch::Seedance-2.5-720p"), "ciyuan::Seedance-2.5-720p");
    assert.equal(normalizeV020ModelValue(""), "");
    assert.equal(normalizeV020ModelValue(undefined), undefined);
});

test("skips unmodified v0.20 preset and re-ids modified v0.20 preset with suffix", () => {
    const untouched = createV020PresetWorkflowProject();
    assert.equal(convertV020Project(untouched).kind, "skipped-preset");

    const modified = createV020PresetWorkflowProject();
    const story = modified.nodes.find((n) => n.id === V020_PRESET_NODE_IDS.inputStory)!;
    story.metadata = { ...story.metadata, content: "用户改写后的创意故事" };

    const result = convertV020Project(modified);
    assert.equal(result.kind, "ok");
    assert.notEqual(result.project.id, untouched.id);
    assert.ok(result.project.title.endsWith("（旧版）"));
    assert.equal(result.project.nodes.some((n) => n.type === "config"), false);
});

test("orchestrates local migration with owner isolation, blob copy, idempotency, and existing project preservation", async () => {
    const legacyProject = {
        id: "proj-legacy-1",
        title: "旧项目",
        createdAt: "2026-10-01T00:00:00.000Z",
        updatedAt: "2026-10-02T00:00:00.000Z",
        nodes: [
            {
                id: "n1",
                type: "image",
                title: "图",
                position: { x: 0, y: 0 },
                width: 240,
                height: 240,
                metadata: { content: "blob:http://localhost/old", storageKey: "image:k100", model: "banana-2.1" },
            },
        ],
        connections: [],
    };
    const conflictProject = {
        id: "proj-existing",
        title: "旧标题应被忽略",
        createdAt: "2026-10-01T00:00:00.000Z",
        updatedAt: "2026-10-02T00:00:00.000Z",
        nodes: [],
        connections: [],
    };
    const imgBlob = new Blob(["img-bytes"], { type: "image/png" });
    const previewBlob = new Blob(["preview-bytes"], { type: "image/jpeg" });

    const source = createMemoryLegacySource({
        owner: "42",
        states: {
            "infinite-canvas:canvas_store": { state: { projects: [legacyProject, conflictProject] }, version: 0 },
            "infinite-canvas:asset_store": {
                state: {
                    assets: [
                        {
                            id: "asset-1",
                            kind: "image",
                            title: "旧资产",
                            coverUrl: "blob:http://localhost/x",
                            tags: ["ignored"],
                            createdAt: "2026-10-01T00:00:00.000Z",
                            updatedAt: "2026-10-01T00:00:00.000Z",
                            data: { dataUrl: "", storageKey: "image:a1", width: 100, height: 100, bytes: 9, mimeType: "image/png" },
                        },
                    ],
                },
                version: 0,
            },
        },
        imageLogs: [
            [
                "log-1",
                {
                    id: "log-1",
                    createdAt: 1000,
                    title: "生图",
                    prompt: "猫",
                    time: "2026-10-01 10:00",
                    model: "banana-2.1",
                    config: { model: "banana-2.1", imageModel: "banana-2.1", quality: "high", size: "1:1", count: 1 },
                    references: [],
                    durationMs: 1200,
                    successCount: 1,
                    failCount: 0,
                    imageCount: 1,
                    size: "1:1",
                    quality: "high",
                    status: "success",
                    images: [{ id: "img-o1", storageKey: "image:log1", width: 512, height: 512, bytes: 10, durationMs: 1200 }],
                },
            ],
        ],
        blobs: {
            image_files: {
                "image:k100": imgBlob,
                "image:a1": new Blob(["asset-img"], { type: "image/png" }),
                "image:log1": new Blob(["log-img"], { type: "image/png" }),
            },
            image_previews: {
                "image:k100": previewBlob,
            },
        },
    });

    const existingV1: CanvasProject = {
        schemaVersion: 1,
        id: "proj-existing",
        title: "新版已有标题",
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-02T00:00:00.000Z",
        nodes: [],
        connections: [],
        viewport: { x: 0, y: 0, k: 1 },
        backgroundMode: "lines",
        showImageInfo: false,
    };

    const wrongStore = createMemoryStore([existingV1]);
    const wrongReport = await migrateV020LocalData({ userId: 99, store: wrongStore, source });
    assert.equal(wrongReport, null);
    assert.equal(wrongStore.getState().projects.length, 1);
    assert.equal(await prefCol.getItem(V020_MIGRATION_PREFERENCE_KEY), null);

    const rightStore = createMemoryStore([existingV1]);
    const report = await migrateV020LocalData({ userId: 42, store: rightStore, source });
    assert.ok(report);
    assert.equal(report.projects.migrated, 1);
    assert.equal(report.projects.skippedExisting, 1);
    assert.equal(report.assets.migrated, 1);
    assert.equal(report.logs.imageMigrated, 1);
    assert.equal(report.blobs.copied, 3);

    assert.equal(rightStore.getState().projects.length, 2);
    assert.equal(rightStore.getState().projects.find((p) => p.id === "proj-existing")?.title, "新版已有标题");
    assert.ok(await imagesCol.getItem("image:k100"));
    assert.ok(await previewsCol.getItem("image:k100"));
    assert.ok(await imageRecordsCol.getItem("log-1"));
    const savedAssetsRaw = await stateCol.getItem<string>(assetLibraryKey);
    assert.ok(savedAssetsRaw);
    assert.equal(JSON.parse(savedAssetsRaw).state.assets[0].id, "asset-1");

    // 二次执行必须幂等，不再写入或重复。
    const secondReport = await migrateV020LocalData({ userId: 42, store: rightStore, source });
    assert.equal(secondReport, null);
    assert.equal(rightStore.getState().projects.length, 2);
});

test("converts legacy cloud projects when server is newer, clears legacy queue, and uploads with server revision", async () => {
    const serverLegacyPayload = {
        id: "cloud-1",
        title: "服务端旧画布",
        createdAt: "2026-10-01T00:00:00.000Z",
        updatedAt: "2026-11-10T00:00:00.000Z",
        nodes: [
            {
                id: "cfg-s",
                type: "config",
                title: "旧配置",
                position: { x: 0, y: 0 },
                width: 300,
                height: 200,
                metadata: { generationMode: "text", model: "gpt-6-astra", prompt: "写剧本" },
            },
        ],
        connections: [],
    };
    const localOlder: CanvasProject = {
        schemaVersion: 1,
        id: "cloud-1",
        title: "本地更旧",
        createdAt: "2026-10-01T00:00:00.000Z",
        updatedAt: "2026-10-05T00:00:00.000Z",
        nodes: [],
        connections: [],
        viewport: { x: 0, y: 0, k: 1 },
        backgroundMode: "lines",
        showImageInfo: false,
    };

    const store = createMemoryStore([localOlder]);
    bindCanvasSyncContext({ store, preferences: prefCol });

    let serverRevision = 7;
    const putHeaders: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/user/auth/refresh") {
            return Response.json({
                success: true,
                data: { access_token: "tok-test", access_expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 42 } },
            });
        }
        if (url === "/api/canvas/projects" && method === "GET") {
            return Response.json({
                success: true,
                data: {
                    projects: [{ id: "cloud-1", title: "服务端旧画布", updated_at: 1762732800, revision: serverRevision }],
                    deleted_projects: [],
                },
            });
        }
        if (url === "/api/canvas/projects/cloud-1" && method === "GET") {
            return Response.json({
                success: true,
                data: {
                    id: "cloud-1",
                    title: "服务端旧画布",
                    updated_at: 1762732800,
                    revision: serverRevision,
                    data: serverLegacyPayload,
                },
            });
        }
        if (url === "/api/canvas/projects/cloud-1" && method === "PUT") {
            const headers = new Headers(init?.headers);
            const baseRev = headers.get("X-Canvas-Base-Revision") ?? "";
            putHeaders.push(baseRev);
            if (Number(baseRev) !== serverRevision) {
                return Response.json({ success: false, message: "conflict" }, { status: 409 });
            }
            serverRevision += 1;
            return Response.json({ success: true, data: { id: "cloud-1", revision: serverRevision } });
        }
        return Response.json({ success: true, data: {} });
    }) as typeof fetch;

    await pullAndMergeCanvasProjects();
    assert.equal(getLegacyServerProjects().length, 1);

    const summary = await convertLegacyServerProjects(store);
    assert.equal(summary.converted, 1);
    assert.equal(getLegacyServerProjects().length, 0);

    const updated = store.getState().projects.find((p) => p.id === "cloud-1");
    assert.ok(updated);
    assert.equal(updated.nodes[0].type, "text");
    assert.equal(updated.nodes[0].metadata?.model, "ciyuan::gpt-6-astra");

    await flushCanvasSyncNow();
    assert.deepEqual(putHeaders, ["7"]);
    assert.equal(serverRevision, 8);
});

test("registers server revision for modified cloud v0.20 preset, avoids 409, and does not duplicate on next pull", async () => {
    const modifiedOldPreset = createV020PresetWorkflowProject();
    const story = modifiedOldPreset.nodes.find((n) => n.id === V020_PRESET_NODE_IDS.inputStory)!;
    story.metadata = { ...story.metadata, content: "用户自定义修改的故事内容" };

    const localV1Preset = createPresetWorkflowProject();
    const store = createMemoryStore([localV1Preset]);
    bindCanvasSyncContext({ store, preferences: prefCol });

    let serverRevision = 5;
    let serverStoredDoc: unknown = modifiedOldPreset;
    const presetPutBaseRevs: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/api/user/auth/refresh") {
            return Response.json({
                success: true,
                data: { access_token: "tok-preset", access_expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 42 } },
            });
        }
        if (url === "/api/canvas/projects" && method === "GET") {
            return Response.json({
                success: true,
                data: {
                    projects: [
                        { id: PRESET_WORKFLOW_PROJECT_ID, title: "官方预设", updated_at: 1762732800, revision: serverRevision },
                    ],
                    deleted_projects: [],
                },
            });
        }
        if (url === `/api/canvas/projects/${PRESET_WORKFLOW_PROJECT_ID}` && method === "GET") {
            return Response.json({
                success: true,
                data: {
                    id: PRESET_WORKFLOW_PROJECT_ID,
                    title: "官方预设",
                    updated_at: 1762732800,
                    revision: serverRevision,
                    data: serverStoredDoc,
                },
            });
        }
        if (url === `/api/canvas/projects/${PRESET_WORKFLOW_PROJECT_ID}` && method === "PUT") {
            const headers = new Headers(init?.headers);
            const baseRev = headers.get("X-Canvas-Base-Revision") ?? "";
            presetPutBaseRevs.push(baseRev);
            if (Number(baseRev) !== serverRevision) {
                return Response.json({ success: false, message: "conflict" }, { status: 409 });
            }
            const body = JSON.parse(String(init?.body ?? "{}"));
            serverRevision += 1;
            serverStoredDoc = body;
            return Response.json({ success: true, data: { id: PRESET_WORKFLOW_PROJECT_ID, revision: serverRevision } });
        }
        if (url.startsWith("/api/canvas/projects/") && method === "PUT") {
            const body = JSON.parse(String(init?.body ?? "{}"));
            return Response.json({ success: true, data: { id: body.id ?? "copy", revision: 1 } });
        }
        return Response.json({ success: true, data: {} });
    }) as typeof fetch;

    await pullAndMergeCanvasProjects();
    assert.equal(getLegacyServerProjects().length, 1);

    const firstSummary = await convertLegacyServerProjects(store);
    assert.equal(firstSummary.converted, 1);
    assert.equal(getLegacyServerProjects().length, 0);

    const legacyCopies = store.getState().projects.filter((p) => p.title.endsWith("（旧版）"));
    assert.equal(legacyCopies.length, 1);

    await flushCanvasSyncNow();
    assert.deepEqual(presetPutBaseRevs, ["5"]);
    assert.equal(serverRevision, 6);

    await pullAndMergeCanvasProjects();
    await convertLegacyServerProjects(store);
    assert.equal(getLegacyServerProjects().length, 0);
    assert.equal(store.getState().projects.filter((p) => p.title.endsWith("（旧版）")).length, 1);
});
