import { afterAll, expect, test } from "bun:test";
import type { AiConfig, ModelCapability } from "../src/stores/use-config-store";
import type { CanvasNodeData } from "../src/types/canvas";

// Config and i18n use browser storage during module initialization.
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
afterAll(() => {
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
});

const { defaultConfig, resolveModelForCapability, useConfigStore } = await import("../src/stores/use-config-store");
const { buildGenerationConfig } = await import("../src/lib/canvas/canvas-generation-helpers");
const { CanvasNodeType } = await import("../src/types/canvas");

const config: AiConfig = {
    ...defaultConfig,
    videoModel: "ciyuan::video-b",
    channels: [
        {
            id: "ciyuan",
            name: "词元 API",
            baseUrl: "https://canvas.example",
            apiKey: "",
            apiFormat: "ciyuan",
            models: [
                { name: "video-b", capability: "video" },
                { name: "video-a", capability: "video" },
                { name: "image-a", capability: "image" },
            ],
        },
    ],
};
const ready = useConfigStore.getState().isAiConfigReady;
const videoNode = (model: string): CanvasNodeData => ({
    id: "saved-video",
    type: CanvasNodeType.Video,
    title: "Saved video",
    position: { x: 0, y: 0 },
    width: 320,
    height: 180,
    metadata: { model, videoTaskId: "original-task", videoTaskProvider: "ciyuan", seconds: "4" },
});

test("a saved video on a removed provider is not replaced by the default video model", () => {
    const selected = buildGenerationConfig(config, videoNode("removed::video-a"), "video");
    expect(selected.model).toBe("removed::video-a");
    expect(ready(selected, selected.model)).toBe(false);
});

test("removing a model from the Ciyuan catalog prevents a new generation with that selection", () => {
    const selected = buildGenerationConfig(config, videoNode("ciyuan::deleted-video"), "video");
    expect(selected.model).toBe("ciyuan::deleted-video");
    expect(ready(selected, selected.model)).toBe(false);
});

test("task recovery rejects a missing provider instead of querying the first provider", () => {
    expect(ready(config, "removed::video-a")).toBe(false);
    expect(ready(config, "unknown-video")).toBe(false);
});

test("an explicitly selected unavailable default is not replaced by the built-in default", () => {
    const selected = buildGenerationConfig({ ...config, videoModel: "removed::video-a" }, undefined, "video");
    expect(selected.model).toBe("removed::video-a");
    expect(ready(selected, selected.model)).toBe(false);
});

test("a new node without a selection still uses its configured default", () => {
    const selected = buildGenerationConfig(config, undefined, "video");
    expect(selected.model).toBe("ciyuan::video-b");
    expect(ready(selected, selected.model)).toBe(true);
});

test("switching generation capability still selects a model of the new capability", () => {
    expect(resolveModelForCapability(config, "ciyuan::image-a", "video")).toBe("ciyuan::video-b");
});

test("an official model uses the canvas session and a restored personal provider cannot submit tasks", () => {
    const node = videoNode("ciyuan::video-a");
    const selected = buildGenerationConfig(config, node, "video");
    expect(selected.model).toBe("ciyuan::video-a");
    expect(ready(selected, selected.model)).toBe(true);
    expect(node.metadata?.videoTaskId).toBe("original-task");
    const personal = { ...config.channels[0], id: "personal", apiFormat: "openai" as const, apiKey: "test-key" };
    expect(ready({ ...selected, channels: [personal] }, "personal::video-a")).toBe(false);
});

test("unavailable explicit selections are preserved for every generation capability", () => {
    for (const capability of ["image", "video", "text", "audio"] as ModelCapability[]) {
        expect(resolveModelForCapability(config, `removed::${capability}`, capability)).toBe(`removed::${capability}`);
    }
});

test("buildGenerationConfig clamps node video seconds to positive integers, caps Omini frames at 10s, and resets unsupported frames mode", async () => {
    const { setCiyuanCatalog } = await import("../src/services/ciyuan");
    const { videoResolutionLabel } = await import("../src/components/video-settings-panel");
    try {
        setCiyuanCatalog([
            {
                id: "Omini-1.2-flash-720p",
                capability: "video",
                transport: "media-task",
                video: {
                    min_seconds: 3,
                    max_seconds: 15,
                    resolutions: ["720p"],
                    default_resolution: "720p",
                    max_images: 3,
                    max_videos: 0,
                    max_audios: 0,
                    frames: true,
                    aspect_ratios: ["16:9", "9:16"],
                },
            },
            {
                id: "grok-imagine-video-1.5",
                capability: "video",
                transport: "media-task",
                video: {
                    min_seconds: 1,
                    max_seconds: 15,
                    resolutions: ["480p", "720p", "1080p"],
                    default_resolution: "720p",
                    max_images: 14,
                    max_videos: 0,
                    max_audios: 0,
                    frames: false,
                    aspect_ratios: ["16:9", "9:16", "1:1"],
                },
            },
        ]);
        const extendedConfig: AiConfig = {
            ...config,
            channels: [
                {
                    ...config.channels[0],
                    models: [
                        ...config.channels[0].models,
                        { name: "Omini-1.2-flash-720p", capability: "video" },
                        { name: "grok-imagine-video-1.5", capability: "video" },
                    ],
                },
            ],
        };
        const ominiFramesNode: CanvasNodeData = {
            id: "omini-node",
            type: CanvasNodeType.Video,
            title: "Omini",
            position: { x: 0, y: 0 },
            width: 320,
            height: 180,
            metadata: { model: "ciyuan::Omini-1.2-flash-720p", seconds: "14.6", videoMode: "frames", vquality: "2k", size: "4:3" },
        };
        const ominiBuilt = buildGenerationConfig(extendedConfig, ominiFramesNode, "video");
        expect(ominiBuilt.videoSeconds).toBe("10");
        expect(ominiBuilt.vquality).toBe("720");
        expect(ominiBuilt.size).toBe("16:9");
        expect(ominiBuilt.videoMode).toBe("frames");

        const nonFramesNode: CanvasNodeData = {
            ...ominiFramesNode,
            metadata: { model: "ciyuan::grok-imagine-video-1.5", seconds: "6.4", videoMode: "frames" },
        };
        const grokBuilt = buildGenerationConfig(extendedConfig, nonFramesNode, "video");
        expect(grokBuilt.videoSeconds).toBe("6");
        expect(grokBuilt.videoMode).toBe("reference");

        expect(videoResolutionLabel("2k")).toBe("2k");
        expect(videoResolutionLabel("4k")).toBe("4k");
        expect(videoResolutionLabel("1080")).toBe("1080p");
    } finally {
        setCiyuanCatalog([]);
    }
});
