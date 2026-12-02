import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after } from "node:test";
import type { ModelCapability } from "@infinite-canvas/shared/models";
import type { StorageAdapter } from "@infinite-canvas/shared/storage";
import type { AiConfig } from "../../src/stores/use-config-store.ts";

registerHooks({
    load(url, context, nextLoad) {
        if (/\.(png|jpe?g|webp|svg|css)$/i.test(url)) {
            return { format: "module", source: `export default ${JSON.stringify(url)};`, shortCircuit: true };
        }
        return nextLoad(url, context);
    },
});

// 配置与 store 在模块初始化时可能读取 localStorage，这里提供内存替身。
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
after(() => {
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

const { defaultConfig, encodeGroupModel, getModelConfigIssue, resolveModelForCapability, useConfigStore } = await import("../../src/stores/use-config-store.ts");
const { clampVideoSeconds } = await import("../../src/lib/media-size.ts");
const { videoResolutionLabel } = await import("../../src/ciyuan/video-settings-panel.tsx");
const { resolveWorkbenchHandoff, matchWorkbenchModelOption } = await import("../../src/ciyuan/workbench-handoff.ts");
const { compareModelNames } = await import("../../src/ciyuan/model-picker.tsx");
const { buildCiyuanChannel } = await import("../../src/ciyuan/store.ts");

const channel = {
    ...buildCiyuanChannel(
        [
            { id: "video-b", capability: "video", transport: "media-task" },
            { id: "video-a", capability: "video", transport: "media-task" },
            { id: "image-a", capability: "image", transport: "openai-image" },
        ],
        [{ id: "gpt-4o" }],
    ),
    baseUrl: "https://canvas.example",
};

const config: AiConfig = {
    ...defaultConfig,
    videoModel: encodeGroupModel("ciyuan", "video-b"),
    channels: [channel],
    models: [
        encodeGroupModel("ciyuan", "video-b"),
        encodeGroupModel("ciyuan", "video-a"),
        encodeGroupModel("ciyuan", "image-a"),
        encodeGroupModel("ciyuan", "gpt-4o"),
    ],
};
const ready = useConfigStore.getState().isAiConfigReady;

test("missing or removed models are preserved on selection and rejected by readiness checks", () => {
    assert.equal(resolveModelForCapability(config, "removed::video-a", "video"), "removed::video-a");
    assert.equal(ready(config, "removed::video-a"), false);
    assert.ok(getModelConfigIssue(config, encodeGroupModel("ciyuan", "deleted-video")));
    assert.equal(ready(config, encodeGroupModel("ciyuan", "deleted-video")), false);

    const unavailableDefaultConfig = { ...config, videoModel: "removed::video-a" };
    assert.equal(resolveModelForCapability(unavailableDefaultConfig, undefined, "video"), "removed::video-a");
    assert.equal(ready(unavailableDefaultConfig, "removed::video-a"), false);
});

test("new selection without override falls back to configured default and switching capability switches model", () => {
    assert.equal(resolveModelForCapability(config, undefined, "video"), encodeGroupModel("ciyuan", "video-b"));
    assert.equal(ready(config, encodeGroupModel("ciyuan", "video-b")), true);
    assert.equal(resolveModelForCapability(config, encodeGroupModel("ciyuan", "image-a"), "video"), encodeGroupModel("ciyuan", "video-b"));
});

test("unavailable explicit selections are preserved for every capability", () => {
    for (const capability of ["image", "video", "text", "audio"] as ModelCapability[]) {
        assert.equal(resolveModelForCapability(config, `removed::${capability}`, capability), `removed::${capability}`);
    }
});

test("official models pass readiness and non-ready personal providers fail", () => {
    assert.equal(ready(config, encodeGroupModel("ciyuan", "video-a")), true);
    const personalChannel = {
        id: "personal",
        name: "Personal",
        baseUrl: "",
        groups: [{ id: "personal", name: "default", apiKey: "", hasApiKey: false, models: [{ name: "video-a", capability: "video" as const }] }],
    };
    assert.equal(ready({ ...config, channels: [personalChannel] }, encodeGroupModel("personal", "video-a")), false);
});

test("clampVideoSeconds rounds positive integers within model min/max bounds and formats resolution labels", () => {
    assert.equal(clampVideoSeconds("14.6", 3, 10), "10");
    assert.equal(clampVideoSeconds("6.4", 3, 15), "6");
    assert.equal(clampVideoSeconds("4", 5, 15), "5");
    assert.equal(videoResolutionLabel("2k"), "2k");
    assert.equal(videoResolutionLabel("4k"), "4k");
    assert.equal(videoResolutionLabel("1080"), "1080p");
});

test("resolveWorkbenchHandoff validates 30m TTL tickets and matches models case-insensitively", () => {
    const store = new Map<string, string>();
    const session = new Map<string, string>();
    const mockStorage = (m: Map<string, string>) => ({
        getItem: (k: string) => m.get(k) ?? null,
        setItem: (k: string, v: string) => { m.set(k, v); },
        removeItem: (k: string) => { m.delete(k); },
    });
    const now = 1_700_000_000_000;
    store.set(
        "ciyuan-canvas-handoff",
        JSON.stringify({
            fresh: { capability: "video", model: "Seedance-2.5-720p-one", prompt: "flying cat", createdAt: now - 5 * 60_000 },
            stale: { capability: "video", model: "old-model", prompt: "expired", createdAt: now - 31 * 60_000 },
        }),
    );

    const valid = resolveWorkbenchHandoff({
        search: "?mode=video&handoff=fresh",
        capability: "video",
        storage: mockStorage(store),
        sessionStorage: mockStorage(session),
        now,
    });
    assert.equal(valid?.model, "Seedance-2.5-720p-one");
    assert.equal(valid?.prompt, "flying cat");
    assert.equal(valid?.cleanedSearch, "mode=video");

    const expired = resolveWorkbenchHandoff({
        search: "?mode=video&handoff=stale",
        capability: "video",
        storage: mockStorage(store),
        sessionStorage: mockStorage(session),
        now,
    });
    assert.equal(expired?.model, "");
    assert.equal(expired?.prompt, "");

    assert.equal(
        matchWorkbenchModelOption("VIDEO-A", [encodeGroupModel("ciyuan", "video-a"), encodeGroupModel("ciyuan", "video-b")]),
        encodeGroupModel("ciyuan", "video-a"),
    );
});

test("compareModelNames sorts models by family, version, fast variant, and resolution", () => {
    const names = ["Seedance-2.5-720p", "gpt-image-1", "Seedance-2.0-720p", "Seedance-2.5-480p-fast", "banana-2.1"];
    const sorted = [...names].sort(compareModelNames);
    assert.deepEqual(sorted, ["gpt-image-1", "banana-2.1", "Seedance-2.0-720p", "Seedance-2.5-720p", "Seedance-2.5-480p-fast"]);
});

test("setCiyuanCatalog preserves text model icons across 60s bootstrap refreshes", async () => {
    const { getCiyuanModel, setCiyuanCatalog } = await import("../../src/ciyuan/catalog.ts");
    const { hasBrandIcon } = await import("../../src/ciyuan/model-brand-icon.tsx");

    setCiyuanCatalog(
        [{ id: "Hy4", capability: "text", icon: "Hunyuan.Color" }],
        [
            { id: "deepseek-v4-pro", icon: "DeepSeek.Color" },
            { id: "glm-5.3", icon: "Zhipu.Color" },
            { id: "kimi-k3", icon: "Moonshot" },
            { id: "mimo-v2.6-pro", icon: "XiaomiMiMo" },
        ],
    );

    assert.equal(getCiyuanModel("Hy4")?.icon, "Hunyuan.Color");
    assert.equal(getCiyuanModel("deepseek-v4-pro")?.icon, "DeepSeek.Color");
    assert.equal(getCiyuanModel("glm-5.3")?.icon, "Zhipu.Color");
    assert.equal(getCiyuanModel("kimi-k3")?.icon, "Moonshot");
    assert.equal(getCiyuanModel("mimo-v2.6-pro")?.icon, "XiaomiMiMo");
    assert.equal(hasBrandIcon("Hunyuan.Color"), true);
    assert.equal(hasBrandIcon("Moonshot"), true);
    assert.equal(hasBrandIcon("XiaomiMiMo"), true);
    assert.equal(hasBrandIcon("DeepSeek.Color"), true);
    assert.equal(hasBrandIcon("Zhipu.Color"), true);
});
