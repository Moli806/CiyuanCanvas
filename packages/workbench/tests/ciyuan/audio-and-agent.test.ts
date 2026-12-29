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
                return getCollection(String(prop));
            },
        },
    ) as unknown as StorageAdapter,
);

const { getImageMinReferences, isImagePromptOptional, setCiyuanCatalog } = await import("../../src/ciyuan/catalog.ts");
const { getCiyuanVoiceLabel, getCiyuanVoicePresets, sanitizeCiyuanVoice } = await import("../../src/ciyuan/audio-spec.ts");
const { resolveAudioCharTier, resolveModelPrice } = await import("../../src/ciyuan/pricing.ts");
const { hasBrandIcon } = await import("../../src/ciyuan/model-brand-icon.tsx");
const { compareModelNames } = await import("../../src/ciyuan/model-picker.tsx");
const { buildAudioGeneratePayload, createCiyuanModels } = await import("../../src/ciyuan/model-call.ts");
const { createCreateAgentTools } = await import("../../src/pages/create/create-agent-tools.ts");
const { runSiteTool } = await import("../../src/lib/agent/agent-site-tools.ts");
const { useConfigStore } = await import("../../src/stores/use-config-store.ts");

function seedAudioCatalog() {
    setCiyuanCatalog([
        {
            id: "SeedMusic-1.0",
            capability: "audio",
            transport: "media-task",
            audio: { mode: "music", max_prompt: 4000, min_duration: 30, max_duration: 360, default_duration: 60 },
        },
        {
            id: "Seed-Audio-1.5",
            capability: "audio",
            transport: "media-task",
            audio: {
                mode: "tts",
                max_prompt: 3000,
                supports_voice: true,
                supports_format: true,
                formats: ["mp3", "wav", "ogg_opus"],
                sample_rates: [8000, 16000, 24000, 32000, 44100, 48000],
            },
        },
        {
            id: "Seed-Audio-1.0",
            capability: "audio",
            transport: "media-task",
            audio: { mode: "tts", max_prompt: 3000, supports_voice: true, supports_format: false },
        },
        {
            id: "Seed-TTS-3.0",
            capability: "audio",
            transport: "media-task",
            audio: { mode: "tts", max_prompt: 3000, supports_voice: true, supports_format: false },
        },
        {
            id: "Qwen-TTS",
            capability: "audio",
            transport: "media-task",
            audio: { mode: "tts", max_prompt: 3000, supports_voice: true, supports_format: false },
        },
    ]);
}

test("buildAudioGeneratePayload enforces SeedMusic duration & Seed-Audio-1.5 format/sample_rate rules", () => {
    seedAudioCatalog();

    const musicDefault = buildAudioGeneratePayload({
        call: { model: "SeedMusic-1.0", protocol: "ciyuan" } as never,
        prompt: "夏日海边吉他旋律",
        options: {},
    });
    assert.deepEqual(musicDefault, { model: "SeedMusic-1.0", prompt: "夏日海边吉他旋律", params: { duration: 60 } });

    const musicClampedHigh = buildAudioGeneratePayload({
        call: { model: "SeedMusic-1.0", protocol: "ciyuan" } as never,
        prompt: "史诗交响曲",
        options: { duration: "999" },
    });
    assert.deepEqual(musicClampedHigh, { model: "SeedMusic-1.0", prompt: "史诗交响曲", params: { duration: 360 } });

    const musicClampedLow = buildAudioGeneratePayload({
        call: { model: "SeedMusic-1.0", protocol: "ciyuan" } as never,
        prompt: "短片头",
        options: { duration: "10" },
    });
    assert.deepEqual(musicClampedLow, { model: "SeedMusic-1.0", prompt: "短片头", params: { duration: 30 } });

    const seed15 = buildAudioGeneratePayload({
        call: { model: "Seed-Audio-1.5", protocol: "ciyuan" } as never,
        prompt: "欢迎使用词元创作",
        options: { voice: "alloy", format: "wav", sampleRate: "48000" },
    });
    assert.deepEqual(seed15, {
        model: "Seed-Audio-1.5",
        prompt: "欢迎使用词元创作",
        params: { output_format: "wav", sample_rate: 48000 },
    });
    assert.equal("voice_id" in seed15.params, false);

    for (const [modelName, voiceId] of [
        ["Seed-Audio-1.0", "7592679314714268186"],
        ["Seed-TTS-3.0", "7592679314714268186"],
        ["Qwen-TTS", "zh_female_tuanzi_uranus_bigtts"],
    ] as const) {
        const ttsPayload = buildAudioGeneratePayload({
            call: { model: modelName, protocol: "ciyuan" } as never,
            prompt: "你好世界",
            options: { voice: voiceId, format: "wav", sampleRate: "48000" },
        });
        assert.deepEqual(ttsPayload, {
            model: modelName,
            prompt: "你好世界",
            params: { voice_id: voiceId },
        });
        assert.equal("output_format" in ttsPayload.params, false);
        assert.equal("sample_rate" in ttsPayload.params, false);
    }

    const mismatchedVoice = buildAudioGeneratePayload({
        call: { model: "Seed-Audio-1.0", protocol: "ciyuan" } as never,
        prompt: "你好世界",
        options: { voice: "zh_female_tuanzi_uranus_bigtts" },
    });
    assert.deepEqual(mismatchedVoice, { model: "Seed-Audio-1.0", prompt: "你好世界", params: {} });
});

