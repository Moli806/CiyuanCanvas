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

const { getCiyuanModel, getModel3DMaxImages, getModel3DMinImages, isModel3DPromptOptional, setCiyuanCatalog } = await import("../../src/ciyuan/catalog.ts");
const { buildModel3DGeneratePayload } = await import("../../src/ciyuan/model-call.ts");
const { normalizeModel3DSmoothness, validateModel3DViews } = await import("../../src/ciyuan/model3d-spec.ts");
const { compareModelNames } = await import("../../src/ciyuan/model-picker.tsx");
const { resolveModelPrice } = await import("../../src/ciyuan/pricing.ts");
const { createCreateAgentTools } = await import("../../src/pages/create/create-agent-tools.ts");
const { runSiteTool } = await import("../../src/lib/agent/agent-site-tools.ts");
const { useConfigStore } = await import("../../src/stores/use-config-store.ts");

function seedModel3DCatalog() {
    setCiyuanCatalog([
        {
            id: "Seed3D-3.0",
            capability: "model3d",
            transport: "media-task",
            model3d: {
                min_images: 1,
                max_images: 6,
                prompt_optional: true,
                qualities: ["low", "medium", "high"],
                default_quality: "medium",
                smoothness: ["smooth", "micro"],
                default_smoothness: "smooth",
                textures: ["none", "standard", "detailed"],
                default_texture: "standard",
                views: ["front", "back", "left", "right", "top", "bottom"],
                formats: ["glb"],
            },
        },
        {
            id: "Hyper-Rodin-Gen-2.5",
            capability: "model3d",
            transport: "media-task",
            model3d: {
                min_images: 0,
                max_images: 1,
                supports_text: true,
                max_prompt: 1024,
                qualities: ["low", "medium"],
                default_quality: "medium",
                smoothness: [],
                default_smoothness: "",
                textures: ["none", "standard"],
                default_texture: "standard",
                views: [],
                formats: ["glb"],
            },
        },
        {
            id: "Tripo-P2",
            capability: "model3d",
            transport: "media-task",
            model3d: {
                min_images: 0,
                max_images: 1,
                supports_text: true,
                max_prompt: 1024,
                qualities: ["low", "medium"],
                default_quality: "medium",
                smoothness: [],
                default_smoothness: "",
                textures: ["none", "standard", "detailed"],
                default_texture: "standard",
                views: [],
                formats: ["glb"],
            },
        },
        {
            id: "Tripo-V3.1",
            capability: "model3d",
            transport: "media-task",
            model3d: {
                min_images: 0,
                max_images: 1,
                supports_text: true,
                max_prompt: 1024,
                qualities: ["low", "medium", "high"],
                default_quality: "medium",
                smoothness: [],
                default_smoothness: "",
                textures: ["none", "standard", "detailed"],
                default_texture: "standard",
                views: [],
                formats: ["glb"],
            },
        },
    ]);
}

const SEED3D_PRICING = {
    model_name: "Seed3D-3.0",
    quota_type: 1,
    billing_mode: "tiered_expr",
    billing_expr:
        'u("quality") == "high" ? (u("texture") == "detailed" ? 10.48 : u("texture") == "standard" ? 9.88 : 8.72) : u("quality") == "low" ? (u("texture") == "detailed" ? 2.4 : u("texture") == "standard" ? 1.84 : 0.68) : (u("texture") == "detailed" ? 2.6 : u("texture") == "standard" ? 2 : 0.88)',
    enable_groups: ["default"],
};

test("resolveModelPrice evaluates all 9 Seed3D-3.0 quality × texture tiers and default spec", () => {
    seedModel3DCatalog();
    const spec = {
        id: "Seed3D-3.0",
        capability: "model3d" as const,
        model3d: {
            default_quality: "medium",
            default_texture: "standard",
        },
    };

    const expected: Array<[string, string, number]> = [
        ["low", "none", 0.68],
        ["low", "standard", 1.84],
        ["low", "detailed", 2.4],
        ["medium", "none", 0.88],
        ["medium", "standard", 2.0],
        ["medium", "detailed", 2.6],
        ["high", "none", 8.72],
        ["high", "standard", 9.88],
        ["high", "detailed", 10.48],
    ];

    for (const [quality, texture, price] of expected) {
        const resolved = resolveModelPrice(SEED3D_PRICING, {
            capability: "model3d",
            quality,
            texture,
            spec,
        });
        assert.equal(resolved?.totalPrice, price, `expected ${quality}/${texture} = ${price}`);
    }

    const defaultResolved = resolveModelPrice(SEED3D_PRICING, { capability: "model3d", spec });
    assert.equal(defaultResolved?.totalPrice, 2);
});

