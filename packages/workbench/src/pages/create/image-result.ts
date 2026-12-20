import type { StoredOutputImage } from "@infinite-canvas/shared/sync-records";
import { uploadCanvasAsset } from "@workbench/ciyuan/catalog";
import { imageBlobDimensions, readImageBlob, resolveImageInput, saveImageBlob, saveImageThumbnailIfEnabled } from "@workbench/services/image-storage";

function isCiyuanAssetUrl(value: string) {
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

/** 先保存到本地 IndexedDB（记录以本地 storageKey 为主），再将原图字节镜像上传到服务端 /canvas-assets/。 */
export async function prepareImageResult(id: string, url: string, startedAt: number, signal?: AbortSignal): Promise<StoredOutputImage> {
    const source = await resolveImageInput(url, { signal });
    if ("external" in source) {
        const { url: dataUrl, ...meta } = source.external;
        return { ...meta, dataUrl, id, durationMs: performance.now() - startedAt };
    }
    const file = "blob" in source ? source.blob : await readImageBlob(source.storageKey, source.url, { signal });
    const { width, height } = await imageBlobDimensions(file, signal).catch(() => ({ width: 0, height: 0 }));
    const mimeType = file.type.startsWith("image/") ? file.type : "";
    const meta = { id, width, height, bytes: file.size, mimeType, durationMs: performance.now() - startedAt };
    let storageKey: string;
    if ("storageKey" in source) {
        storageKey = source.storageKey;
        await saveImageThumbnailIfEnabled(storageKey, file);
    } else {
        storageKey = await saveImageBlob(file);
    }

    if (!isCiyuanAssetUrl(url)) {
        try {
            await uploadCanvasAsset(file, imageFileName(mimeType), signal, "generated");
        } catch (error) {
            if (signal?.aborted) throw error;
        }
    }

    return { ...meta, storageKey };
}