test("createCiyuanModels().generateAudio reports live progress, returns streamable URL, and falls back to Blob", async () => {
    seedAudioCatalog();
    const progressEvents: Array<{ progress?: number; phase?: string }> = [];

    let statusCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/user/auth/refresh")) {
            return new Response(JSON.stringify({ success: true, data: { access_token: "test-token", access_expires_at: Math.floor(Date.now() / 1000) + 3600 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.endsWith("/v1/media/generate")) {
            return new Response(JSON.stringify({ code: 200, data: { task_id: "aud-task-1" } }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.endsWith("/v1/media/status/aud-task-1")) {
            statusCalls += 1;
            if (statusCalls === 1) {
                return new Response(JSON.stringify({ code: 200, data: { state: "running", progress: 42 } }), { status: 200, headers: { "Content-Type": "application/json" } });
            }
            return new Response(JSON.stringify({ code: 200, data: { state: "success", progress: 100 } }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.endsWith("/api/task/aud-task-1/artifacts")) {
            return new Response(
                JSON.stringify({
                    success: true,
                    data: { artifacts: [{ type: "audio", mime_type: "audio/mpeg", content_url: "/v1/tasks/aud-task-1/artifacts/audio/content?access=sig1" }] },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        }
        return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const adapter = createCiyuanModels();
    const resultUrl = await adapter.generateAudio(
        {
            call: { model: "SeedMusic-1.0", protocol: "ciyuan" } as never,
            prompt: "轻快的钢琴曲",
            options: { duration: "90" },
        },
        {
            onProgress: (update) => progressEvents.push(update),
        },
    );
    assert.equal(resultUrl, "https://www.ciyuanweb.cn/v1/tasks/aud-task-1/artifacts/audio/content?access=sig1");
    assert.equal(progressEvents[0]?.progress, 42);
    assert.equal(progressEvents[0]?.phase, "running");
    assert.equal(progressEvents.at(-1)?.phase, "downloading");

    // Fallback to binary Blob when /artifacts returns 404
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/user/auth/refresh")) {
            return new Response(JSON.stringify({ success: true, data: { access_token: "test-token", access_expires_at: Math.floor(Date.now() / 1000) + 3600 } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        }
        if (url.endsWith("/v1/media/generate")) {
            return new Response(JSON.stringify({ code: 200, data: { task_id: "aud-task-2" } }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.endsWith("/v1/media/status/aud-task-2")) {
            return new Response(JSON.stringify({ code: 200, data: { state: "success", progress: 100 } }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (url.endsWith("/api/task/aud-task-2/artifacts")) {
            return new Response(JSON.stringify({ success: false }), { status: 404, headers: { "Content-Type": "application/json" } });
        }
        if (url.endsWith("/v1/tasks/aud-task-2/artifacts/audio/content")) {
            return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
        }
        return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const fallbackBlob = await adapter.generateAudio({
        call: { model: "Qwen-TTS", protocol: "ciyuan" } as never,
        prompt: "测试回退下载",
        options: {},
    });
    assert.equal(fallbackBlob instanceof Blob, true);
    assert.equal((fallbackBlob as Blob).size, 4);
});

test("createCreateAgentTools & canvas_list_models expose music/speech tools and audioSpec metadata", async () => {
    seedAudioCatalog();
    const tools = createCreateAgentTools();
    assert.ok("generate_music" in tools);
    assert.ok("generate_speech" in tools);
    assert.ok("generate_audio" in tools);

    const musicDraft = await tools.generate_music.execute!({ prompt: "舒缓海浪声吉他", duration: 90, model: "SeedMusic-1.0" }, { toolCallId: "t1", messages: [] });
    assert.deepEqual(musicDraft, {
        ok: true,
        status: "awaiting_confirmation",
        kind: "music",
        prompt: "舒缓海浪声吉他",
        duration: 90,
        model: "SeedMusic-1.0",
        message: "已创建音乐生成卡片，等待用户确认，尚未生成。",
    });

    const speechDraft = await tools.generate_speech.execute!(
        { prompt: "欢迎来到词元创作", model: "Seed-Audio-1.5", outputFormat: "wav", sampleRate: 48000 },
        { toolCallId: "t2", messages: [] },
    );
    assert.deepEqual(speechDraft, {
        ok: true,
        status: "awaiting_confirmation",
        kind: "speech",
        prompt: "欢迎来到词元创作",
        model: "Seed-Audio-1.5",
        outputFormat: "wav",
        sampleRate: 48000,
        message: "已创建语音生成卡片，等待用户确认，尚未生成。",
    });

    const prevConfig = useConfigStore.getState().config;
    try {
        useConfigStore.setState({
            config: {
                ...prevConfig,
                audioModel: "ciyuan:SeedMusic-1.0",
                channels: [
                    {
                        id: "ch1",
                        name: "词元",
                        baseUrl: "https://www.ciyuanweb.cn",
                        enabled: true,
                        groups: [
                            {
                                id: "ciyuan",
                                name: "默认",
                                apiKey: "k",
                                enabled: true,
                                models: [
                                    { name: "SeedMusic-1.0", capability: "audio", enabled: true },
                                    { name: "Seed-Audio-1.5", capability: "audio", enabled: true },
                                    { name: "Qwen-TTS", capability: "audio", enabled: true },
                                ],
                            },
                        ],
                    },
                ],
            },
        });

        const listed = (await runSiteTool("canvas_list_models", { capability: "audio" })) as {
            models: Array<{
                id: string;
                audioMode?: string;
                audioSpec?: { mode: string; minDuration?: number; supportsFormat?: boolean; recommendedVoices?: Array<{ id: string; label: string }> };
            }>;
        };
        const music = listed.models.find((m) => m.id.endsWith("SeedMusic-1.0"));
        const seed15 = listed.models.find((m) => m.id.endsWith("Seed-Audio-1.5"));
        const qwen = listed.models.find((m) => m.id.endsWith("Qwen-TTS"));
        assert.equal(music?.audioMode, "music");
        assert.equal(music?.audioSpec?.minDuration, 30);
        assert.equal(seed15?.audioMode, "tts");
        assert.equal(seed15?.audioSpec?.supportsFormat, true);
        assert.ok((seed15?.audioSpec?.recommendedVoices?.length ?? 0) >= 10);
        assert.equal(qwen?.audioMode, "tts");
        assert.equal(qwen?.audioSpec?.supportsFormat, false);
        assert.ok((qwen?.audioSpec?.recommendedVoices?.length ?? 0) >= 10);
    } finally {
        useConfigStore.setState({ config: prevConfig });
    }
});

test("图片超清 prompt-optional rules, audio char_tier pricing, voice compatibility, Stepfun icon & model family sorting", () => {
    setCiyuanCatalog([
        {
            id: "图片超清",
            capability: "image",
            transport: "media-task",
            image: { supports_edit: true, resolutions: ["2k", "4k"], min_images: 1, max_images: 1, prompt_optional: true },
        },
        {
            id: "Seed-Audio-1.5",
            capability: "audio",
            transport: "media-task",
            audio: { mode: "tts", max_prompt: 3000, supports_voice: true, supports_format: true },
        },
        {
            id: "ElevenLabs-V4",
            capability: "audio",
            transport: "media-task",
            audio: { mode: "tts", max_prompt: 3000, supports_voice: true, supports_format: false },
        },
    ]);

    assert.equal(isImagePromptOptional("图片超清"), true);
    assert.equal(getImageMinReferences("图片超清"), 1);

    assert.equal(resolveAudioCharTier(""), "1-200");
    assert.equal(resolveAudioCharTier("a".repeat(200)), "1-200");
    assert.equal(resolveAudioCharTier("a".repeat(201)), "201-500");
    assert.equal(resolveAudioCharTier("a".repeat(501)), "501-1000");
    assert.equal(resolveAudioCharTier("a".repeat(1001)), "1001-3000");

    const seed15Pricing = {
        model_name: "Seed-Audio-1.5",
        quota_type: 1,
        billing_mode: "tiered_expr",
        billing_expr: 'u("char_tier") == "1001-3000" ? 2.88 : u("char_tier") == "501-1000" ? 2.16 : u("char_tier") == "201-500" ? 1.2 : 0.48',
        enable_groups: ["default"],
    };
    assert.equal(resolveModelPrice(seed15Pricing, { capability: "audio", charTier: "1-200" })?.totalPrice, 0.48);
    assert.equal(resolveModelPrice(seed15Pricing, { capability: "audio", charTier: "201-500" })?.totalPrice, 1.2);
    assert.equal(resolveModelPrice(seed15Pricing, { capability: "audio", charTier: "501-1000" })?.totalPrice, 2.16);
    assert.equal(resolveModelPrice(seed15Pricing, { capability: "audio", charTier: "1001-3000" })?.totalPrice, 2.88);

    const novelPresets = getCiyuanVoicePresets("Seed-Audio-1.5");
    const canvasPresets = getCiyuanVoicePresets("Seed-Audio-1.0");
    assert.equal(novelPresets[0]?.id, "zh_female_tuanzi_uranus_bigtts");
    assert.equal(canvasPresets[0]?.id, "7592679314714268186");
    assert.equal(getCiyuanVoiceLabel("zh_female_tuanzi_uranus_bigtts", "Seed-Audio-1.5"), "团子 2.0");
    assert.equal(getCiyuanVoiceLabel("7592679314714268186", "Seed-Audio-1.0"), "生动解说");
    assert.equal(sanitizeCiyuanVoice("7592679314714268186", "Seed-Audio-1.5"), "");
    assert.equal(sanitizeCiyuanVoice("zh_female_tuanzi_uranus_bigtts", "Seed-Audio-1.0"), "");
    assert.equal(sanitizeCiyuanVoice("zh_female_tuanzi_uranus_bigtts", "Seed-Audio-1.5"), "zh_female_tuanzi_uranus_bigtts");
    assert.equal(sanitizeCiyuanVoice("7592679314714268186", "Seed-TTS-3.0"), "7592679314714268186");
    assert.equal(getCiyuanVoicePresets("MiniMax-Speech-2.8-HD")[0]?.id, "7592679314714268186");
    assert.equal(sanitizeCiyuanVoice("zh_female_tuanzi_uranus_bigtts", "MiniMax-Speech-2.8-HD"), "");
    assert.equal(sanitizeCiyuanVoice("7366933865698431515", "MiniMax-Speech-2.8-Turbo"), "7366933865698431515");

    const mmPricing = {
        model_name: "MiniMax-Speech-2.8-HD",
        quota_type: 1,
        billing_mode: "tiered_expr",
        billing_expr: 'u("char_tier") == "1001-3000" ? 1.2 : u("char_tier") == "501-1000" ? 0.4 : u("char_tier") == "201-500" ? 0.2 : 0.08',
        enable_groups: ["default"],
    };
    assert.equal(resolveModelPrice(mmPricing, { capability: "audio", charTier: "1-200" })?.totalPrice, 0.08);
    assert.equal(resolveModelPrice(mmPricing, { capability: "audio", charTier: "201-500" })?.totalPrice, 0.2);

    const familySorted = ["Tripo-P2", "PixVerse-V7-720p", "Vidu-Q4-720p", "Hyper-Rodin-Gen-2.5", "Seed3D-3.0", "MiniMax-Speech-2.8-HD", "Qwen-TTS"].sort(compareModelNames);
    assert.equal(familySorted.indexOf("Vidu-Q4-720p") < familySorted.indexOf("PixVerse-V7-720p"), true);
    assert.equal(familySorted.indexOf("MiniMax-Speech-2.8-HD") < familySorted.indexOf("Qwen-TTS"), true);
    assert.equal(familySorted.indexOf("Seed3D-3.0") < familySorted.indexOf("Hyper-Rodin-Gen-2.5"), true);
    assert.equal(familySorted.indexOf("Hyper-Rodin-Gen-2.5") < familySorted.indexOf("Tripo-P2"), true);

    assert.equal(hasBrandIcon("Stepfun.Color"), true);
    assert.equal(hasBrandIcon("Stepfun"), true);
    assert.equal(hasBrandIcon("Meta.Color"), true);
    assert.equal(hasBrandIcon("ElevenLabs"), true);

    const elevenPresets = getCiyuanVoicePresets("ElevenLabs-V4");
    assert.equal(elevenPresets.length, 72);
    assert.equal(new Set(elevenPresets.map((item) => item.id)).size, 72);
    assert.equal(elevenPresets[0]?.id, "9lHjugDhwqoxA5MhX0az");
    assert.equal(getCiyuanVoiceLabel("E3IuT6dcpXhUwXqAw9Or", "ElevenLabs-V4"), "温暖闲聊男声");
    assert.equal(sanitizeCiyuanVoice("7592679314714268186", "ElevenLabs-V4"), "");
    assert.equal(sanitizeCiyuanVoice("zh_female_tuanzi_uranus_bigtts", "ElevenLabs-V4"), "");
    assert.equal(sanitizeCiyuanVoice("9lHjugDhwqoxA5MhX0az", "Seed-Audio-1.5"), "");
    assert.equal(sanitizeCiyuanVoice("9lHjugDhwqoxA5MhX0az", "Seed-Audio-1.0"), "");
    assert.equal(sanitizeCiyuanVoice("E3IuT6dcpXhUwXqAw9Or", "ElevenLabs-V4"), "E3IuT6dcpXhUwXqAw9Or");
    const elevenPayload = buildAudioGeneratePayload({
        call: { model: "ElevenLabs-V4", protocol: "ciyuan" } as never,
        prompt: "[轻笑]你好世界",
        options: { voice: "E3IuT6dcpXhUwXqAw9Or", format: "wav", sampleRate: "48000" },
    });
    assert.deepEqual(elevenPayload, {
        model: "ElevenLabs-V4",
        prompt: "[轻笑]你好世界",
        params: { voice_id: "E3IuT6dcpXhUwXqAw9Or" },
    });

    const museOrder = ["Midjourney-V8.2", "Muse-Image-2", "Qwen-Image-3.0", "Seedance-2.6-720p", "Muse-Video-2-720p", "Kling-4.5-Preview-1080p", "Qwen-TTS", "ElevenLabs-V4", "MiniMax-Speech-2.8-HD"].sort(compareModelNames);
    assert.equal(museOrder.indexOf("Qwen-Image-3.0") < museOrder.indexOf("Muse-Image-2"), true);
    assert.equal(museOrder.indexOf("Muse-Image-2") < museOrder.indexOf("Midjourney-V8.2"), true);
    assert.equal(museOrder.indexOf("Kling-4.5-Preview-1080p") < museOrder.indexOf("Muse-Video-2-720p"), true);
    assert.equal(museOrder.indexOf("Muse-Video-2-720p") < museOrder.indexOf("Seedance-2.6-720p"), true);
    assert.equal(museOrder.indexOf("MiniMax-Speech-2.8-HD") < museOrder.indexOf("ElevenLabs-V4"), true);
    assert.equal(museOrder.indexOf("ElevenLabs-V4") < museOrder.indexOf("Qwen-TTS"), true);

    const input = ["qwen3.8-flash", "Hy4", "qwen4-max", "Hy4-flash", "qwen3.8-max", "Step-5", "glm-5.3"];
    const sorted = [...input].sort(compareModelNames);
    assert.deepEqual(sorted, ["qwen3.8-flash", "qwen3.8-max", "qwen4-max", "Hy4", "Hy4-flash", "glm-5.3", "Step-5"]);
});
