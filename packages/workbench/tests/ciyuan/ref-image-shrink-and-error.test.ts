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
const originalCreateImageBitmap = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
const originalFetch = globalThis.fetch;

type MockBitmapConfig = { width: number; height: number; transparent?: boolean };
const bitmapDimensions = new WeakMap<Blob, MockBitmapConfig>();
const canvasEncodeResults: Array<{ sizeBytes: number }> = [];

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
    value: new URL("https://www.ciyuanweb.cn/canvas/canvas"),
});

Object.defineProperty(globalThis, "createImageBitmap", {
    configurable: true,
    value: async (blob: Blob) => {
        const meta = bitmapDimensions.get(blob) ?? { width: 1024, height: 1024, transparent: false };
        return {
            width: meta.width,
            height: meta.height,
            close() {},
            __transparent: Boolean(meta.transparent),
        };
    },
});

let lastCanvasWidth = 0;
let lastCanvasHeight = 0;
let encodeInvocationCount = 0;
let overrideEncodedSizes: number[] = [];

Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
        head: { appendChild() {} },
        getElementsByTagName() {
            return [{ appendChild() {} }];
        },
        createTextNode() {
            return {};
        },
        createElement(tag: string) {
            if (tag === "style") return { appendChild() {}, styleSheet: null };
            if (tag !== "canvas") return {};
            const canvas = {
                width: 0,
                height: 0,
                _transparent: false,
                getContext() {
                    return {
                        fillStyle: "",
                        fillRect() {},
                        drawImage(bitmap: { __transparent?: boolean }, _x: number, _y: number, w: number, h: number) {
                            lastCanvasWidth = w;
                            lastCanvasHeight = h;
                            canvas._transparent = Boolean(bitmap?.__transparent);
                        },
                        getImageData() {
                            return {
                                data: new Uint8ClampedArray([0, 0, 0, canvas._transparent ? 0 : 255]),
                            };
                        },
                    };
                },
                toBlob(cb: (b: Blob | null) => void, type?: string) {
                    const outMime = type || "image/png";
                    const forcedSize = overrideEncodedSizes[encodeInvocationCount];
                    encodeInvocationCount += 1;
                    const sizeBytes = forcedSize ?? (outMime === "image/jpeg" ? 120 * 1024 : 240 * 1024);
                    canvasEncodeResults.push({ sizeBytes });
                    cb(new Blob([new Uint8Array(sizeBytes)], { type: outMime }));
                },
            };
            return canvas;
        },
    },
});

