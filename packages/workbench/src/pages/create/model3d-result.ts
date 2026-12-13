import type { StoredOutputModel3D } from "@infinite-canvas/shared/sync-records";
import type { Model3DLog } from "@workbench/services/create/logs";
import { storedAssetFromUrl } from "@workbench/lib/media-source";
import { uploadMediaFile } from "@workbench/services/file-storage";
import { updateGenerationRecord } from "@workbench/services/generation-records";

/** 先把 3D 模型原件写入存储（同源直链或 IndexedDB），再由调用方更新记录。 */
export async function prepareModel3DResult(id: string, result: Blob | string): Promise<StoredOutputModel3D> {
    if (typeof result === "string" && !storedAssetFromUrl(result)) {
        return { id, url: result, bytes: 0, mimeType: "model/gltf-binary", width: 0, height: 0, durationMs: 0 };
    }
    const file = await uploadMediaFile(result, "model3d");
    return {
        id,
        storageKey: file.storageKey,
        bytes: file.bytes,
        mimeType: file.mimeType === "application/octet-stream" ? "model/gltf-binary" : file.mimeType,
        width: 0,
        height: 0,
        durationMs: 0,
    };
}

export function saveModel3DChange(
    id: string,
    generationId: string,
    durationMs: number,
    change: { status: "failed"; error: string } | { status: "success"; model3d: StoredOutputModel3D },
) {
    return updateGenerationRecord<Model3DLog>("model3d", id, generationId, (row) =>
        change.status === "failed"
            ? { ...row, status: "failed", error: change.error, durationMs, taskId: undefined }
            : { ...row, status: "success", model3d: change.model3d, durationMs, taskId: undefined },
    );
}