test("buildModel3DGeneratePayload and validateModel3DViews enforce 1-6 images and view rules without prompt", () => {
    seedModel3DCatalog();
    assert.equal(isModel3DPromptOptional("Seed3D-3.0"), true);
    assert.equal(getModel3DMinImages("Seed3D-3.0"), 1);
    assert.equal(getModel3DMaxImages("Seed3D-3.0"), 6);

    assert.throws(
        () => buildModel3DGeneratePayload({ model: "Seed3D-3.0", images: [] }),
        /1–6/,
    );
    assert.throws(
        () =>
            buildModel3DGeneratePayload({
                model: "Seed3D-3.0",
                images: ["1", "2", "3", "4", "5", "6", "7"],
            }),
        /1–6/,
    );

    const single = buildModel3DGeneratePayload({
        model: "Seed3D-3.0",
        images: ["https://cdn.example.com/front.png"],
    });
    assert.deepEqual(single, {
        model: "Seed3D-3.0",
        params: {
            images: ["https://cdn.example.com/front.png"],
            quality: "medium",
            smoothness: "smooth",
            texture: "standard",
            output_format: "glb",
        },
    });
    assert.equal("prompt" in single, false);

    assert.ok(validateModel3DViews(["back", "left"], 2).error);
    assert.ok(validateModel3DViews(["front", "front"], 2).error);
    assert.ok(validateModel3DViews(["front", "bogus"], 2).error);
    assert.equal(validateModel3DViews(["auto", "auto"], 2).error, undefined);
    assert.ok(validateModel3DViews(["front", "auto"], 2).error);
    assert.deepEqual(validateModel3DViews(["front", "left"], 2), { normalized: ["front", "left"] });

    assert.throws(
        () =>
            buildModel3DGeneratePayload({
                model: "Seed3D-3.0",
                images: ["https://cdn.example.com/a.png", "https://cdn.example.com/b.png"],
                views: ["back", "left"],
            }),
        /front|正面/,
    );

    const multi = buildModel3DGeneratePayload({
        model: "Seed3D-3.0",
        images: ["https://cdn.example.com/a.png", "https://cdn.example.com/b.png"],
        quality: "high",
        smoothness: "micro",
        texture: "detailed",
        outputFormat: "glb",
        views: ["front", "back"],
    });
    assert.deepEqual(multi, {
        model: "Seed3D-3.0",
        params: {
            images: ["https://cdn.example.com/a.png", "https://cdn.example.com/b.png"],
            quality: "high",
            smoothness: "micro",
            texture: "detailed",
            output_format: "glb",
            views: ["front", "back"],
        },
    });
});

test("compareModelNames sorts Seed3D-3.0 cleanly alongside existing families", () => {
    const sorted = ["Seed-TTS-3.0", "Seed3D-3.0", "Seedance-2.5", "SeedMusic-1.0"].sort(compareModelNames);
    assert.equal(sorted.includes("Seed3D-3.0"), true);
});

test("createCreateAgentTools generate_3d and canvas_list_models model3d expose model3dSpec", async () => {
    seedModel3DCatalog();
    const tools = createCreateAgentTools();
    assert.ok("generate_3d" in tools);

    const draft = await tools.generate_3d.execute!(
        { model: "Seed3D-3.0", quality: "high", smoothness: "micro", texture: "detailed", outputFormat: "glb", views: ["front", "right"] },
        { toolCallId: "m3d-1", messages: [] },
    );
    assert.deepEqual(draft, {
        ok: true,
        status: "awaiting_confirmation",
        kind: "model3d",
        model: "Seed3D-3.0",
        quality: "high",
        smoothness: "micro",
        texture: "detailed",
        outputFormat: "glb",
        views: ["front", "right"],
        message: "已创建 3D 模型生成卡片，等待用户确认，尚未生成。",
    });

    const prevConfig = useConfigStore.getState().config;
    try {
        useConfigStore.setState({
            config: {
                ...prevConfig,
                model3dModel: "ciyuan::Seed3D-3.0",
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
                                models: [{ name: "Seed3D-3.0", capability: "model3d", enabled: true }],
                            },
                        ],
                    },
                ],
            },
        });

        const listed = (await runSiteTool("canvas_list_models", { capability: "model3d" })) as {
            models: Array<{
                id: string;
                capability: string;
                selected: boolean;
                model3dSpec?: { minImages: number; maxImages: number; promptOptional: boolean; qualities?: string[]; textures?: string[]; formats?: string[] };
            }>;
        };
        assert.equal(listed.models.length, 1);
        assert.equal(listed.models[0]?.id, "ciyuan::Seed3D-3.0");
        assert.equal(listed.models[0]?.capability, "model3d");
        assert.equal(listed.models[0]?.selected, true);
        assert.equal(listed.models[0]?.model3dSpec?.minImages, 1);
        assert.equal(listed.models[0]?.model3dSpec?.maxImages, 6);
        assert.equal(listed.models[0]?.model3dSpec?.promptOptional, true);
        assert.deepEqual(listed.models[0]?.model3dSpec?.qualities, ["low", "medium", "high"]);
        assert.deepEqual(listed.models[0]?.model3dSpec?.textures, ["none", "standard", "detailed"]);
        assert.deepEqual(listed.models[0]?.model3dSpec?.formats, ["glb"]);
    } finally {
        useConfigStore.setState({ config: prevConfig });
    }
});

