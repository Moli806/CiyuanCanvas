import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import type { InstalledPlugin } from "@infinite-canvas/shared/plugins";
import type { StorageAdapter } from "@infinite-canvas/shared/storage";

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

const prefCol = createMemoryCollection();
const { initializeStorage } = await import("../../src/services/storage/runtime.ts");
initializeStorage({
    kind: "browser",
    state: createMemoryCollection(),
    preferences: prefCol,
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

const originalFetch = globalThis.fetch;
const originalLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: { origin: "https://ciyuanweb.cn" },
});
after(() => {
    globalThis.fetch = originalFetch;
    if (originalLocation) Object.defineProperty(globalThis, "location", originalLocation);
    else Reflect.deleteProperty(globalThis, "location");
});

const { createCiyuanPlugins, USER_DISABLED_PLUGINS_KEY } = await import("../../src/ciyuan/plugins.ts");

const samplePlugin: InstalledPlugin = {
    package: {
        name: "canvas-plugin-themes",
        version: "1.0.0",
        infiniteCanvas: { id: "themes", name: "主题", client: "dist/client.js" },
    },
    registry: "",
    enabled: true,
    installedAt: "2026-12-01T00:00:00Z",
    uploaded: true,
    clientFiles: { generation: "abcdef1234567890", files: ["dist/client.js"], styles: [] },
};

beforeEach(async () => {
    await prefCol.clear();
});

test("merges personal disabled preferences for non-admin list()", async () => {
    await prefCol.setItem(USER_DISABLED_PLUGINS_KEY, ["themes"]);
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/user/auth/refresh") {
            return Response.json({
                success: true,
                data: { access_token: "tok", access_expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 2 } },
            });
        }
        return Response.json({ success: true, data: [samplePlugin] });
    }) as typeof fetch;

    const userPlugins = createCiyuanPlugins({ isAdmin: () => false });
    const list = await userPlugins.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].enabled, false);

    const adminPlugins = createCiyuanPlugins({ isAdmin: () => true });
    const adminList = await adminPlugins.list();
    assert.equal(adminList[0].enabled, true);
});

test("non-admin enable() updates preferences without network call; admin enable() sends PUT", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        calls.push({ url, method, body: init?.body ? String(init.body) : undefined });
        if (url === "/api/user/auth/refresh") {
            return Response.json({
                success: true,
                data: { access_token: "tok", access_expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 1 } },
            });
        }
        return Response.json({ success: true, data: null });
    }) as typeof fetch;

    const userPlugins = createCiyuanPlugins({ isAdmin: () => false });
    await userPlugins.enable("themes", false);
    assert.equal(calls.length, 0);
    assert.deepEqual(await prefCol.getItem(USER_DISABLED_PLUGINS_KEY), ["themes"]);

    await userPlugins.enable("themes", true);
    assert.equal(calls.length, 0);
    assert.deepEqual(await prefCol.getItem(USER_DISABLED_PLUGINS_KEY), []);

    const adminPlugins = createCiyuanPlugins({ isAdmin: () => true });
    await adminPlugins.enable("themes", false);
    const putCall = calls.find((c) => c.url === "/api/canvas/plugins/themes/enabled" && c.method === "PUT");
    assert.ok(putCall);
    assert.equal(putCall.body, JSON.stringify({ enabled: false }));
});

test("builds clientBase URL pointing to site plugin-files endpoint", () => {
    const adapter = createCiyuanPlugins({ isAdmin: () => false });
    const base = adapter.clientBase!(samplePlugin, "11111111-2222-4333-8444-555555555555");
    assert.equal(
        base,
        "https://ciyuanweb.cn/api/canvas/plugin-files/themes/1.0.0/abcdef1234567890/11111111-2222-4333-8444-555555555555/",
    );
});

test("returns empty index when registry is empty or caller is non-admin", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/user/auth/refresh") {
            return Response.json({
                success: true,
                data: { access_token: "tok", access_expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 1 } },
            });
        }
        if (url === "/api/canvas/plugin-config") {
            return Response.json({ success: true, data: { registry: "" } });
        }
        throw new Error(`unexpected fetch: ${url}`);
    }) as typeof fetch;

    const adminPlugins = createCiyuanPlugins({ isAdmin: () => true });
    assert.deepEqual(await adminPlugins.index(), { version: 1, plugins: [] });

    const userPlugins = createCiyuanPlugins({ isAdmin: () => false });
    assert.deepEqual(await userPlugins.index(), { version: 1, plugins: [] });
});
