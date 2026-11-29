import localforage from "localforage";
import { nanoid } from "nanoid";

import { withLocalProxy } from "@/stores/use-config-store";

export type UploadedFile = { url: string; storageKey: string; bytes: number; mimeType: string; width?: number; height?: number; durationMs?: number; serverUrl?: string };

const store = localforage.createInstance({ name: "infinite-canvas", storeName: "media_files" });
const objectUrls = new Map<string, string>();
let mediaSessionEpoch = 0;

export function getMediaStorageEpoch() {
    return mediaSessionEpoch;
}

export function resetMediaStorageSession() {
    mediaSessionEpoch += 1;
    for (const url of objectUrls.values()) {
        URL.revokeObjectURL(url);
    }
    objectUrls.clear();
}

export async function uploadMediaFile(input: string | Blob, prefix = "file", options?: { signal?: AbortSignal }): Promise<UploadedFile> {
    const epoch = mediaSessionEpoch;
    options?.signal?.throwIfAborted();
    const blob = typeof input === "string" ? await (await fetch(withLocalProxy(input), { signal: options?.signal })).blob() : input;
    options?.signal?.throwIfAborted();
    if (epoch !== mediaSessionEpoch) throw new DOMException("Session changed", "AbortError");
    const storageKey = `${prefix}:${nanoid()}`;
    await store.setItem(storageKey, blob);
    if (options?.signal?.aborted || epoch !== mediaSessionEpoch) {
        if (epoch === mediaSessionEpoch) await store.removeItem(storageKey).catch(() => undefined);
        throw new DOMException("Session changed", "AbortError");
    }
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    const meta = blob.type.startsWith("video/") ? await readVideoMeta(url) : blob.type.startsWith("audio/") ? await readAudioMeta(url) : {};
    if (options?.signal?.aborted || epoch !== mediaSessionEpoch) {
        URL.revokeObjectURL(url);
        objectUrls.delete(storageKey);
        if (epoch === mediaSessionEpoch) await store.removeItem(storageKey).catch(() => undefined);
        throw new DOMException("Session changed", "AbortError");
    }
    return { url, storageKey, bytes: blob.size, mimeType: blob.type || "application/octet-stream", ...meta };
}

export async function resolveMediaUrl(storageKey?: string, fallback = "") {
    if (!storageKey) return fallback;
    const cached = objectUrls.get(storageKey);
    if (cached) return cached;
    const epoch = mediaSessionEpoch;
    const blob = await store.getItem<Blob>(storageKey);
    if (!blob || epoch !== mediaSessionEpoch) return fallback;
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    return url;
}

export async function getMediaBlob(storageKey: string) {
    return store.getItem<Blob>(storageKey);
}

export async function setMediaBlob(storageKey: string, blob: Blob) {
    const epoch = mediaSessionEpoch;
    await store.setItem(storageKey, blob);
    if (epoch !== mediaSessionEpoch) throw new DOMException("Session changed", "AbortError");
    const previous = objectUrls.get(storageKey);
    if (previous) URL.revokeObjectURL(previous);
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    return url;
}

export async function deleteStoredMedia(keys: Iterable<string>) {
    await Promise.all(
        Array.from(new Set(keys)).map(async (key) => {
            const url = objectUrls.get(key);
            if (url) URL.revokeObjectURL(url);
            objectUrls.delete(key);
            await store.removeItem(key);
        }),
    );
}

export async function cleanupUnusedMedia(usedData: unknown) {
    const usedKeys = collectMediaStorageKeys(usedData);
    const unused: string[] = [];
    await store.iterate((_value, key) => {
        if (!usedKeys.has(key)) unused.push(key);
    });
    await Promise.all(unused.map((key) => store.removeItem(key)));
}

export function collectMediaStorageKeys(value: unknown, keys = new Set<string>()) {
    if (!value || typeof value !== "object") return keys;
    if ("storageKey" in value && typeof value.storageKey === "string" && value.storageKey.includes(":")) keys.add(value.storageKey);
    Object.values(value).forEach((item) => (Array.isArray(item) ? item.forEach((child) => collectMediaStorageKeys(child, keys)) : collectMediaStorageKeys(item, keys)));
    return keys;
}

function readVideoMeta(url: string) {
    return new Promise<{ width: number; height: number; durationMs?: number }>((resolve) => {
        const video = document.createElement("video");
        let settled = false;
        const done = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            resolve({ width: video.videoWidth || 1280, height: video.videoHeight || 720, durationMs: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : undefined });
        };
        // Background tabs may defer media metadata indefinitely; never let the
        // completion chain wait on it.
        const timer = window.setTimeout(done, 5000);
        video.onloadedmetadata = done;
        video.onerror = done;
        video.src = url;
    });
}

function readAudioMeta(url: string) {
    return new Promise<{ durationMs?: number }>((resolve) => {
        const audio = document.createElement("audio");
        const done = () => resolve({ durationMs: Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : undefined });
        audio.onloadedmetadata = done;
        audio.onerror = done;
        audio.src = url;
    });
}
