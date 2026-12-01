export type WebdavProfile = {
    url: string;
    username: string;
    password: string;
    directory: string;
    lastSyncedAt: string;
};

export const WEBDAV_MANIFEST_FILE_NAME = "manifest.json";
export const WEBDAV_REQUEST_TIMEOUT_MS = 120_000;

const directories = new WeakMap<WebdavProfile, Map<string, Promise<void>>>();

const errorMessages = {
    urlRequired: "请先填写 WebDAV 地址",
    invalidUrl: "请填写完整的 HTTPS WebDAV 地址。用户名和密码请单独填写。",
    invalidDirectory: "请填写相对目录，使用斜杠分隔文件夹名称。",
    requestTimeout: "WebDAV 请求超时，请检查网络或远端服务状态",
    connectionFailed: "无法连接 WebDAV，请检查地址、HTTPS 证书、CORS 或网络状态",
    authenticationFailed: "WebDAV 认证失败，请检查用户名、密码或应用密码",
    pathMissing: "WebDAV 路径不存在，请检查地址和远程目录",
    testFailed: "WebDAV 连接测试失败",
    directoryFailed: "创建 WebDAV 远程目录失败",
    downloadFailed: "读取 WebDAV 同步文件失败",
    emptyUpload: "上传文件为空，已取消上传",
    uploadFailed: "上传 WebDAV 同步文件失败",
} as const;

type WebdavErrorKey = keyof typeof errorMessages;

function webdavError(key: WebdavErrorKey) {
    return errorMessages[key];
}

function baseUrl(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) throw new Error(webdavError("urlRequired"));
    if (trimmed.includes("\\")) throw new Error(webdavError("invalidUrl"));
    let url: URL;
    try {
        url = new URL(trimmed);
    } catch {
        throw new Error(webdavError("invalidUrl"));
    }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
        throw new Error(webdavError("invalidUrl"));
    }
    url.pathname = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
    return url;
}

function pathParts(path: string) {
    const trimmed = path.trim();
    if (trimmed.includes("\\")) throw new Error(webdavError("invalidDirectory"));
    const parts = trimmed.split("/").filter(Boolean);
    if (parts.some((part) => part === "." || part === "..")) {
        throw new Error(webdavError("invalidDirectory"));
    }
    return parts;
}

function endpoint(config: WebdavProfile, parts: string[], collection: boolean) {
    const url = baseUrl(config.url);
    const encoded = parts.map((part) => encodeURIComponent(part)).join("/");
    url.pathname = `${url.pathname}${encoded}${collection && encoded ? "/" : ""}`;
    return url.href;
}

async function request<T>(
    config: WebdavProfile,
    parts: string[],
    collection: boolean,
    options: RequestInit,
    read: (response: Response) => T | Promise<T>,
) {
    const url = endpoint(config, parts, collection);
    const headers = new Headers(options.headers);
    if (config.username || config.password) {
        const bytes = new TextEncoder().encode(`${config.username}:${config.password}`);
        headers.set("Authorization", `Basic ${btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))}`);
    }
    const signal = options.signal;
    signal?.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, WEBDAV_REQUEST_TIMEOUT_MS);
    try {
        const response = await fetch(url, {
            ...options,
            headers,
            credentials: "omit",
            mode: "cors",
            redirect: "error",
            referrerPolicy: "no-referrer",
            cache: "no-store",
            signal: controller.signal,
        });
        return await read(response);
    } catch (error) {
        signal?.throwIfAborted();
        if (controller.signal.aborted) throw new Error(webdavError("requestTimeout"));
        if (error instanceof TypeError) throw new Error(webdavError("connectionFailed"));
        throw error;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
    }
}

function checkResponse(response: Response, fallback: WebdavErrorKey) {
    if (response.ok) return;
    if (response.status === 401 || response.status === 403) throw new Error(webdavError("authenticationFailed"));
    if (response.status === 404) throw new Error(webdavError("pathMissing"));
    throw new Error(`${webdavError(fallback)}：${response.status}`);
}

function checkCollection(config: WebdavProfile, parts: string[], signal?: AbortSignal) {
    return request(config, parts, true, { method: "PROPFIND", headers: { Depth: "0" }, signal }, (response) =>
        checkResponse(response, "testFailed"),
    );
}

export async function testWebdavConnection(config: WebdavProfile, signal?: AbortSignal) {
    pathParts(config.directory);
    await checkCollection(config, [], signal);
}

async function createCollection(config: WebdavProfile, parts: string[], signal?: AbortSignal) {
    const exists = await request(config, parts, true, { method: "MKCOL", signal }, (response) => {
        if (response.status === 405 || response.status === 423) return true;
        checkResponse(response, "directoryFailed");
        return false;
    });
    if (exists) await checkCollection(config, parts, signal);
}

async function ensureCollections(config: WebdavProfile, parts: string[], signal?: AbortSignal) {
    let cache = directories.get(config);
    if (!cache) directories.set(config, (cache = new Map()));
    for (let count = 1; count <= parts.length; count++) {
        const parent = parts.slice(0, count);
        const key = parent.join("/");
        let created = cache.get(key);
        if (!created) {
            created = createCollection(config, parent, signal);
            cache.set(key, created);
        }
        try {
            await created;
        } catch (error) {
            cache.delete(key);
            throw error;
        }
    }
}

export function downloadWebdavFile(config: WebdavProfile, path: string, signal?: AbortSignal) {
    const parts = [...pathParts(config.directory), ...pathParts(path)];
    return request(config, parts, false, { method: "GET", signal }, (response) => {
        if (response.status === 404) return null;
        checkResponse(response, "downloadFailed");
        return response.blob();
    });
}

export function webdavFileHasSize(config: WebdavProfile, path: string, bytes: number, signal?: AbortSignal) {
    const parts = [...pathParts(config.directory), ...pathParts(path)];
    return request(config, parts, false, { method: "HEAD", signal }, (response) => {
        if ([404, 405, 501].includes(response.status)) return false;
        checkResponse(response, "downloadFailed");
        const length = response.headers.get("Content-Length");
        return response.status === 200 && length !== null && Number(length) === bytes;
    });
}

export async function uploadWebdavFile(
    config: WebdavProfile,
    path: string,
    file: Blob,
    contentType = "application/octet-stream",
    signal?: AbortSignal,
) {
    if (!file.size) throw new Error(webdavError("emptyUpload"));
    const parts = [...pathParts(config.directory), ...pathParts(path)];
    await ensureCollections(config, parts.slice(0, -1), signal);
    return request(
        config,
        parts,
        false,
        { method: "PUT", headers: { "Content-Type": contentType }, body: file, signal },
        (response) => checkResponse(response, "uploadFailed"),
    );
}
