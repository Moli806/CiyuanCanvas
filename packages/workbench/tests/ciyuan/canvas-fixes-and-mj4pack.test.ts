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
                return getCollection(String(prop));
            },
        },
    ) as unknown as StorageAdapter,
);

const { getImageOutputsPerRequest, setCiyuanCatalog } = await import("../../src/ciyuan/catalog.ts");
const { countMediaTaskImageOutputs, createCiyuanModels } = await import("../../src/ciyuan/model-call.ts");
const { resolveModelPrice } = await import("../../src/ciyuan/pricing.ts");

test("countMediaTaskImageOutputs distinguishes single-image [official, proxy] pair from multi-image 4-pack", () => {
    assert.equal(
        countMediaTaskImageOutputs({
            official_urls: ["https://cdn.example.com/1.png", "https://cdn.example.com/2.png", "https://cdn.example.com/3.png", "https://cdn.example.com/4.png"],
            backup_urls: ["https://ciyuanweb.cn/a?index=0", "https://ciyuanweb.cn/a?index=1", "https://ciyuanweb.cn/a?index=2", "https://ciyuanweb.cn/a?index=3"],
        }),
        4,
    );
    assert.equal(
        countMediaTaskImageOutputs({
            result_urls: ["https://ciyuanweb.cn/a?index=0", "https://ciyuanweb.cn/a?index=1", "https://ciyuanweb.cn/a?index=2", "https://ciyuanweb.cn/a?index=3"],
        }),
        4,
    );
    assert.equal(
        countMediaTaskImageOutputs({
            official_url: "https://cdn.example.com/1.png",
            backup_url: "https://ciyuanweb.cn/a",
            result_urls: ["https://cdn.example.com/1.png", "https://ciyuanweb.cn/a"],
        }),
        1,
    );
    assert.equal(
        countMediaTaskImageOutputs({
            result_url: "https://ciyuanweb.cn/a",
            result_urls: ["https://ciyuanweb.cn/a"],
        }),
        1,
    );
});

