import localforage from "localforage";
import { nanoid } from "nanoid";

import { registerMediaAsset } from "@workbench/stores/use-asset-store";
import { imageBlobDimensions, readImageBlob } from "@workbench/services/image-storage";
import { getAppDatabase } from "@workbench/utils/indexed-db";
import { fetchCanvasImageResult, uploadCanvasAsset } from "./catalog";
import { registerCiyuanSessionReset } from "./session";

// 一笔付费生图对应一个稳定的 requestId：请求发出前写入 IndexedDB，
// 服务端按同一 requestId 留存生成结果，页面刷新后可直接取回而不重复扣费。

const ATTEMPT_STORE_NAME = "canvas_image_attempts";
export const ATTEMPT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const ATTEMPT_DROP_AFTER_MS = 10 * 60 * 1000;

const attemptStores = new Map<string, LocalForage>();
let localSessionEpoch = 0;
let inflightResume: { epoch: number; promise: Promise<number> } | null = null;

function getAttemptStore() {
    const dbName = getAppDatabase();
    let store = attemptStores.get(dbName);
    if (!store) {
        store = localforage.createInstance({ name: dbName, storeName: ATTEMPT_STORE_NAME, driver: localforage.INDEXEDDB });
        attemptStores.set(dbName, store);
    }
    return store;
}

registerCiyuanSessionReset(() => {
    localSessionEpoch += 1;
});

export function getCanvasLocalSessionEpoch() {
    return localSessionEpoch;
}

export function bumpCanvasLocalSessionEpoch() {
    localSessionEpoch += 1;
    return localSessionEpoch;
}

export type ImageAttempt = {
    id: string;
    createdAt: number;
    owner: "workbench" | "auto";
};

/** workbench 由创作页日志接管重放恢复；auto 由本模块恢复到「我的资产」。 */
export async function beginImageAttempt(owner: ImageAttempt["owner"] = "auto"): Promise<ImageAttempt> {
    const attempt: ImageAttempt = { id: `img_${nanoid(20)}`, createdAt: Date.now(), owner };
    await getAttemptStore().setItem(attempt.id, attempt).catch(() => undefined);
    return attempt;
}

export async function finishImageAttempt(id: string): Promise<void> {
    await getAttemptStore().removeItem(id).catch(() => undefined);
}

/** 短暂等待服务端将本次请求的产物落库，返回站内可访问 URL 列表。 */
export async function resolveAttemptAssets(requestId: string, count: number): Promise<string[]> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
        const result = await fetchCanvasImageResult(requestId).catch(() => null);
        if (result?.status === "completed" && result.assets.length) {
            return result.assets.slice(0, count).map((asset) => new URL(asset.url, window.location.origin).toString());
        }
        await delay(350);
    }
    return [];
}

/** 恢复刷新或关闭页面期间中断的 auto 图片请求到「我的资产」，返回成功恢复的张数。 */
export async function resumeImageAttempts(): Promise<number> {
    const epoch = localSessionEpoch;
    if (inflightResume && inflightResume.epoch === epoch) {
        return inflightResume.promise;
    }
    const task = runResumeImageAttempts(epoch).finally(() => {
        if (inflightResume?.promise === task) inflightResume = null;
    });
    inflightResume = { epoch, promise: task };
    return task;
}

async function runResumeImageAttempts(epoch: number): Promise<number> {
    const store = getAttemptStore();
    const attempts: ImageAttempt[] = [];
    await store.iterate<ImageAttempt, void>((value) => {
        if (value?.id) attempts.push(value);
    }).catch(() => undefined);
    let recovered = 0;
    for (const attempt of attempts) {
        if (epoch !== localSessionEpoch) return 0;
        if (attempt.owner === "workbench") continue;
        const age = Date.now() - attempt.createdAt;
        if (age > ATTEMPT_MAX_AGE_MS) {
            await finishImageAttempt(attempt.id);
            continue;
        }
        const result = await fetchCanvasImageResult(attempt.id).catch(() => null);
        if (epoch !== localSessionEpoch) return 0;
        if (!result) {
            if (age > ATTEMPT_DROP_AFTER_MS) await finishImageAttempt(attempt.id);
            continue;
        }
        if (result.status !== "completed") {
            if (result.status === "failed") await finishImageAttempt(attempt.id);
            continue;
        }
        for (const asset of result.assets) {
            const url = new URL(asset.url, window.location.origin).toString();
            try {
                const blob = await readImageBlob(undefined, url);
                if (epoch !== localSessionEpoch) return 0;
                const { width, height } = await imageBlobDimensions(blob).catch(() => ({ width: 0, height: 0 }));
                if (epoch !== localSessionEpoch) return 0;
                await registerMediaAsset({
                    kind: "image",
                    url,
                    width,
                    height,
                    bytes: blob.size,
                    mimeType: blob.type.startsWith("image/") ? blob.type : "image/png",
                    title: `恢复的生成结果 ${asset.name.slice(0, 6)}`,
                    source: "画布恢复",
                    metadata: { source: "image-attempt", requestId: attempt.id, serverUrl: url },
                });
                recovered += 1;
            } catch {
                continue;
            }
        }
        await finishImageAttempt(attempt.id);
    }
    return recovered;
}

export async function clearImageAttempts(): Promise<void> {
    await getAttemptStore().clear().catch(() => undefined);
}

/** 将生成的媒体字节镜像上传到服务端 `/canvas-assets/`，失败返回 null。 */
export async function mirrorGeneratedMedia(blob: Blob, name: string, signal?: AbortSignal): Promise<string | null> {
    try {
        return await uploadCanvasAsset(blob, name, signal, "generated");
    } catch {
        return null;
    }
}

function delay(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