after(() => {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
    if (originalLocation) Object.defineProperty(globalThis, "location", originalLocation);
    else Reflect.deleteProperty(globalThis, "location");
    if (originalFileReader) Object.defineProperty(globalThis, "FileReader", originalFileReader);
    else Reflect.deleteProperty(globalThis, "FileReader");
    if (originalCreateImageBitmap) Object.defineProperty(globalThis, "createImageBitmap", originalCreateImageBitmap);
    else Reflect.deleteProperty(globalThis, "createImageBitmap");
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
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

const { setCiyuanCatalog } = await import("../../src/ciyuan/catalog.ts");
const { createCiyuanModels, shrinkImageReferenceBlob } = await import("../../src/ciyuan/model-call.ts");
const { readApiMessage, CiyuanUnauthorizedError } = await import("../../src/ciyuan/session.ts");
const { formatGenerationError } = await import("../../src/lib/canvas/canvas-generation-helpers.ts");
const { PluginError } = await import("@infinite-canvas/shared/plugins");
const { ModelExecutionError } = await import("@infinite-canvas/shared/model-http");

test("shrinkImageReferenceBlob keeps normal 1K/2K small images untouched and shrinks 8K images", async () => {
    encodeInvocationCount = 0;
    overrideEncodedSizes = [];

    const smallBlob = new Blob([new Uint8Array(900 * 1024)], { type: "image/png" });
    bitmapDimensions.set(smallBlob, { width: 1024, height: 1024, transparent: false });
    const smallResult = await shrinkImageReferenceBlob(smallBlob);
    assert.equal(smallResult.blob, smallBlob);
    assert.equal(encodeInvocationCount, 0);

    const huge8kBlob = new Blob([new Uint8Array(6 * 1024 * 1024)], { type: "image/jpeg" });
    bitmapDimensions.set(huge8kBlob, { width: 10880, height: 6120, transparent: false });
    const shrunk8k = await shrinkImageReferenceBlob(huge8kBlob);
    assert.notEqual(shrunk8k.blob, huge8kBlob);
    assert.equal(lastCanvasWidth, 2048);
    assert.equal(lastCanvasHeight, 1152);
    assert.equal(shrunk8k.blob.type, "image/jpeg");
    assert.equal(shrunk8k.name, "ref.jpg");

    const hugeTransparentBlob = new Blob([new Uint8Array(7 * 1024 * 1024)], { type: "image/png" });
    bitmapDimensions.set(hugeTransparentBlob, { width: 4096, height: 4096, transparent: true });
    const shrunkTransparent = await shrinkImageReferenceBlob(hugeTransparentBlob);
    assert.equal(lastCanvasWidth, 2048);
    assert.equal(lastCanvasHeight, 2048);
    assert.equal(shrunkTransparent.blob.type, "image/png");
    assert.equal(shrunkTransparent.name, "ref.png");
});

test("shrinkImageReferenceBlob drops transparent PNG to JPEG fallback when exceeding hardMaxBytes and preserves upscale quality", async () => {
    encodeInvocationCount = 0;
    overrideEncodedSizes = [9 * 1024 * 1024, 9 * 1024 * 1024, 900 * 1024];

    const giantTransparent = new Blob([new Uint8Array(25 * 1024 * 1024)], { type: "image/png" });
    bitmapDimensions.set(giantTransparent, { width: 10880, height: 6120, transparent: true });
    const result = await shrinkImageReferenceBlob(giantTransparent);
    assert.equal(encodeInvocationCount, 3);
    assert.equal(result.blob.size, 900 * 1024);
    assert.equal(result.blob.type, "image/jpeg");
    assert.equal(result.name, "ref.jpg");

    // 图片超清模式放宽阈值到 4096px / 12MB
    encodeInvocationCount = 0;
    overrideEncodedSizes = [];
    const midUpscaleBlob = new Blob([new Uint8Array(5 * 1024 * 1024)], { type: "image/png" });
    bitmapDimensions.set(midUpscaleBlob, { width: 2048, height: 2048, transparent: false });
    const upscalePreserved = await shrinkImageReferenceBlob(midUpscaleBlob, { upscale: true });
    assert.equal(upscalePreserved.blob, midUpscaleBlob);
    assert.equal(encodeInvocationCount, 0);

    const hugeUpscaleBlob = new Blob([new Uint8Array(15 * 1024 * 1024)], { type: "image/jpeg" });
    bitmapDimensions.set(hugeUpscaleBlob, { width: 10880, height: 6120, transparent: false });
    const upscaleShrunk = await shrinkImageReferenceBlob(hugeUpscaleBlob, { upscale: true });
    assert.notEqual(upscaleShrunk.blob, hugeUpscaleBlob);
    assert.equal(lastCanvasWidth, 4096);
    assert.equal(lastCanvasHeight, 2304);
});

test("createCiyuanModels().generateImages compresses oversized ref for /v1/images/edits and surfaces nested upstream error", async () => {
    setCiyuanCatalog([
        {
            id: "gpt-image-2.6-sunburst",
            capability: "image",
            transport: "openai-image",
            image: { qualities: ["high"], ratios: ["1:1"], max_count: 4, supports_edit: true },
        },
    ]);

    encodeInvocationCount = 0;
    overrideEncodedSizes = [];
    const hugeRef = new Blob([new Uint8Array(7 * 1024 * 1024)], { type: "image/png" });
    bitmapDimensions.set(hugeRef, { width: 10880, height: 6120, transparent: false });
    await getCollection("images").setItem("image:giant-8k", hugeRef);

    let uploadedFile: File | null = null;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/user/auth/refresh")) {
            return new Response(JSON.stringify({ success: true, data: { access_token: "test-token", access_expires_at: Math.floor(Date.now() / 1000) + 3600 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.endsWith("/v1/images/edits")) {
            const body = init?.body as FormData;
            uploadedFile = body.get("image") as File;
            return new Response(
                JSON.stringify({
                    error: {
                        message: JSON.stringify({ error: { message: "Invalid input image file. Please check the uploaded image." } }),
                    },
                }),
                { status: 400, headers: { "Content-Type": "application/json" } },
            );
        }
        return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const adapter = createCiyuanModels();
    await assert.rejects(
        () =>
            adapter.generateImages({
                call: { model: "gpt-image-2.6-sunburst", protocol: "openai" } as never,
                prompt: "更换背景",
                images: [{ id: "ref-1", name: "ref.png", type: "image/png", storageKey: "image:giant-8k" }],
                options: { count: 1, size: "1:1" },
            }),
        (err: unknown) => {
            assert.ok(err instanceof Error);
            assert.equal(err.message, "Invalid input image file. Please check the uploaded image.");
            return true;
        },
    );

    assert.ok(uploadedFile);
    assert.equal((uploadedFile as File).name, "ref-1.jpg");
    assert.equal((uploadedFile as File).type, "image/jpeg");
    assert.ok((uploadedFile as File).size < hugeRef.size);
});

test("formatGenerationError & readApiMessage unwrap PluginError cause, preserve real backend errors, and translate English errors", () => {
    assert.equal(
        readApiMessage({ error: { message: '{"error":{"message":"参考图超限"}}' } }),
        "参考图超限",
    );
    assert.equal(
        formatGenerationError(new Error("Invalid input image file. Please check the uploaded image.")),
        "参考图格式或尺寸超出模型限制，请更换或缩小图片后重试",
    );
    assert.equal(
        formatGenerationError(new Error("Your request was rejected as a result of our safety system.")),
        "内容未通过安全审核，请调整提示词或参考图后重试",
    );
    assert.equal(
        formatGenerationError(new Error("maximum context length exceeded")),
        "输入内容过长，请精简提示词后重试",
    );
    assert.equal(
        formatGenerationError(new Error("Too Many Requests")),
        "当前请求过于频繁，请稍后重试",
    );
    assert.equal(
        formatGenerationError(new Error("insufficient_quota")),
        "账户额度不足，请充值后重试",
    );
    assert.equal(
        formatGenerationError(new Error("服务刚才短暂重启，未扣费请点重试")),
        "服务刚才短暂重启，未扣费请点重试",
    );
    assert.equal(
        formatGenerationError(new Error("请求触发 invalid_image_file，已全额退费")),
        "请求触发 invalid_image_file，已全额退费",
    );
    const videoFailedError = new Error("画面包含违规元素，已自动退费");
    videoFailedError.name = "VideoTaskFailed";
    assert.equal(formatGenerationError(videoFailedError), "画面包含违规元素，已自动退费");

    assert.equal(
        formatGenerationError(new PluginError("PLUGIN_OPERATION_FAILED", { cause: new Error("上游超时，请重试") })),
        "上游超时，请重试",
    );
    assert.equal(
        formatGenerationError(
            new PluginError("PLUGIN_OPERATION_FAILED", {
                cause: new PluginError("PLUGIN_OPERATION_FAILED", {
                    cause: new Error("Invalid input image file"),
                }),
            }),
        ),
        "参考图格式或尺寸超出模型限制，请更换或缩小图片后重试",
    );
    assert.equal(
        formatGenerationError(new PluginError("PLUGIN_OPERATION_FAILED")),
        "插件操作未完成，请重试或联系插件作者。",
    );
    assert.equal(formatGenerationError(new CiyuanUnauthorizedError()), "登录已失效，请重新登录");
    assert.equal(formatGenerationError(new TypeError("Failed to fetch")), "网络连接中断，请检查网络或稍后重试");
    assert.equal(formatGenerationError(new Error("Load failed")), "网络连接中断，请检查网络或稍后重试");
    assert.equal(formatGenerationError(new ModelExecutionError("MODEL_FAILED", "上游繁忙")), "上游繁忙");
    assert.equal(formatGenerationError(new PluginError("PLUGIN_INACTIVE")), "插件已停用，当前操作已取消。");
});
