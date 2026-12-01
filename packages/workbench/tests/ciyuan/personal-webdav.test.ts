import assert from "node:assert/strict";
import test, { after, afterEach } from "node:test";
import { forgetWebdavProfile, readWebdavProfile, rememberWebdavProfile } from "../../src/ciyuan/webdav-profile.ts";
import { downloadWebdavFile, testWebdavConnection, uploadWebdavFile, webdavFileHasSize } from "../../src/ciyuan/webdav-client.ts";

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
const originalFetch = globalThis.fetch;

afterEach(() => {
    globalThis.fetch = originalFetch;
    values.clear();
});

after(() => {
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
});

const profile = {
    url: "https://nas.example.test/dav",
    directory: "个人备份",
    username: "测试",
    password: "sample-password",
    lastSyncedAt: "",
};

test("connection test only reads the selected HTTPS collection with the NAS login and no site credentials", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (url, init) => {
        calls.push(`${init?.method} ${url}`);
        const headers = new Headers(init?.headers);
        assert.equal(headers.get("Authorization"), `Basic ${Buffer.from(`${profile.username}:${profile.password}`).toString("base64")}`);
        assert.equal(headers.get("Depth"), "0");
        assert.equal(headers.has("Cookie"), false);
        assert.equal(init?.credentials, "omit");
        assert.equal(init?.redirect, "error");
        assert.equal(init?.referrerPolicy, "no-referrer");
        return new Response("", { status: 207 });
    }) as typeof fetch;

    await testWebdavConnection(profile);
    assert.deepEqual(calls, ["PROPFIND https://nas.example.test/dav/"]);
});

test("the remote directory and media files round trip through normal WebDAV requests", async () => {
    const calls: string[] = [];
    const uploaded = new Map<string, Blob>();
    globalThis.fetch = (async (url, init) => {
        const path = decodeURIComponent(new URL(String(url)).pathname);
        calls.push(`${init?.method} ${path}`);
        if (init?.method === "MKCOL") return new Response(null, { status: path.endsWith("个人备份/") ? 405 : 201 });
        if (init?.method === "PROPFIND") return new Response("", { status: 207 });
        if (init?.method === "PUT") {
            uploaded.set(path, init.body as Blob);
            return new Response(null, { status: 201 });
        }
        return uploaded.has(path) ? new Response(uploaded.get(path)) : new Response(null, { status: 404 });
    }) as typeof fetch;

    assert.equal(await downloadWebdavFile(profile, "empty/manifest.json"), null);
    await Promise.all(["first", "second"].map((name) => uploadWebdavFile(profile, `media/${name}.txt`, new Blob([name]))));
    assert.equal(await (await downloadWebdavFile(profile, "media/first.txt"))?.text(), "first");
    assert.deepEqual(
        calls.filter((call) => call.startsWith("MKCOL")),
        ["MKCOL /dav/个人备份/", "MKCOL /dav/个人备份/media/"],
    );
    assert.deepEqual(
        calls.filter((call) => call.startsWith("PROPFIND")),
        ["PROPFIND /dav/个人备份/"],
    );
});

test("invalid endpoints and parent folders fail before a request, and remote errors do not echo their content", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
        calls += 1;
        return new Response("private error details", { status: 500 });
    }) as typeof fetch;

    for (const url of [
        "http://nas.example.test/dav",
        "https://name:password@nas.example.test/dav",
        "https://nas.example.test/dav?key=value",
    ]) {
        await assert.rejects(testWebdavConnection({ ...profile, url }));
    }
    await assert.rejects(testWebdavConnection({ ...profile, directory: "../other" }));
    assert.equal(calls, 0);

    const message = await testWebdavConnection(profile).then(() => "", (error: Error) => error.message);
    assert.ok(message.includes("500"));
    assert.ok(!message.includes("private error details"));
});

test("an account change aborts an in-flight transfer", async () => {
    const operation = new AbortController();
    let transfer: AbortSignal | null | undefined;
    globalThis.fetch = ((_url, init) => {
        transfer = init?.signal;
        return new Promise((_resolve, reject) => transfer?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
    }) as typeof fetch;

    const pending = downloadWebdavFile(profile, "manifest.json", operation.signal);
    operation.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(transfer?.aborted, true);
});

test("only a confirmed remote size can skip an upload", async () => {
    for (const [status, size, matches] of [
        [200, "8", true],
        [200, "7", false],
        [200, "", false],
        [404, "", false],
        [405, "", false],
        [501, "", false],
    ] as const) {
        globalThis.fetch = (async (_url, init) => {
            assert.equal(init?.method, "HEAD");
            return new Response(null, { status, headers: size ? { "Content-Length": size } : {} });
        }) as typeof fetch;
        assert.equal(await webdavFileHasSize(profile, "file.bin", 8), matches);
    }
    globalThis.fetch = (async () => new Response(null, { status: 401 })) as typeof fetch;
    await assert.rejects(webdavFileHasSize(profile, "file.bin", 8));
});

test("saving and forgetting a connection affects only that canvas account and keeps passwords out of storage", () => {
    rememberWebdavProfile(1, profile);
    assert.ok(![...values.values()].join("").includes(profile.password));
    assert.deepEqual(readWebdavProfile(1), { ...profile, password: "" });
    assert.equal(readWebdavProfile(2).url, "");
    rememberWebdavProfile(2, { ...profile, url: "https://other.example.test/webdav/" });
    forgetWebdavProfile(1);
    assert.equal(readWebdavProfile(1).url, "");
    assert.equal(readWebdavProfile(2).url, "https://other.example.test/webdav/");
});
