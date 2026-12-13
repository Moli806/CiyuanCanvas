export class CiyuanUnauthorizedError extends Error {
    constructor() {
        super("登录已失效，请重新登录");
        this.name = "CiyuanUnauthorizedError";
    }
}

export type CiyuanTokenSnapshot = {
    accessToken: string;
    expiresAt: number;
    userId?: number;
};

let sessionAccessToken: { value: string; expiresAt: number } | null = null;
let inflightRefresh: Promise<string> | null = null;
let sessionVersion = 0;
let sessionUserId: number | null = null;
const sessionResetHooks = new Set<() => void>();

export function registerCiyuanSessionReset(hook: () => void) {
    sessionResetHooks.add(hook);
    return () => {
        sessionResetHooks.delete(hook);
    };
}

export function resetCiyuanSession() {
    sessionVersion += 1;
    sessionUserId = null;
    sessionAccessToken = null;
    inflightRefresh = null;
    for (const hook of sessionResetHooks) hook();
}

export function getCiyuanSessionVersion() {
    return sessionVersion;
}

export function getCiyuanSessionUserId() {
    return sessionUserId;
}

function unwrapJsonMessage(text: string): string {
    const trimmed = text.trim();
    if (trimmed.startsWith("{")) {
        try {
            const nested = readApiMessage(JSON.parse(trimmed));
            if (nested) return nested;
        } catch {
            // 非 JSON 字符串原样返回。
        }
    }
    return trimmed;
}

export function readApiMessage(payload: unknown): string {
    if (!payload) return "";
    if (typeof payload === "string") return unwrapJsonMessage(payload);
    if (typeof payload !== "object") return "";
    const record = payload as { msg?: unknown; message?: unknown; error?: unknown; detail?: unknown };
    if (typeof record.msg === "string" && record.msg) return unwrapJsonMessage(record.msg);
    if (typeof record.message === "string" && record.message) return unwrapJsonMessage(record.message);
    if (typeof record.error === "string" && record.error) return unwrapJsonMessage(record.error);
    if (record.error && typeof record.error === "object") {
        const message = (record.error as { message?: unknown }).message;
        if (typeof message === "string" && message) return unwrapJsonMessage(message);
    }
    if (typeof record.detail === "string" && record.detail) return unwrapJsonMessage(record.detail);
    return "";
}

function hasUnsafeUrlInput(value: string): boolean {
    return /[\\\x00-\x1f\x7f]/.test(value) || /^\s/.test(value);
}

/** 仅允许合法的 http/https 或相对路径，且严格判断同源；不带凭证给外部域名。 */
export function resolveCiyuanRequestTarget(url: string): { href: string; sameOrigin: boolean } {
    if (!url || hasUnsafeUrlInput(url)) {
        throw new Error("Invalid request URL");
    }
    const hasWindowOrigin = typeof window !== "undefined" && Boolean(window.location?.origin);
    const baseOrigin = hasWindowOrigin ? window.location.origin : "https://ciyuan.local";
    let parsed: URL;
    try {
        parsed = new URL(url, baseOrigin);
    } catch {
        throw new Error("Invalid request URL");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Invalid request URL");
    }
    const sameOrigin = hasWindowOrigin
        ? parsed.origin === baseOrigin
        : parsed.origin === baseOrigin && !/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(url.trim());
    return { href: parsed.href, sameOrigin };
}

export function isSameOriginUrl(url: string): boolean {
    try {
        return resolveCiyuanRequestTarget(url).sameOrigin;
    } catch {
        return false;
    }
}

async function refreshSessionAccessToken(): Promise<string> {
    const version = sessionVersion;
    const response = await fetch("/api/user/auth/refresh", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
    });
    const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { access_token?: string; access_expires_at?: number; user?: { id: number } };
    } | null;
    if (version !== sessionVersion) throw new DOMException("Session changed", "AbortError");
    if (response.status === 401 || response.status === 403) {
        sessionAccessToken = null;
        throw new CiyuanUnauthorizedError();
    }
    if (response.status === 429) {
        const retryAfter = response.headers.get("Retry-After");
        throw new Error(retryAfter ? `登录状态刷新过于频繁，请 ${retryAfter} 秒后重试` : "登录状态刷新过于频繁，请稍后再试");
    }
    if (!response.ok || !payload?.success || !payload.data?.access_token) {
        sessionAccessToken = null;
        throw new Error(readApiMessage(payload) || "刷新登录状态失败");
    }
    const userId = payload.data.user?.id;
    if (userId !== undefined) {
        if (sessionUserId !== null && sessionUserId !== userId) {
            sessionAccessToken = null;
            throw new CiyuanUnauthorizedError();
        }
        sessionUserId = userId;
    }
    sessionAccessToken = {
        value: payload.data.access_token,
        expiresAt: payload.data.access_expires_at ?? 0,
    };
    return payload.data.access_token;
}

function refreshSessionOnce(): Promise<string> {
    if (!inflightRefresh) {
        const version = sessionVersion;
        inflightRefresh = refreshSessionAccessToken().finally(() => {
            if (version === sessionVersion) inflightRefresh = null;
        });
    }
    return inflightRefresh;
}

export async function getSessionAccessToken(force = false): Promise<string> {
    if (!force && sessionAccessToken) {
        const freshUntil = Math.floor(Date.now() / 1000) + 30;
        if (!sessionAccessToken.expiresAt || sessionAccessToken.expiresAt > freshUntil) return sessionAccessToken.value;
    }
    return refreshSessionOnce();
}

export async function sessionRequest(path: string, init: RequestInit = {}): Promise<Response> {
    const { href, sameOrigin } = resolveCiyuanRequestTarget(path);
    const version = sessionVersion;
    const token = sameOrigin ? await getSessionAccessToken() : "";
    if (version !== sessionVersion) throw new DOMException("Session changed", "AbortError");
    init.signal?.throwIfAborted();
    const headers = new Headers(init.headers);
    if (sameOrigin && token) headers.set("Authorization", `Bearer ${token}`);
    const requestTarget = typeof window !== "undefined" && window.location?.origin ? href : path;
    const response = await fetch(requestTarget, { ...init, headers, credentials: sameOrigin ? "include" : "omit" });
    if (version !== sessionVersion) throw new DOMException("Session changed", "AbortError");
    if (!sameOrigin || response.status !== 401) return response;

    sessionAccessToken = null;
    const retryToken = await getSessionAccessToken(true);
    if (version !== sessionVersion) throw new DOMException("Session changed", "AbortError");
    init.signal?.throwIfAborted();
    const retryHeaders = new Headers(init.headers);
    retryHeaders.set("Authorization", `Bearer ${retryToken}`);
    return fetch(requestTarget, { ...init, headers: retryHeaders, credentials: "include" });
}

export function ciyuanSessionFetch(path: string, init: RequestInit = {}) {
    return sessionRequest(path, init);
}

/** 提前探测当前会话及 userId，供启动时按用户隔离 IndexedDB。 */
export async function probeCiyuanSessionUserId(): Promise<number | null> {
    try {
        await getSessionAccessToken();
        return sessionUserId;
    } catch {
        return sessionUserId;
    }
}
