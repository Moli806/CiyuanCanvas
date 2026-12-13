import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after } from "node:test";
import type { StorageAdapter } from "@infinite-canvas/shared/storage";
import { CanvasNodeType, type CanvasNodeData } from "@infinite-canvas/shared/canvas/schema/canvas";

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
const originalLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
const originalFileReader = Object.getOwnPropertyDescriptor(globalThis, "FileReader");
const originalFetch = globalThis.fetch;

Object.defineProperty(globalThis, "FileReader", {
    configurable: true,
    value: class MockFileReader {
        result: string | ArrayBuffer | null = null;
        onerror: ((event: unknown) => void) | null = null;
        onload: ((event: unknown) => void) | null = null;
        onloadend: ((event: unknown) => void) | null = null;
        readAsDataURL(blob: Blob) {
            void blob.arrayBuffer().then((buf) => {
                const mime = blob.type || "application/octet-stream";
                this.result = `data:${mime};base64,${Buffer.from(buf).toString("base64")}`;
                this.onload?.({});
                this.onloadend?.({});
            });
        }
    },
});

Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
    },
});
Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: new URL("https://www.ciyuanweb.cn/canvas/create"),
});

after(() => {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
    if (originalLocation) Object.defineProperty(globalThis, "location", originalLocation);
    else Reflect.deleteProperty(globalThis, "location");
    if (originalFileReader) Object.defineProperty(globalThis, "FileReader", originalFileReader);
    else Reflect.deleteProperty(globalThis, "FileReader");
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

const storageRuntime = await import("../../src/services/storage/runtime.ts");
const collections = new Map<string, ReturnType<typeof createMemoryCollection>>();
const getCollection = (name: string) => {
    let col = collections.get(name);
    if (!col) {
        col = createMemoryCollection();
        collections.set(name, col);
    }
    return col;
};
storageRuntime.initializeStorage(
    new Proxy(
        {
            kind: "browser",
            async isPersistenceEnabled() {
                return true;
            },
            async enablePersistence() {
                return true;
            },
        },
        {
            get(target, prop, receiver) {
                if (prop in target) return Reflect.get(target, prop, receiver);
                return getCollection(String(prop));
            },
        },
    ) as unknown as StorageAdapter,
);
const { storage } = storageRuntime;

const {
    hasResumableAudioTask,
    hasResumableImageSlots,
    resetInterruptedGeneration,
} = await import("../../src/lib/canvas/canvas-generation-helpers.ts");
const { cloneNodeForCopy } = await import("../../src/lib/canvas/node-copy.ts");
const { readGenerationRecords } = await import("../../src/services/generation-records.ts");
const {
    createCiyuanModels,
    resumeCiyuanAudioTask,
    resumeCiyuanImageRequest,
    resumeCiyuanImageTask,
    resumeCiyuanModel3DTask,
} = await import("../../src/ciyuan/model-call.ts");
const { setCiyuanCatalog } = await import("../../src/ciyuan/catalog.ts");

function makeBaseNode(partial: Partial<CanvasNodeData>): CanvasNodeData {
    return {
        id: "node-1",
        type: CanvasNodeType.Image,
        title: "Test Node",
        position: { x: 0, y: 0 },
        width: 240,
        height: 240,
        ...partial,
    };
}

test("hasResumableImageSlots, hasResumableAudioTask, and resetInterruptedGeneration preserve bound pending tasks", () => {
    const boundImageNode = makeBaseNode({
        id: "img-bound",
        metadata: {
            status: "loading",
            images: [
                { id: "slot-bound", status: "loading", content: "", naturalWidth: 0, naturalHeight: 0, bytes: 0, mimeType: "", pendingTaskId: "task_mj_123" },
                { id: "slot-unbound", status: "loading", content: "", naturalWidth: 0, naturalHeight: 0, bytes: 0, mimeType: "" },
            ],
        },
    });
    const unboundImageNode = makeBaseNode({
        id: "img-unbound",
        metadata: {
            status: "loading",
            images: [{ id: "slot-only", status: "loading", content: "", naturalWidth: 0, naturalHeight: 0, bytes: 0, mimeType: "" }],
        },
    });
    const boundAudioNode = makeBaseNode({
        id: "aud-bound",
        type: CanvasNodeType.Audio,
        metadata: { status: "loading", pendingAudioTaskId: "task_aud_456" },
    });
    const unboundAudioNode = makeBaseNode({
        id: "aud-unbound",
        type: CanvasNodeType.Audio,
        metadata: { status: "loading" },
    });

    assert.equal(hasResumableImageSlots(boundImageNode), true);
    assert.equal(hasResumableImageSlots(unboundImageNode), false);
    assert.equal(hasResumableAudioTask(boundAudioNode), true);
    assert.equal(hasResumableAudioTask(unboundAudioNode), false);

    const recovered = resetInterruptedGeneration([boundImageNode, unboundImageNode, boundAudioNode, unboundAudioNode], "proj-1", false);
    assert.equal(recovered[0].metadata?.status, "loading");
    assert.equal(recovered[0].metadata?.images?.[0]?.status, "loading");
    assert.equal(recovered[0].metadata?.images?.[0]?.pendingTaskId, "task_mj_123");
    assert.equal(recovered[0].metadata?.images?.[1]?.status, "error");

    assert.equal(recovered[1].metadata?.status, "error");
    assert.equal(recovered[1].metadata?.images?.[0]?.status, "error");

    assert.equal(recovered[2].metadata?.status, "loading");
    assert.equal(recovered[2].metadata?.pendingAudioTaskId, "task_aud_456");

    assert.equal(recovered[3].metadata?.status, "error");
});

test("cloneNodeForCopy strips pendingTaskId, pendingRequestId, and pendingAudioTaskId", () => {
    const imgCopy = cloneNodeForCopy(makeBaseNode({
        metadata: {
            status: "loading",
            images: [
                { id: "s1", status: "loading", content: "", naturalWidth: 0, naturalHeight: 0, bytes: 0, mimeType: "", pendingTaskId: "t-1", pendingRequestId: "r-1" },
            ],
        },
    }));
    assert.equal(imgCopy.metadata?.status, "idle");
    assert.equal(imgCopy.metadata?.images?.[0]?.pendingTaskId, undefined);
    assert.equal(imgCopy.metadata?.images?.[0]?.pendingRequestId, undefined);

    const audioCopy = cloneNodeForCopy(makeBaseNode({
        type: CanvasNodeType.Audio,
        metadata: { status: "loading", pendingAudioTaskId: "t-aud-1" },
    }));
    assert.equal(audioCopy.metadata?.status, "idle");
    assert.equal(audioCopy.metadata?.pendingAudioTaskId, undefined);
});

test("resumeCiyuanImageTask restores all 4 images in order for Midjourney-V8.2", async () => {
    const fetchedIndices: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/user/auth/refresh")) {
            return new Response(JSON.stringify({ success: true, data: { access_token: "test-token", access_expires_at: Math.floor(Date.now() / 1000) + 3600 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.includes("/v1/media/status/task_mj_resume")) {
            return new Response(JSON.stringify({
                state: "success",
                progress: 100,
                official_urls: [
                    "https://cdn.example.com/1.png",
                    "https://cdn.example.com/2.png",
                    "https://cdn.example.com/3.png",
                    "https://cdn.example.com/4.png",
                ],
            }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.includes("/v1/tasks/task_mj_resume/artifacts/image/content")) {
            const parsed = new URL(url, "https://www.ciyuanweb.cn");
            const idx = parsed.searchParams.get("index") ?? "0";
            fetchedIndices.push(idx);
            return new Response(new Blob([`img-${idx}`], { type: "image/png" }), { status: 200, headers: { "Content-Type": "image/png" } });
        }
        throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const urls = await resumeCiyuanImageTask("task_mj_resume");
    assert.deepEqual(fetchedIndices, ["0", "1", "2", "3"]);
    assert.equal(urls.length, 4);
    assert.deepEqual(urls.map((u) => Buffer.from(u.split(",")[1], "base64").toString("utf8")), ["img-0", "img-1", "img-2", "img-3"]);
});

test("resumeCiyuanImageRequest, resumeCiyuanAudioTask, and resumeCiyuanModel3DTask recover backend outputs", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/user/auth/refresh")) {
            return new Response(JSON.stringify({ success: true, data: { access_token: "test-token", access_expires_at: Math.floor(Date.now() / 1000) + 3600 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.includes("/api/canvas/image-results/req_abc")) {
            return new Response(JSON.stringify({
                success: true,
                data: {
                    request_id: "req_abc",
                    status: "completed",
                    assets: [
                        { id: 1, name: "a.png", url: "/canvas-assets/a.png" },
                        { id: 2, name: "b.png", url: "/canvas-assets/b.png" },
                    ],
                },
            }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.includes("/v1/media/status/task_audio_1")) {
            return new Response(JSON.stringify({ state: "success", progress: 100 }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.includes("/api/task/task_audio_1/artifacts")) {
            return new Response(JSON.stringify({
                success: true,
                data: { artifacts: [{ type: "audio", content_url: "https://ciyuanweb.cn/v1/tasks/task_audio_1/artifacts/audio/content?access=tok" }] },
            }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.includes("/v1/media/status/task_3d_1")) {
            return new Response(JSON.stringify({ state: "success", progress: 100 }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.includes("/api/task/task_3d_1/artifacts")) {
            return new Response(JSON.stringify({
                success: true,
                data: { artifacts: [{ key: "model3d", type: "file", content_url: "https://ciyuanweb.cn/v1/tasks/task_3d_1/artifacts/model3d/content?access=tok" }] },
            }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.includes("/v1/media/status/task_3d_blob")) {
            return new Response(JSON.stringify({ state: "success", progress: 100 }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.includes("/api/task/task_3d_blob/artifacts")) {
            return new Response(null, { status: 404 });
        }
        if (url.includes("/v1/tasks/task_3d_blob/artifacts/model3d/content")) {
            return new Response(new Blob(["glb-bytes"], { type: "model/gltf-binary" }), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const reqUrls = await resumeCiyuanImageRequest("req_abc");
    assert.deepEqual(reqUrls, [
        "https://www.ciyuanweb.cn/canvas-assets/a.png",
        "https://www.ciyuanweb.cn/canvas-assets/b.png",
    ]);

    const audioRes = await resumeCiyuanAudioTask("task_audio_1");
    assert.equal(audioRes, "https://www.ciyuanweb.cn/v1/tasks/task_audio_1/artifacts/audio/content?access=tok");

    const model3dRes = await resumeCiyuanModel3DTask("task_3d_1");
    assert.equal(model3dRes, "https://www.ciyuanweb.cn/v1/tasks/task_3d_1/artifacts/model3d/content?access=tok");

    const model3dBlob = await resumeCiyuanModel3DTask("task_3d_blob");
    assert.equal(model3dBlob instanceof Blob, true);
});

test("createCiyuanModels().generateImages invokes onTaskCreated and keeps AbortError non-destructive for OpenAI images", async () => {
    setCiyuanCatalog([
        {
            id: "gpt-image-2.6-sunburst",
            capability: "image",
            transport: "openai-image",
            image: { qualities: ["low", "medium", "high"], ratios: ["1:1"], max_count: 4, supports_edit: true },
        },
    ]);
    const ac = new AbortController();
    const createdHandles: unknown[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/user/auth/refresh")) {
            return new Response(JSON.stringify({ success: true, data: { access_token: "test-token", access_expires_at: Math.floor(Date.now() / 1000) + 3600 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.includes("/v1/images/generations")) {
            ac.abort(new DOMException("Navigated away", "AbortError"));
            throw ac.signal.reason;
        }
        throw new Error(`Unexpected fetch: ${url} ${String(init?.method || "")}`);
    }) as typeof fetch;

    const adapter = createCiyuanModels();
    await assert.rejects(
        adapter.generateImages(
            { call: { model: "gpt-image-2.6-sunburst" } as never, prompt: "test", images: [], options: { count: 1 } },
            { signal: ac.signal, onTaskCreated: (handle) => createdHandles.push(handle) },
        ),
    );
    assert.equal(createdHandles.length, 1);
    assert.equal((createdHandles[0] as { kind: string }).kind, "image-request");
});

test("readGenerationRecords keeps pending status for image slot taskId, audio taskId, and model3d taskId", async () => {
    await storage.imageRecords.clear();
    await storage.audioRecords.clear();
    await storage.model3dRecords?.clear();

    await storage.imageRecords.setItem("img-with-task", { id: "img-with-task", createdAt: 100, durationMs: 0, status: "pending", slots: [{ id: "s1", taskId: "task_img_1" }] });
    await storage.imageRecords.setItem("img-no-task", { id: "img-no-task", createdAt: 90, durationMs: 0, status: "pending", slots: [{ id: "s1" }] });
    await storage.audioRecords.setItem("aud-with-task", { id: "aud-with-task", createdAt: 200, durationMs: 0, status: "pending", taskId: "task_aud_1" });
    await storage.audioRecords.setItem("aud-no-task", { id: "aud-no-task", createdAt: 190, durationMs: 0, status: "pending" });
    await storage.model3dRecords?.setItem("m3d-with-task", { id: "m3d-with-task", createdAt: 300, durationMs: 0, status: "pending", taskId: "task_3d_1" });
    await storage.model3dRecords?.setItem("m3d-no-task", { id: "m3d-no-task", createdAt: 290, durationMs: 0, status: "pending" });

    const imgRows = await readGenerationRecords("image");
    const audRows = await readGenerationRecords("audio");
    const m3dRows = await readGenerationRecords("model3d");

    assert.equal(imgRows.find((r) => r.id === "img-with-task")?.status, "pending");
    assert.equal(imgRows.find((r) => r.id === "img-no-task")?.status, "interrupted");
    assert.equal(audRows.find((r) => r.id === "aud-with-task")?.status, "pending");
    assert.equal(audRows.find((r) => r.id === "aud-no-task")?.status, "interrupted");
    assert.equal(m3dRows.find((r) => r.id === "m3d-with-task")?.status, "pending");
    assert.equal(m3dRows.find((r) => r.id === "m3d-no-task")?.status, "interrupted");
});
