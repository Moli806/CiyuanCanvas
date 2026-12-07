import { uploadCanvasAsset } from "./catalog";

export const CANVAS_VIDEO_MIRROR_MAX_BYTES = 50 * 1024 * 1024;

export function isCiyuanAssetUrl(value: string) {
    if (typeof window === "undefined" || !value) return false;
    try {
        const parsed = new URL(value, window.location.origin);
        return parsed.origin === window.location.origin && parsed.pathname.startsWith("/canvas-assets/");
    } catch {
        return false;
    }
}

function imageFileName(mimeType?: string) {
    const ext = (mimeType || "").split(";")[0].split("/")[1]?.trim().toLowerCase();
    if (ext === "jpeg" || ext === "jpg") return "generated.jpg";
    if (ext === "webp") return "generated.webp";
    if (ext === "gif") return "generated.gif";
    return "generated.png";
}

function videoFileName(mimeType?: string) {
    const ext = (mimeType || "").split(";")[0].split("/")[1]?.trim().toLowerCase();
    if (ext === "webm") return "generated.webm";
    if (ext === "quicktime") return "generated.mov";
    return "generated.mp4";
}

function audioFileName(mimeType?: string) {
    const ext = (mimeType || "").split(";")[0].split("/")[1]?.trim().toLowerCase();
    if (ext === "wav" || ext === "x-wav") return "generated.wav";
    if (ext === "ogg") return "generated.ogg";
    if (ext === "flac") return "generated.flac";
    return "generated.mp3";
}

function fileNameForKind(kind: "image" | "video" | "audio", mimeType?: string) {
    if (kind === "image") return imageFileName(mimeType);
    if (kind === "video") return videoFileName(mimeType);
    return audioFileName(mimeType);
}

/** 将画布生成产物镜像上传到同源 `/canvas-assets/`，失败时静默返回 `undefined`（除非被中止）。 */
export async function mirrorToCanvasAssets(input: string | Blob, kind: "image" | "video" | "audio", signal?: AbortSignal): Promise<string | undefined> {
    if (typeof input === "string") return isCiyuanAssetUrl(input) ? input : undefined;
    if (kind === "video" && input.size > CANVAS_VIDEO_MIRROR_MAX_BYTES) return undefined;
    try {
        return await uploadCanvasAsset(input, fileNameForKind(kind, input.type), signal, "generated");
    } catch (error) {
        if (signal?.aborted) throw error;
        return undefined;
    }
}
