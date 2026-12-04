import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import test, { after, mock } from "node:test";
import type { StorageAdapter } from "@infinite-canvas/shared/storage";

registerHooks({
    load(url, context, nextLoad) {
        if (/\.(png|jpe?g|webp|svg|css)$/i.test(url)) {
            return { format: "module", source: `export default ${JSON.stringify(url)};`, shortCircuit: true };
        }
        return nextLoad(url, context);
    },
});

function createMemoryCollection() {
    const map = new Map<string, unknown>();
    return {
        async getItem<T>(key: string) { return (map.get(key) as T | undefined) ?? null; },
        async setItem<T>(key: string, value: T) { map.set(key, value); return value; },
        async removeItem(key: string) { map.delete(key); },
        async iterate<T, R>(iterator: (value: T, key: string, iterationNumber: number) => R) {
            let idx = 0;
            for (const [key, value] of map.entries()) {
                const res = iterator(value as T, key, idx++);
                if (res !== undefined) return res;
            }
            return undefined;
        },
        async clear() { map.clear(); },
    };
}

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

const { initializeStorage } = await import("../../src/services/storage/runtime.ts");
initializeStorage({
    kind: "browser",
    state: createMemoryCollection(),
    preferences: createMemoryCollection(),
    projects: createMemoryCollection(),
    works: createMemoryCollection(),
    images: createMemoryCollection(),
    previews: createMemoryCollection(),
    media: createMemoryCollection(),
    imageRecords: createMemoryCollection(),
    videoRecords: createMemoryCollection(),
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

const directory = new URL("../../public/prompt-library/", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("manifest.json", directory), "utf8")) as {
    schemaVersion: number;
    total: number;
    categories: Array<{ name: string; count: number }>;
};
const catalogRaw = JSON.parse(await readFile(new URL("catalog.json", directory), "utf8")) as Array<{
    id: string;
    category: string;
    title: string;
    prompt: string;
    tags: string[];
    coverUrl: string;
}>;
const prefix = "/prompt-library/";

after(() => {
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
});

async function gallery() {
    const api = await import("../../src/services/api/prompts.ts");
    const library = await import("../../src/ciyuan/prompt-library.ts");
    const taxonomy = await import("../../src/ciyuan/prompt-taxonomy.ts");
    const showcase = await import("../../src/ciyuan/showcase.ts");
    library.retryPromptLibrary();
    showcase.clearCiyuanShowcaseCache();
    return { ...api, ...library, ...taxonomy, ...showcase };
}

async function indexResponse(url: string) {
    const data = await readFile(new URL(url.slice(prefix.length), directory), "utf8");
    return new Response(data, { headers: { "content-type": "application/json" } });
}

test("catalog.json contains only clean Chinese entries with verified local WebP thumbnails and canonical taxonomy", async () => {
    const { PROMPT_CATEGORIES, PROMPT_TAGS } = await gallery();
    assert.equal(manifest.schemaVersion, 2);
    assert.equal(catalogRaw.length, manifest.total);
    assert.ok(catalogRaw.length >= 1000);

    const catSet = new Set<string>(PROMPT_CATEGORIES);
    const tagSet = new Set<string>(PROMPT_TAGS);
    for (const item of catalogRaw) {
        assert.ok(item.title.trim().length >= 2);
        assert.ok(item.prompt.trim().length >= 15);
        assert.ok(catSet.has(item.category), `unexpected category: ${item.category}`);
        assert.ok(item.coverUrl.startsWith("thumbs/") && item.coverUrl.endsWith(".webp"));
        for (const tag of item.tags) {
            assert.ok(tagSet.has(tag), `unexpected dirty tag: ${tag}`);
            assert.ok(!tag.includes("@") && !tag.includes("/"));
        }
    }
    // Verify sample covers exist on disk cleanly
    for (const item of catalogRaw.slice(0, 20)) {
        await access(new URL(item.coverUrl, directory));
    }
});

test("gallery merges 12 presets, dynamic /api/showcase/items without asset duplication, and local catalog.json", async () => {
    const api = await gallery();
    const fetchMock = mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        assert.equal(init?.credentials, "omit");
        if (url === "/api/showcase/items") {
            return Response.json({
                success: true,
                data: [
                    {
                        id: 139,
                        title: "《丑狐》第五集",
                        category: "video",
                        model_name: "Seedance-2.5-720p",
                        description: "提示词：【画面风格: 90年代香港电影风格】中景推进镜头穿过古寺门槛。",
                        asset_url: "/showcase-assets/demo-vid.mp4",
                        cover_url: "/showcase-assets/demo-cover.jpg",
                        file_bytes: 1024,
                        featured: true,
                        has_html: false,
                        created_at: 1796000000,
                    },
                    {
                        id: 1,
                        title: "《几猫 · 3A大作》",
                        category: "html",
                        model_name: "claude-fable-5-2",
                        description: "3D 小游戏",
                        cover_url: "/showcase-assets/game.webp",
                        file_bytes: 1024,
                        featured: true,
                        has_html: true,
                        created_at: 1796000000,
                    },
                ],
            });
        }
        assert.ok(url.startsWith(prefix), `unexpected fetch url: ${url}`);
        return indexResponse(url);
    });

    try {
        const page1 = await api.fetchPrompts();
        const page2 = await api.fetchPrompts({ page: 2 });
        assert.equal(page1.total, manifest.total + 12 + 1);
        assert.equal(page1.items.length, 20);
        assert.equal(page1.incomplete, false);
        assert.equal(new Set([...page1.items, ...page2.items].map((item) => item.id)).size, 40);

        // Categories and tags must stay strictly within Chinese canonical lists
        const catSet = new Set<string>(api.PROMPT_CATEGORIES);
        const tagSet = new Set<string>(api.PROMPT_TAGS);
        assert.ok(page1.categories.every((cat) => catSet.has(cat)));
        assert.ok(page1.tags.every((tag) => tagSet.has(tag)));
        assert.ok(!page1.categories.some((cat) => /DavidWu|Freestylefly|YouMind|Awesome|Banana/i.test(cat)));

        // Reused showcase item keeps exact /showcase-assets/ URL and matches both 站内精选 and 视频与分镜
        const featured = await api.fetchPrompts({ category: "站内精选", keyword: "丑狐" });
        assert.equal(featured.items.length, 1);
        assert.equal(featured.items[0]?.coverUrl, "/showcase-assets/demo-cover.jpg");
        assert.ok(!featured.items[0]?.prompt.startsWith("提示词："));

        const videoFiltered = await api.fetchPrompts({ category: "视频与分镜", keyword: "丑狐" });
        assert.equal(videoFiltered.items.length, 1);

        // Non-visual html showcase item must be excluded
        const gameSearch = await api.fetchPrompts({ keyword: "几猫" });
        assert.equal(gameSearch.total, 0);
    } finally {
        fetchMock.mock.restore();
    }
});

test("missing catalog leaves presets available cleanly and retry restores all sources", async () => {
    const api = await gallery();
    let mode: "404" | "ok" = "404";
    const fetchMock = mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/showcase/items") return new Response("unavailable", { status: 500 });
        if (mode === "404") return new Response("not found", { status: 404 });
        return indexResponse(url);
    });
    try {
        const offline = await api.fetchPrompts();
        assert.equal(offline.total, 12);
        assert.equal(offline.incomplete, true);

        mode = "ok";
        api.retryPromptLibrary();
        const restored = await api.fetchPrompts();
        assert.equal(restored.total, manifest.total + 12);
        assert.equal(restored.incomplete, false);
    } finally {
        fetchMock.mock.restore();
    }
});
