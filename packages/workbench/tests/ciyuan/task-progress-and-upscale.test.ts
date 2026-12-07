import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after } from "node:test";
import type { StorageAdapter } from "@infinite-canvas/shared/storage";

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
const originalFetch = globalThis.fetch;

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
const collections = new Map<string, ReturnType<typeof createMemoryCollection>>();
const getCollection = (name: string) => {
    let col = collections.get(name);
    if (!col) {
        col = createMemoryCollection();
        collections.set(name, col);
    }
    return col;
};
initializeStorage(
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
                return typeof prop === "string" ? getCollection(prop) : undefined;
            },
        },
    ) as unknown as StorageAdapter,
);

const { parseTaskProgress, formatTaskProgressLabel, useTaskProgressStore } = await import("../../src/ciyuan/task-progress-store.ts");
const { createCiyuanModels, normalizeTaskArtifactUrl } = await import("../../src/ciyuan/model-call.ts");
const { setCiyuanCatalog, usesSourceVideoDuration } = await import("../../src/ciyuan/catalog.ts");
const { CANVAS_VIDEO_MIRROR_MAX_BYTES, mirrorToCanvasAssets } = await import("../../src/ciyuan/asset-mirror.ts");
const { resolveGeneratedVideo } = await import("../../src/services/api/video.ts");
const { prepareVideoResult } = await import("../../src/pages/create/video-result.ts");
const { getVideoReferenceLimits } = await import("../../src/pages/create/components/create-composer.tsx");

test("parseTaskProgress handles numbers, percentage strings, clamping, and invalid inputs", () => {
    assert.equal(parseTaskProgress(0), 0);
    assert.equal(parseTaskProgress(45.6), 46);
    assert.equal(parseTaskProgress("68%"), 68);
    assert.equal(parseTaskProgress(" 100% "), 100);
    assert.equal(parseTaskProgress(-10), 0);
    assert.equal(parseTaskProgress(150), 100);
    assert.equal(parseTaskProgress("abc"), undefined);
    assert.equal(parseTaskProgress(undefined), undefined);
});

test("useTaskProgressStore keeps progress monotonic, handles downloading 100%, and clears entries", () => {
    const store = useTaskProgressStore.getState();
    const key = "video:test-1";
    store.clearProgress(key);

    assert.deepEqual(formatTaskProgressLabel(useTaskProgressStore.getState().entries[key]), {
        text: "正在生成…",
        percent: undefined,
        indeterminate: true,
    });

    store.setProgress(key, { phase: "queued", progress: 0 });
    assert.deepEqual(formatTaskProgressLabel(useTaskProgressStore.getState().entries[key]), {
        text: "任务排队中…",
        percent: 0,
        indeterminate: true,
    });

    store.setProgress(key, { phase: "running", progress: 42 });
    assert.deepEqual(formatTaskProgressLabel(useTaskProgressStore.getState().entries[key]), {
        text: "正在生成 42%",
        percent: 42,
        indeterminate: false,
    });

    // 进度不会因抖动倒退
    store.setProgress(key, { phase: "running", progress: 15 });
    assert.equal(useTaskProgressStore.getState().entries[key]?.progress, 42);

    store.setProgress(key, { phase: "downloading", progress: 100 });
    assert.deepEqual(formatTaskProgressLabel(useTaskProgressStore.getState().entries[key]), {
        text: "正在保存结果…",
        percent: 100,
        indeterminate: false,
    });

    store.clearProgress(key);
    assert.equal(useTaskProgressStore.getState().entries[key], undefined);
});

