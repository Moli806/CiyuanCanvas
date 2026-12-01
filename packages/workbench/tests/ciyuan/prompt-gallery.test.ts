import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
    registryCommit: string;
    total: number;
    sources: Array<{ id: string; name: string; count: number; sha256: string; nativeUrl: string; sourceMode: "local" | "remote" }>;
};
const prefix = "/prompt-library/";

after(() => {
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
});

async function gallery() {
    const api = await import("../../src/services/api/prompts.ts");
    const library = await import("../../src/ciyuan/prompt-library.ts");
    library.retryPromptLibrary();
    return { ...api, ...library };
}

async function indexResponse(url: string) {
    const data = await readFile(new URL(url.slice(prefix.length), directory), "utf8");
    return new Response(data, { headers: { "content-type": "application/json" } });
}

test("both gallery entry points page and search the local index, preserving presets and ignoring legacy source settings", async () => {
    const api = await gallery();
    const fetchCalls: string[] = [];
    const fetchMock = mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        assert.ok(url.startsWith(prefix), `unexpected fetch url: ${url}`);
        assert.equal(init?.credentials, "omit");
        fetchCalls.push(url);
        return indexResponse(url);
    });
    const { usePromptSourceStore } = await import("../../src/stores/use-prompt-source-store.ts");
    const previous = usePromptSourceStore.getState().sources;
    try {
        values.set("infinite-canvas-v1:prompt_source_store", JSON.stringify({
            state: { sources: [{ id: "legacy", name: "Legacy", enabled: true, builtIn: false, url: "https://legacy.invalid/prompts", homepage: "" }] },
            version: 0,
        }));
        usePromptSourceStore.setState({
            sources: [{ id: "legacy", name: "Legacy", enabled: true, builtIn: false, url: "https://legacy.invalid/prompts", homepage: "" }],
        });
        const first = await api.fetchPrompts();
        const second = await api.fetchPrompts({ page: 2 });
        assert.equal(first.total, manifest.total + 6);
        assert.equal(first.items.length, 20);
        assert.equal(first.incomplete, false);
        assert.equal(new Set([...first.items, ...second.items].map((item) => item.id)).size, 40);
        assert.ok(!first.categories.includes("Legacy"));

        const coffee = await api.fetchPrompts({ keyword: "蒸汽", category: "视频与分镜" });
        assert.deepEqual(coffee.items.map((item) => item.id), ["coffee-closeup"]);

        const source = manifest.sources[0];
        const category = await api.fetchPrompts({ category: source.name });
        assert.equal(category.total, source.count);
        const sample = category.items[0];
        const combined = await api.fetchPrompts({ keyword: sample.title, tag: sample.tags.slice(0, 1), category: source.name });
        assert.ok(combined.items.some((item) => item.id === sample.id));
        assert.equal(fetchCalls.length, manifest.sources.length + 1);
    } finally {
        usePromptSourceStore.setState({ sources: previous });
        values.clear();
        fetchMock.mock.restore();
    }
});

test("remote text is looked up by native ID, read anonymously by digest, and shared by concurrent gallery and node actions", async () => {
    const api = await gallery();
    const source = manifest.sources.find((item) => item.sourceMode === "remote")!;
    const nativeRequests: string[] = [];
    let selectedId = "";
    const fetchMock = mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith(prefix)) return indexResponse(url);
        nativeRequests.push(url);
        assert.equal(init?.integrity, `sha256-${Buffer.from(source.sha256, "hex").toString("base64")}`);
        assert.equal(init?.credentials, "omit");
        assert.equal(init?.referrerPolicy, "no-referrer");
        assert.equal(init?.redirect, "error");
        assert.equal(init?.mode, "cors");
        assert.equal(init?.cache, "no-store");
        if (url === source.nativeUrl) return new Response("", { status: 503 });
        return Response.json([{ id: "unrelated", prompt: "other" }, { id: selectedId, prompt: "Original\npublic text" }]);
    });
    try {
        const sample = (await api.fetchPrompts({ category: source.name })).items[0];
        selectedId = sample.id;
        assert.equal(sample.prompt, "");
        assert.equal(nativeRequests.length, 0);

        const result = await Promise.all([api.resolveLibraryPrompt(sample), api.resolveLibraryPrompt(sample)]);
        assert.ok(result.every((item) => item.id === sample.id && item.prompt === "Original\npublic text" && item.coverUrl === sample.coverUrl));
        assert.deepEqual(nativeRequests, [
            source.nativeUrl,
            `https://cdn.jsdelivr.net/gh/yukkcat/image-prompts@${manifest.registryCommit}/dist/sources/${source.id}.json`,
        ]);

        const localSource = manifest.sources.find((item) => item.sourceMode === "local")!;
        const direct = (await api.fetchPrompts({ category: localSource.name })).items[0];
        assert.ok(direct.prompt.trim().length > 0);
        assert.equal(await api.resolveLibraryPrompt(direct), direct);
        assert.equal(nativeRequests.length, 2);
    } finally {
        fetchMock.mock.restore();
    }
});

test("a missing index leaves presets available and an explicit retry restores all sources", async () => {
    const api = await gallery();
    let mode: "404" | "ok" = "404";
    const fetchMock = mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
        if (mode === "404") return new Response("not found", { status: 404 });
        return indexResponse(String(input));
    });
    try {
        const offline = await api.fetchPrompts();
        assert.equal(offline.total, 6);
        assert.equal(offline.incomplete, true);

        mode = "ok";
        api.retryPromptLibrary();
        const restored = await api.fetchPrompts();
        assert.equal(restored.total, manifest.total + 6);
        assert.equal(restored.incomplete, false);
    } finally {
        fetchMock.mock.restore();
    }
});
