import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after } from "node:test";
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

const { defaultConfig } = await import("../../src/stores/use-config-store.ts");
const { setCiyuanCatalog } = await import("../../src/ciyuan/catalog.ts");
const { normalizeCiyuanGenerationConfig } = await import("../../src/ciyuan/generation-config.ts");

setCiyuanCatalog([
    {
        id: "Seedance-2.5-720p-one",
        capability: "video",
        video: {
            min_seconds: 5,
            max_seconds: 12,
            resolutions: ["720p"],
            default_resolution: "720p",
            max_images: 2,
            max_videos: 0,
            max_audios: 0,
            frames: true,
            aspect_ratios: ["16:9", "9:16"],
        },
    },
    {
        id: "Omini-1.2-flash",
        capability: "video",
        video: {
            min_seconds: 4,
            max_seconds: 15,
            resolutions: ["480p", "720p"],
            default_resolution: "720p",
            max_images: 2,
            max_videos: 1,
            max_audios: 0,
            frames: true,
        },
    },
    {
        id: "Kling-v1.6-t2v",
        capability: "video",
        video: {
            min_seconds: 5,
            max_seconds: 10,
            resolutions: ["720p", "1080p"],
            default_resolution: "1080p",
            max_images: 1,
            max_videos: 0,
            max_audios: 0,
            frames: false,
            aspect_ratios: ["16:9"],
        },
    },
    {
        id: "banana-2-2k",
        capability: "image",
        image: {
            qualities: ["high"],
            resolutions: ["2k"],
            ratios: ["1:1", "16:9"],
            max_count: 4,
            supports_background: false,
        },
    },
]);

test("clamps Seedance-2.5-720p-one minimum seconds to 5 and normalizes resolution/ratio", () => {
    const input: AiConfig = {
        ...defaultConfig,
        model: "Seedance-2.5-720p-one",
        videoSeconds: "4",
        vquality: "1080",
        size: "256x256",
        videoSize: "256x256",
        videoMode: "frames",
    };
    const next = normalizeCiyuanGenerationConfig(input, "video");
    assert.equal(next.videoSeconds, "5");
    assert.equal(next.vquality, "720");
    assert.equal(next.size, "16:9");
    assert.equal(next.videoSize, "16:9");
});

test("caps Omini frames mode seconds at 10 while keeping 15s for reference mode", () => {
    const frames = normalizeCiyuanGenerationConfig(
        { ...defaultConfig, model: "Omini-1.2-flash", videoSeconds: "14", videoMode: "frames", vquality: "720" },
        "video",
    );
    assert.equal(frames.videoSeconds, "10");

    const ref = normalizeCiyuanGenerationConfig(
        { ...defaultConfig, model: "Omini-1.2-flash", videoSeconds: "14", videoMode: "reference", vquality: "720" },
        "video",
    );
    assert.equal(ref.videoSeconds, "14");
});

test("forces unsupported frames mode back to reference and falls back default resolution", () => {
    const next = normalizeCiyuanGenerationConfig(
        { ...defaultConfig, model: "Kling-v1.6-t2v", videoMode: "frames", vquality: "480", videoSeconds: "5" },
        "video",
    );
    assert.equal(next.videoMode, "reference");
    assert.equal(next.vquality, "1080");
});

test("clamps image count, quality, resolution and clears unsupported transparent background", () => {
    const next = normalizeCiyuanGenerationConfig(
        { ...defaultConfig, model: "banana-2-2k", quality: "low", size: "1024x1024", count: "9", background: "transparent" },
        "image",
    );
    assert.equal(next.count, "4");
    assert.equal(next.quality, "high");
    assert.equal(next.background, "");
    assert.equal(next.size, "2048x2048");

    const ratioFallback = normalizeCiyuanGenerationConfig(
        { ...defaultConfig, model: "banana-2-2k", quality: "high", size: "768x1024", count: "1" },
        "image",
    );
    assert.equal(ratioFallback.size, "2048x2048");
});

test("supports 8k resolution preset for banana-3", () => {
    setCiyuanCatalog([
        {
            id: "banana-3",
            capability: "image",
            transport: "media-task",
            image: { resolutions: ["2k", "1k", "4k", "8k"], ratios: ["1:1", "16:9", "9:16", "4:3", "3:4"], max_count: 14, supports_edit: true, supports_background: false },
        },
    ]);
    const next = normalizeCiyuanGenerationConfig(
        { ...defaultConfig, model: "banana-3", size: "7680x4320", count: "1" },
        "image",
    );
    assert.equal(next.size, "7680x4320");
});