test("createCiyuanModels().generateImages fetches all 4 images in order for Midjourney-V8.2 4-pack", async () => {
    setCiyuanCatalog([
        {
            id: "Midjourney-V8.2",
            capability: "image",
            transport: "media-task",
            image: { resolutions: ["1k", "2k"], ratios: ["1:1", "16:9"], max_count: 10, supports_edit: true },
        },
    ]);

    const fetchedIndices: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/user/auth/refresh")) {
            return new Response(JSON.stringify({ success: true, data: { access_token: "test-token", access_expires_at: Math.floor(Date.now() / 1000) + 3600 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.endsWith("/v1/media/generate")) {
            return new Response(JSON.stringify({ code: 200, data: { task_id: "mj-task-4" } }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.endsWith("/v1/media/status/mj-task-4")) {
            return new Response(
                JSON.stringify({
                    code: 200,
                    data: {
                        state: "success",
                        progress: 100,
                        official_urls: [
                            "https://cdn.example.com/0.png",
                            "https://cdn.example.com/1.png",
                            "https://cdn.example.com/2.png",
                            "https://cdn.example.com/3.png",
                        ],
                        backup_urls: [
                            "/v1/tasks/mj-task-4/artifacts/image/content",
                            "/v1/tasks/mj-task-4/artifacts/image/content?index=1",
                            "/v1/tasks/mj-task-4/artifacts/image/content?index=2",
                            "/v1/tasks/mj-task-4/artifacts/image/content?index=3",
                        ],
                    },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        }
        if (url.includes("/v1/tasks/mj-task-4/artifacts/image/content")) {
            const parsed = new URL(url, "https://www.ciyuanweb.cn");
            const idx = parsed.searchParams.get("index") || "0";
            fetchedIndices.push(idx);
            return new Response(new Uint8Array([Number(idx) + 10]), { status: 200, headers: { "Content-Type": "image/png" } });
        }
        return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const adapter = createCiyuanModels();
    const images = await adapter.generateImages({
        call: { model: "Midjourney-V8.2", protocol: "ciyuan" } as never,
        prompt: "赛博朋克机械猫",
        images: [],
        options: { count: 1, size: "2k:1:1" },
    });

    assert.deepEqual(fetchedIndices, ["0", "1", "2", "3"]);
    assert.equal(images.length, 4);
    assert.deepEqual(
        images.map((item) => Buffer.from(item.split(",")[1] || "", "base64")[0]),
        [10, 11, 12, 13],
    );
});

test("resolveModelPrice evaluates u(image_size) for dropdown range and selected resolution", () => {
    const mjSpec = {
        id: "Midjourney-V8.2",
        capability: "image" as const,
        image: { resolutions: ["1k", "2k"], ratios: ["1:1"] },
    };
    const mjPricing = {
        model_name: "Midjourney-V8.2",
        quota_type: 1,
        billing_mode: "tiered_expr",
        billing_expr: 'tier("base", u("requests") * (u("image_size") == "2K" ? 4.48 : 3.2))',
        enable_groups: ["default"],
    };

    const range = resolveModelPrice(mjPricing, { capability: "image", spec: mjSpec, allowResolutionRange: true });
    assert.equal(range?.isRange, true);
    assert.equal(range?.minUnitPrice, 3.2);
    assert.equal(range?.maxUnitPrice, 4.48);

    const p1k = resolveModelPrice(mjPricing, { capability: "image", resolution: "1k", count: 1, spec: mjSpec });
    assert.equal(p1k?.unitPrice, 3.2);
    assert.equal(p1k?.totalPrice, 3.2);
    assert.equal(p1k?.resolution, "1K");

    const p2k = resolveModelPrice(mjPricing, { capability: "image", resolution: "2k", count: 2, spec: mjSpec });
    assert.equal(p2k?.unitPrice, 4.48);
    assert.equal(p2k?.totalPrice, 8.96);
    assert.equal(p2k?.resolution, "2K");

    const maxSpec = {
        id: "ImageMax-1.0",
        capability: "image" as const,
        image: { resolutions: ["1k", "2k", "4k"] },
    };
    const maxPricing = {
        model_name: "ImageMax-1.0",
        quota_type: 1,
        billing_mode: "tiered_expr",
        billing_expr: 'tier("base", u("requests") * (u("image_size") == "4K" ? 0.56 : u("image_size") == "2K" ? 0.44 : 0.24))',
        enable_groups: ["default"],
    };
    assert.equal(resolveModelPrice(maxPricing, { capability: "image", resolution: "1k", spec: maxSpec })?.unitPrice, 0.24);
    assert.equal(resolveModelPrice(maxPricing, { capability: "image", resolution: "2k", spec: maxSpec })?.unitPrice, 0.44);
    assert.equal(resolveModelPrice(maxPricing, { capability: "image", resolution: "4k", spec: maxSpec })?.unitPrice, 0.56);

    const upscaleSpec = {
        id: "图片超清",
        capability: "image" as const,
        image: { resolutions: ["2k", "4k"] },
    };
    const upscalePricing = {
        model_name: "图片超清",
        quota_type: 1,
        billing_mode: "tiered_expr",
        billing_expr: 'tier("base", u("requests") * (u("image_size") == "8K" ? 0.2 : u("image_size") == "4K" ? 0.1 : 0.05))',
        enable_groups: ["default"],
    };
    assert.equal(resolveModelPrice(upscalePricing, { capability: "image", resolution: "2k", spec: upscaleSpec })?.unitPrice, 0.05);
    assert.equal(resolveModelPrice(upscalePricing, { capability: "image", resolution: "4k", spec: upscaleSpec })?.unitPrice, 0.1);
});

test("getImageOutputsPerRequest identifies Midjourney-V8 batch output and custom specs", () => {
    assert.equal(getImageOutputsPerRequest("Midjourney-V8.2"), 4);
    assert.equal(getImageOutputsPerRequest("Seedream-5.5"), 1);
    assert.equal(getImageOutputsPerRequest("CustomModel", { outputs_per_request: 2 }), 2);
});
