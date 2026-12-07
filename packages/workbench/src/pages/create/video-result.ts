import type { StoredOutputVideo, WorkbenchVideoTask } from "@infinite-canvas/shared/sync-records";
import { CANVAS_VIDEO_MIRROR_MAX_BYTES } from "@workbench/ciyuan/asset-mirror";
import { uploadCanvasAsset } from "@workbench/ciyuan/catalog";
import { resolveGeneratedVideo } from "@workbench/services/api/video";
import type { VideoGenerationResult } from "@workbench/services/api/models/types";
import { readMediaBlob, uploadMediaFile } from "@workbench/services/file-storage";
import { updateGenerationRecord } from "@workbench/services/generation-records";
import type { VideoLog } from "@workbench/services/create/logs";

export type VideoChange = { status: "submitted"; task: WorkbenchVideoTask } | { status: "waiting"; error: string } | { status: "failed"; error: string } | { status: "success"; video: StoredOutputVideo };
export type VideoDelivery = { id: string; generationId: string; durationMs: number; change: VideoChange };

function videoFileName(mimeType?: string) {
    const ext = (mimeType || "").split(";")[0].split("/")[1]?.trim().toLowerCase();
    if (ext === "webm") return "generated.webm";
    if (ext === "quicktime") return "generated.mov";
    return "generated.mp4";
}

/** 优先保留可流式直出的同源产物地址；仅在回退整包 Blob 时写入本地并在后台静默镜像（<=50MB）。 */
export async function prepareVideoResult(id: string, result: VideoGenerationResult, createdAt: number): Promise<StoredOutputVideo> {
    const source = await resolveGeneratedVideo(result);
    if ("external" in source) {
        return {
            id,
            url: source.external.url,
            bytes: source.external.bytes || 0,
            mimeType: source.external.mimeType || result.mimeType || "video/mp4",
            width: source.external.width || 1280,
            height: source.external.height || 720,
            durationMs: source.external.durationMs || Math.max(0, Date.now() - createdAt),
        };
    }
    const blob = typeof source.input === "string" ? await readMediaBlob(undefined, source.input) : source.input;
    const file = await uploadMediaFile(blob, "video");
    const mimeType = file.mimeType || blob.type || result.mimeType || "video/mp4";
    if (blob.size <= CANVAS_VIDEO_MIRROR_MAX_BYTES) {
        void uploadCanvasAsset(blob, videoFileName(mimeType), undefined, "generated").catch(() => null);
    }
    return {
        id,
        storageKey: file.storageKey,
        bytes: file.bytes,
        mimeType: file.mimeType,
        width: file.width || 1280,
        height: file.height || 720,
        durationMs: Date.now() - createdAt,
    };
}

/** 记录已被删除或不属于这次生成时返回 false。 */
export function saveVideoChange({ id, generationId, durationMs, change }: VideoDelivery) {
    return updateGenerationRecord<VideoLog>("video", id, generationId, (row) => {
        if (change.status === "submitted") return { ...row, task: change.task };
        if (change.status === "waiting") return { ...row, error: change.error, durationMs };
        const { task, error, ...history } = row;
        return change.status === "failed" ? { ...history, status: "failed", error: change.error, durationMs } : { ...history, status: "success", video: change.video, durationMs };
    });
}
