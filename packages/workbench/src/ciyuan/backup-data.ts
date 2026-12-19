import type { CanvasProject } from "@workbench/stores/canvas/use-canvas-store";
import type { Asset } from "@workbench/stores/use-asset-store";
import { encodeGroupModel, modelOptionName } from "@workbench/stores/use-config-store";

type Row = Record<string, unknown>;
export type BackupLog = Row & { id: string; createdAt: number };
export type BackupData = {
    projects: CanvasProject[];
    assets: Asset[];
    imageLogs: BackupLog[];
    videoLogs: BackupLog[];
    audioLogs: BackupLog[];
    model3dLogs: BackupLog[];
};
export type MediaReference = (url: string, storageKey: string, fallback: string) => string;

function row(value: unknown): Row {
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
}

function text(value: unknown) {
    return typeof value === "string" ? value : "";
}

function list(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

const MAX_COORDINATE = 1_000_000;
const MAX_DIMENSION = 20_000;
const MAX_FONT_SIZE = 400;
const MAX_ITEM_COUNT = 50;
const MAX_LOG_COUNT = 1_000;
const MAX_MEDIA_BYTES = 10 * 1024 * 1024 * 1024;
const MAX_DURATION_MS = 24 * 60 * 60 * 1000;

const POSITIVE_DIMENSION_KEYS = new Set(["width", "height", "naturalWidth", "naturalHeight"]);
const POSITIVE_COUNT_KEYS = new Set(["count", "textCount"]);
const NON_NEGATIVE_LOG_COUNT_KEYS = new Set(["successCount", "failCount", "imageCount"]);

function coordinate(value: unknown) {
    if (typeof value !== "number" || !Number.isFinite(value)) return 0;
    return Math.max(-MAX_COORDINATE, Math.min(MAX_COORDINATE, value));
}

function sanitizeNumericField(key: string, value: number): number | undefined {
    if (!Number.isFinite(value)) return undefined;
    if (POSITIVE_DIMENSION_KEYS.has(key)) {
        if (value <= 0) return undefined;
        return Math.min(MAX_DIMENSION, Math.max(1, value));
    }
    if (key === "fontSize") {
        if (value <= 0) return undefined;
        return Math.min(MAX_FONT_SIZE, Math.max(6, value));
    }
    if (POSITIVE_COUNT_KEYS.has(key)) {
        if (value <= 0) return undefined;
        return Math.min(MAX_ITEM_COUNT, Math.max(1, Math.round(value)));
    }
    if (key === "bytes") {
        if (value < 0) return undefined;
        return Math.min(MAX_MEDIA_BYTES, Math.floor(value));
    }
    if (key === "durationMs") {
        if (value < 0) return undefined;
        return Math.min(MAX_DURATION_MS, value);
    }
    if (NON_NEGATIVE_LOG_COUNT_KEYS.has(key)) {
        if (value < 0) return undefined;
        return Math.min(MAX_LOG_COUNT, Math.floor(value));
    }
    return value >= 0 ? value : undefined;
}

function fields(source: Row, keys: string) {
    const result: Row = {};
    for (const key of keys.split(" ")) {
        const value = source[key];
        if (typeof value === "string" || typeof value === "boolean") {
            result[key] = value;
        } else if (typeof value === "number") {
            const sanitized = sanitizeNumericField(key, value);
            if (sanitized !== undefined) result[key] = sanitized;
        }
    }
    return result;
}

export type ProjectBackupOptions = {
    mode?: "backup" | "restore";
};

/** 对导出的画布、资产与生成记录执行字段白名单与数值钳制清洗，过滤私密或临时字段。 */
export function projectBackupData(
    input: unknown,
    media: MediaReference,
    catalog: ReadonlySet<string>,
    storedKeys?: ReadonlyMap<string, string>,
    options: ProjectBackupOptions = {},
): BackupData {
    const isRestore = options.mode === "restore";
    const model = (value: unknown) => {
        const name = modelOptionName(text(value));
        return name && catalog.has(name) ? encodeGroupModel("ciyuan", name) : "";
    };
    const attachment = (value: unknown, key: string, omitUrlIfStored = false) => {
        const item = row(value);
        const url = media(text(item[key]), text(item.storageKey), text(item.serverUrl) || text(item.url) || text(item.dataUrl));
        const storageKey = storedKeys?.get(url);
        const sanitized = {
            ...fields(item, "id name title type prompt text durationMs naturalWidth naturalHeight bytes mimeType"),
            ...(typeof item.width === "number" && Number.isFinite(item.width) && item.width >= 0 ? { width: Math.min(MAX_DIMENSION, item.width) } : {}),
            ...(typeof item.height === "number" && Number.isFinite(item.height) && item.height >= 0 ? { height: Math.min(MAX_DIMENSION, item.height) } : {}),
            ...(item.status ? { status: item.status === "loading" ? "idle" : text(item.status) } : {}),
            ...(storageKey ? { storageKey } : {}),
            ...(!omitUrlIfStored || !storageKey ? { [key]: url } : {}),
        };
        return sanitized;
    };
    const node = (value: unknown) => {
        const item = row(value);
        const meta = row(item.metadata);
        const kind = text(item.type);
        const builtIn = ["image", "video", "audio", "text", "group"].includes(kind);
        const isMedia = ["image", "video", "audio"].includes(kind);
        const content = isMedia ? media(text(meta.content), text(meta.storageKey), "") : text(meta.content);
        const nodeStorageKey = isMedia ? storedKeys?.get(content) : undefined;
        const refs = list(meta.references)
            .map((entry) => {
                if (typeof entry === "string") {
                    const nextUrl = media(entry, "", "");
                    if (!nextUrl) return null;
                    const key = isRestore ? storedKeys?.get(nextUrl) : undefined;
                    return key && !nextUrl.startsWith("/canvas-assets/") ? { kind: "image" as const, storageKey: key } : { kind: "image" as const, url: nextUrl };
                }
                const obj = row(entry);
                const refKind = obj.kind === "video" || obj.kind === "audio" ? obj.kind : ("image" as const);
                const resolved = media(text(obj.url), text(obj.storageKey), "");
                if (!resolved) return null;
                if (isRestore) {
                    if (resolved.startsWith("/canvas-assets/")) return { kind: refKind, url: resolved };
                    const key = storedKeys?.get(resolved);
                    if (key) return { kind: refKind, storageKey: key };
                }
                return { kind: refKind, url: resolved };
            })
            .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
        const attachments = list(meta.attachments)
            .map((entry) => {
                const obj = row(entry);
                const slot = text(obj.slot);
                const resolved = media("", text(obj.storageKey), "");
                if (!slot || !resolved) return null;
                if (isRestore) {
                    const key = storedKeys?.get(resolved);
                    return key ? { slot, storageKey: key } : null;
                }
                return { slot, storageKey: resolved };
            })
            .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

        const rawWidth = sanitizeNumericField("width", Number(item.width));
        const rawHeight = sanitizeNumericField("height", Number(item.height));

        return {
            ...fields(item, "id title"),
            ...(rawWidth !== undefined ? { width: rawWidth } : isRestore ? { width: 280 } : {}),
            ...(rawHeight !== undefined ? { height: rawHeight } : isRestore ? { height: 160 } : {}),
            type: builtIn ? kind : "text",
            position: { x: coordinate(row(item.position).x), y: coordinate(row(item.position).y) },
            metadata: {
                ...fields(
                    meta,
                    "prompt composerContent fontSize generationMode generationType reasoningEffort size quality background count textCount primaryTextId seconds vquality generateAudio watermark videoMode audioVoice audioFormat audioSpeed audioInstructions naturalWidth naturalHeight freeResize primaryImageId mimeType bytes durationMs groupId mediaKind interactive",
                ),
                model: model(meta.model),
                status: meta.status === "loading" ? "idle" : text(meta.status) || "idle",
                content,
                ...(nodeStorageKey ? { storageKey: nodeStorageKey } : {}),
                images: list(meta.images).map((entry) => {
                    const img = row(entry);
                    const imgUrl = media(text(img.content), text(img.storageKey), "");
                    const imgKey = storedKeys?.get(imgUrl);
                    const nw = sanitizeNumericField("naturalWidth", Number(img.naturalWidth));
                    const nh = sanitizeNumericField("naturalHeight", Number(img.naturalHeight));
                    const nb = sanitizeNumericField("bytes", Number(img.bytes));
                    return {
                        id: text(img.id) || "",
                        status: img.status === "loading" ? "idle" : text(img.status) || "idle",
                        ...(typeof img.errorDetails === "string" ? { errorDetails: img.errorDetails } : {}),
                        content: imgUrl,
                        ...(imgKey ? { storageKey: imgKey } : {}),
                        ...(nw !== undefined ? { naturalWidth: nw } : isRestore ? { naturalWidth: 0 } : {}),
                        ...(nh !== undefined ? { naturalHeight: nh } : isRestore ? { naturalHeight: 0 } : {}),
                        ...(nb !== undefined ? { bytes: nb } : isRestore ? { bytes: 0 } : {}),
                        mimeType: text(img.mimeType),
                    };
                }),
                texts: list(meta.texts).map((entry) => ({
                    ...fields(row(entry), "id content"),
                    status: row(entry).status === "loading" ? "idle" : text(row(entry).status) || "idle",
                })),
                references: refs,
                ...(attachments.length ? { attachments } : {}),
            },
        };
    };
    const project = (value: unknown) => {
        const item = row(value);
        const viewport = row(item.viewport);
        const zoom = coordinate(viewport.k);
        return {
            schemaVersion: 1 as const,
            ...fields(item, "id title createdAt updatedAt showImageInfo backgroundMode"),
            viewport: { x: coordinate(viewport.x), y: coordinate(viewport.y), k: zoom > 0 ? Math.min(20, Math.max(0.05, zoom)) : 1 },
            nodes: list(item.nodes).map(node),
            connections: list(item.connections).map((entry) => fields(row(entry), "id fromNodeId toNodeId")),
        } as CanvasProject;
    };
    const asset = (value: unknown) => {
        const item = row(value);
        const data = row(item.data);
        const kind = text(item.kind);
        const key = kind === "image" ? "dataUrl" : "url";
        const own = text(data[key]);
        const body = kind === "text" ? { content: text(data.content) } : attachment(data, key);
        const cover = text(item.coverUrl);
        return {
            ...fields(item, "id kind title note source folderId createdAt updatedAt"),
            tags: list(item.tags).filter((tag) => typeof tag === "string"),
            coverUrl: cover && cover === own ? text(row(body)[key]) : media(cover, "", ""),
            metadata: fields(row(item.metadata), "prompt"),
            data: body,
        } as unknown as Asset;
    };
    const log = (value: unknown) => {
        const item = row(value);
        const config = row(item.config);
        const rawRefs = list(item.references).map((entry) => attachment(entry, "dataUrl", isRestore));
        const rawImages = list(item.images).map((entry) => attachment(entry, "dataUrl", isRestore));
        const rawVideo = item.video ? attachment(item.video, "url", isRestore) : undefined;
        const rawAudio = item.audio ? attachment(item.audio, "url", isRestore) : undefined;
        const rawModel3D = item.model3d ? attachment(item.model3d, "url", isRestore) : undefined;
        return {
            id: text(item.id),
            createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt) && item.createdAt >= 0 ? Math.floor(item.createdAt) : 0,
            ...fields(item, "title prompt time durationMs successCount failCount imageCount size quality resolution seconds"),
            ...(Array.isArray(item.views) ? { views: item.views.filter((view): view is string => typeof view === "string").slice(0, 6) } : {}),
            model: model(item.model),
            config: {
                ...fields(config, "quality size count vquality videoSeconds videoGenerateAudio videoWatermark videoMode audioVoice audioFormat audioSpeed model3dQuality model3dSmoothness model3dTexture model3dFormat"),
                model: model(config.model),
                imageModel: model(config.imageModel),
                videoModel: model(config.videoModel),
                audioModel: model(config.audioModel),
                model3dModel: model(config.model3dModel),
            },
            status: item.status === "success" || (!item.status && (list(item.images).length || item.video || item.audio || item.model3d)) ? "success" : "failed",
            references: rawRefs,
            images: rawImages,
            ...(rawVideo ? { video: rawVideo } : {}),
            ...(rawAudio ? { audio: rawAudio } : {}),
            ...(rawModel3D ? { model3d: rawModel3D } : {}),
        };
    };
    const data = row(input);
    const completedLogs = (values: unknown) =>
        list(values)
            .filter((value) => !["pending", "interrupted"].includes(text(row(value).status)))
            .map(log);
    return {
        projects: list(data.projects).map(project),
        assets: list(data.assets)
            .filter((value) => ["text", "image", "video", "audio"].includes(text(row(value).kind)))
            .map(asset),
        imageLogs: completedLogs(data.imageLogs),
        videoLogs: completedLogs(data.videoLogs),
        audioLogs: completedLogs(data.audioLogs),
        model3dLogs: completedLogs(data.model3dLogs),
    };
}