test("normalizeTaskArtifactUrl normalizes cross-subdomain origin and validates artifact paths", () => {
    assert.equal(
        normalizeTaskArtifactUrl("https://ciyuanweb.cn/v1/tasks/t-1/artifacts/video/content?access=sig_123"),
        "https://www.ciyuanweb.cn/v1/tasks/t-1/artifacts/video/content?access=sig_123",
    );
    assert.equal(
        normalizeTaskArtifactUrl("/v1/tasks/t-2/artifacts/video-main/content?access=abc"),
        "https://www.ciyuanweb.cn/v1/tasks/t-2/artifacts/video-main/content?access=abc",
    );
    assert.equal(normalizeTaskArtifactUrl("https://www.ciyuanweb.cn/v1/tasks/t-1/artifacts/video/content"), null);
    assert.equal(normalizeTaskArtifactUrl("https://www.ciyuanweb.cn/v1/tasks/t-1/artifacts/video/content?access=%20"), null);
    assert.equal(normalizeTaskArtifactUrl("https://www.ciyuanweb.cn/v1/media/status/t-1?access=sig_123"), null);
    assert.equal(normalizeTaskArtifactUrl("javascript:alert(1)"), null);
});

test("createCiyuanModels().queryVideoTask returns streamable signed artifact URL without full blob download", async () => {
    const adapter = createCiyuanModels();
    const call = {
        model: "Seedance-2.5-720p",
        groupId: "default",
        channelId: "ch-1",
        protocol: "custom" as const,
        baseUrl: "https://www.ciyuanweb.cn",
        apiKey: "",
    };
    const seenUpdates: Array<{ progress?: number; phase?: string }> = [];

    let step = 0;
    let getContentCalls = 0;
    let headContentCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method || "GET").toUpperCase();
        if (url.includes("/api/user/auth/refresh")) {
            return new Response(JSON.stringify({ success: true, data: { access_token: "test-token", access_expires_at: Math.floor(Date.now() / 1000) + 3600 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.includes("/v1/media/status/")) {
            step += 1;
            if (step === 1) {
                return new Response(JSON.stringify({ code: 200, data: { state: "pending", progress: 12 } }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                });
            }
            if (step === 2) {
                return new Response(JSON.stringify({ code: 200, data: { state: "running", progress: 67 } }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                });
            }
            return new Response(JSON.stringify({ code: 200, data: { state: "success", progress: 100 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.includes("/api/task/task-abc/artifacts")) {
            return new Response(
                JSON.stringify({
                    success: true,
                    data: {
                        task_id: "task-abc",
                        artifacts: [
                            {
                                key: "video",
                                type: "video",
                                mime_type: "video/mp4",
                                content_url: "https://ciyuanweb.cn/v1/tasks/task-abc/artifacts/video/content?access=signed-token-123",
                            },
                        ],
                    },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        }
        if (url.includes("/v1/tasks/task-abc/artifacts/video/content")) {
            if (method === "HEAD") {
                headContentCalls += 1;
                return new Response(null, {
                    status: 200,
                    headers: { "Content-Length": "73400320", "Content-Type": "video/mp4" },
                });
            }
            getContentCalls += 1;
            throw new Error("Should not GET full video content when streamable URL is available");
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const s1 = await adapter.queryVideoTask({ call, taskId: "task-abc", model: "Seedance-2.5-720p", scriptId: "", script: "" }, { onProgress: (u) => seenUpdates.push(u) });
    assert.deepEqual(s1, { status: "pending", progress: 12, phase: "queued" });

    const s2 = await adapter.queryVideoTask({ call, taskId: "task-abc", model: "Seedance-2.5-720p", scriptId: "", script: "" }, { onProgress: (u) => seenUpdates.push(u) });
    assert.deepEqual(s2, { status: "pending", progress: 67, phase: "running" });

    const s3 = await adapter.queryVideoTask({ call, taskId: "task-abc", model: "Seedance-2.5-720p", scriptId: "", script: "" }, { onProgress: (u) => seenUpdates.push(u) });
    assert.equal(s3.status, "completed");
    assert.equal(getContentCalls, 0);
    assert.equal(headContentCalls, 1);
    assert.deepEqual(s3.status === "completed" ? s3.result : null, {
        url: "https://www.ciyuanweb.cn/v1/tasks/task-abc/artifacts/video/content?access=signed-token-123",
        mimeType: "video/mp4",
        streamable: true,
        bytes: 73400320,
        width: undefined,
        height: undefined,
        durationMs: undefined,
    });

    assert.deepEqual(seenUpdates, [
        { progress: 12, phase: "queued" },
        { progress: 67, phase: "running" },
        { progress: 100, phase: "downloading" },
    ]);
});

test("createCiyuanModels().queryVideoTask falls back to full blob when task artifacts endpoint fails", async () => {
    const adapter = createCiyuanModels();
    const call = {
        model: "Seedance-2.5-720p",
        groupId: "default",
        channelId: "ch-1",
        protocol: "custom" as const,
        baseUrl: "https://www.ciyuanweb.cn",
        apiKey: "",
    };

    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/user/auth/refresh")) {
            return new Response(JSON.stringify({ success: true, data: { access_token: "test-token", access_expires_at: Math.floor(Date.now() / 1000) + 3600 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.includes("/v1/media/status/")) {
            return new Response(JSON.stringify({ code: 200, data: { state: "success", progress: 100 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.includes("/api/task/task-fallback/artifacts")) {
            return new Response(JSON.stringify({ success: false, message: "error" }), {
                status: 500,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.includes("/v1/tasks/task-fallback/artifacts/video/content")) {
            return new Response(new Blob([new Uint8Array([0, 1, 2])], { type: "video/mp4" }), {
                status: 200,
                headers: { "Content-Type": "video/mp4" },
            });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const result = await adapter.queryVideoTask({ call, taskId: "task-fallback", model: "Seedance-2.5-720p", scriptId: "", script: "" });
    assert.equal(result.status, "completed");
    assert.ok(result.status === "completed" && result.result.blob instanceof Blob);
});

test("resolveGeneratedVideo & prepareVideoResult handle streamable video without network fetch or blocking upload", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
        fetchCalls += 1;
        throw new Error("Should not call fetch for streamable result");
    }) as typeof fetch;

    const streamUrl = "https://www.ciyuanweb.cn/v1/tasks/task-stream/artifacts/video/content?access=sig-xyz";
    const resolved = await resolveGeneratedVideo({
        url: streamUrl,
        streamable: true,
        mimeType: "video/mp4",
        bytes: 80_000_000,
        width: 1920,
        height: 1080,
        durationMs: 32_000,
    });
    assert.deepEqual(resolved, {
        external: {
            url: streamUrl,
            bytes: 80_000_000,
            mimeType: "video/mp4",
            width: 1920,
            height: 1080,
            durationMs: 32_000,
        },
    });

    const stored = await prepareVideoResult(
        "gen-1",
        {
            url: streamUrl,
            streamable: true,
            mimeType: "video/mp4",
            bytes: 80_000_000,
            width: 1920,
            height: 1080,
            durationMs: 32_000,
        },
        Date.now() - 5000,
    );
    assert.equal(fetchCalls, 0);
    assert.equal(stored.storageKey, undefined);
    assert.equal(stored.url, streamUrl);
    assert.equal(stored.bytes, 80_000_000);
    assert.equal(stored.width, 1920);
    assert.equal(stored.height, 1080);
    assert.equal(stored.durationMs, 32_000);

    const oversized = new Blob([new Uint8Array([1, 2, 3])], { type: "video/mp4" });
    Object.defineProperty(oversized, "size", { value: CANVAS_VIDEO_MIRROR_MAX_BYTES + 1 });
    assert.equal(await mirrorToCanvasAssets(oversized, "video"), undefined);
    assert.equal(fetchCalls, 0);
});

test("视频超分 spec enforces zero images, one video, source duration, and optional prompt", () => {
    const upscaleSpec = {
        min_seconds: 1,
        max_seconds: 600,
        resolutions: ["720p", "1080p", "2k", "4k"],
        default_resolution: "720p",
        min_images: 0,
        max_images: 0,
        min_videos: 1,
        max_videos: 1,
        max_audios: 0,
        prompt_optional: true,
        source_video_duration: true,
        frames: false,
    };
    setCiyuanCatalog([{ id: "视频超分", capability: "video", transport: "media-task", video: upscaleSpec }]);
    assert.deepEqual(getVideoReferenceLimits(upscaleSpec, false), {
        images: 0,
        videos: 1,
        audios: 0,
        total: undefined,
    });
    assert.equal(usesSourceVideoDuration(upscaleSpec), true);
});