test("E445 new 3D models (Rodin Gen-2.5, Tripo P2, Tripo V3.1) handle text/image prompt rules, omit smoothness/views, and resolve dual-mode pricing", () => {
    seedModel3DCatalog();

    // Prompt required when 0 images; forbidden/optional when image attached
    const tvSpec = getCiyuanModel("Tripo-V3.1")?.model3d;
    assert.equal(isModel3DPromptOptional("Tripo-V3.1", tvSpec, 0), false);
    assert.equal(isModel3DPromptOptional("Tripo-V3.1", tvSpec, 1), true);
    assert.equal(normalizeModel3DSmoothness("smooth", tvSpec), "");

    assert.throws(
        () => buildModel3DGeneratePayload({ model: "Tripo-P2", images: [], prompt: "   " }),
        /请先输入描述提示词/,
    );

    const textPayload = buildModel3DGeneratePayload({
        model: "Tripo-V3.1",
        images: [],
        prompt: "lowpoly crystal dragon",
        quality: "low",
        smoothness: "smooth",
        texture: "standard",
        views: [],
    });
    assert.deepEqual(textPayload, {
        model: "Tripo-V3.1",
        prompt: "lowpoly crystal dragon",
        params: {
            images: [],
            quality: "low",
            texture: "standard",
            output_format: "glb",
        },
    });

    const imagePayload = buildModel3DGeneratePayload({
        model: "Hyper-Rodin-Gen-2.5",
        images: ["https://cdn.example/chair.png"],
        prompt: "should not send",
        quality: "medium",
        smoothness: "micro",
        texture: "standard",
        views: ["front"],
    });
    assert.deepEqual(imagePayload, {
        model: "Hyper-Rodin-Gen-2.5",
        params: {
            images: ["https://cdn.example/chair.png"],
            quality: "medium",
            texture: "standard",
            output_format: "glb",
        },
    });

    const tvPricing = {
        model_name: "Tripo-V3.1",
        quota_type: 1,
        billing_mode: "tiered_expr",
        billing_expr: 'tier("base", u("requests") * (u("has_image") == true ? (u("quality") == "high" ? 2.84 : u("quality") == "low" ? 1.4 : 2.12) : (u("quality") == "high" ? 2.12 : u("quality") == "low" ? 0.72 : 1.4)))',
        enable_groups: ["default"],
    };
    const tvEntry = getCiyuanModel("Tripo-V3.1");
    assert.equal(resolveModelPrice(tvPricing, { capability: "model3d", quality: "low", hasImage: false, spec: tvEntry })?.totalPrice, 0.72);
    assert.equal(resolveModelPrice(tvPricing, { capability: "model3d", quality: "high", hasImage: true, spec: tvEntry })?.totalPrice, 2.84);
});

test("setCiyuanCatalog normalizes PG strict 3D canvas_config for Rodin Gen-2.5, Tripo P2, and Tripo V3.1", () => {
    try {
        setCiyuanCatalog([
            {
                id: "Hyper-Rodin-Gen-2.5",
                capability: "model3d",
                model3d: {
                    min_images: 1,
                    max_images: 1,
                    qualities: ["low", "medium"],
                    default_quality: "medium",
                    textures: ["none", "standard"],
                    default_texture: "standard",
                    formats: ["glb"],
                },
            },
            {
                id: "Tripo-P2",
                capability: "model3d",
                model3d: {
                    min_images: 1,
                    max_images: 1,
                    qualities: ["low", "medium"],
                    default_quality: "medium",
                    textures: ["none", "standard", "detailed"],
                    default_texture: "standard",
                    formats: ["glb"],
                },
            },
            {
                id: "Tripo-V3.1",
                capability: "model3d",
                model3d: {
                    min_images: 1,
                    max_images: 1,
                    qualities: ["low", "medium", "high"],
                    default_quality: "medium",
                    textures: ["none", "standard", "detailed"],
                    default_texture: "standard",
                    formats: ["glb"],
                },
            },
        ]);
        for (const id of ["Hyper-Rodin-Gen-2.5", "Tripo-P2", "Tripo-V3.1"]) {
            const spec = getCiyuanModel(id)?.model3d;
            assert.equal(spec?.min_images, 0);
            assert.equal(spec?.max_images, 1);
            assert.equal(spec?.supports_text, true);
            assert.equal(spec?.max_prompt, 1024);
        }
    } finally {
        seedModel3DCatalog();
    }
});

test("buildModel3DLog preserves multiline prompt instead of clearing it", async () => {
    const { buildModel3DLog } = await import("../../src/services/create/logs.ts");
    const prompt = "第一行：写实陶瓷花瓶\n\n第二行：青花瓷纹理";
    const log = buildModel3DLog(
        prompt,
        "provider:Hyper-Rodin-Gen-2.5",
        useConfigStore.getState(),
        [],
        "session-3d",
    );
    assert.equal(log.prompt, prompt);
    assert.equal(log.title, "第一行：写实陶瓷花瓶\n\n第二行：青花");
});
