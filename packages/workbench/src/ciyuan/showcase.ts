import { nanoid } from "nanoid";
import { canvasDocumentSchema } from "@infinite-canvas/shared/canvas/schema/canvas";
import type { CanvasProject } from "@workbench/stores/canvas/use-canvas-store";

const SHOWCASE_CANVAS_HANDOFF_STORAGE_KEY = "ciyuan-canvas-handoff";
const HANDOFF_TTL_MS = 30 * 60 * 1000;

export type CiyuanShowcaseCategory = "video" | "image" | "audio" | "html" | "software";

export type CiyuanShowcaseTab = "featured" | "video" | "image";

export type CiyuanShowcaseItem = {
    id: number;
    title: string;
    category: CiyuanShowcaseCategory;
    model_name: string;
    model_icon?: string;
    description: string;
    asset_url?: string;
    external_url?: string;
    cover_url?: string;
    file_bytes: number;
    featured: boolean;
    sort_order?: number;
    has_html: boolean;
    has_canvas_template?: boolean;
    created_at: number;
};

type StorageLike = Pick<Storage, "getItem" | "setItem">;

const SHOWCASE_CACHE_TTL_MS = 5 * 60 * 1000;
const HANDOFF_MAX_ENTRIES = 12;

let cachedItems: CiyuanShowcaseItem[] | null = null;
let cachedAt = 0;
let pendingRequest: Promise<CiyuanShowcaseItem[]> | null = null;

export function clearCiyuanShowcaseCache() {
    cachedItems = null;
    cachedAt = 0;
    pendingRequest = null;
}

export function extractShowcasePrompt(description: string): string {
    return String(description || "").replace(/^\s*提示词[:：]\s*/, "").trim();
}

export function getShowcaseMediaUrl(item: Pick<CiyuanShowcaseItem, "asset_url" | "external_url">): string {
    return (item.asset_url || item.external_url || "").trim();
}

export function isVisualShowcaseItem(item: CiyuanShowcaseItem): boolean {
    if (item.category !== "video" && item.category !== "image") return false;
    return Boolean(getShowcaseMediaUrl(item));
}

export function filterAndSortShowcaseItems(
    items: readonly CiyuanShowcaseItem[],
    options: { tab: CiyuanShowcaseTab; query?: string; model?: string },
): CiyuanShowcaseItem[] {
    const query = (options.query || "").trim().toLowerCase();
    const model = (options.model || "").trim();

    const filtered = items.filter((item) => {
        if (!isVisualShowcaseItem(item)) return false;
        if (options.tab === "video" && item.category !== "video") return false;
        if (options.tab === "image" && item.category !== "image") return false;
        if (model && item.model_name !== model) return false;
        if (!query) return true;
        return (
            item.title.toLowerCase().includes(query) ||
            item.description.toLowerCase().includes(query) ||
            item.model_name.toLowerCase().includes(query)
        );
    });

    return [...filtered].sort((a, b) => {
        const aTpl = Boolean(a.has_canvas_template);
        const bTpl = Boolean(b.has_canvas_template);
        if (aTpl !== bTpl) return aTpl ? -1 : 1;
        if (a.featured !== b.featured) return a.featured ? -1 : 1;
        const sortDiff = (b.sort_order ?? 0) - (a.sort_order ?? 0);
        if (sortDiff !== 0) return sortDiff;
        if (options.tab === "featured" && a.category !== b.category) {
            return a.category === "video" ? -1 : 1;
        }
        return (b.created_at || 0) - (a.created_at || 0) || b.id - a.id;
    });
}

export function getTopShowcaseModels(items: readonly CiyuanShowcaseItem[], limit = 8): Array<{ name: string; count: number }> {
    const counts = new Map<string, number>();
    for (const item of items) {
        if (!isVisualShowcaseItem(item) || !item.model_name) continue;
        counts.set(item.model_name, (counts.get(item.model_name) || 0) + 1);
    }
    return [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, limit)
        .map(([name, count]) => ({ name, count }));
}

export async function fetchCiyuanShowcaseItems(force = false): Promise<CiyuanShowcaseItem[]> {
    if (!force && cachedItems && Date.now() - cachedAt < SHOWCASE_CACHE_TTL_MS) {
        return cachedItems;
    }
    if (!force && pendingRequest) {
        return pendingRequest;
    }
    pendingRequest = (async () => {
        const response = await fetch("/api/showcase/items", {
            cache: "no-store",
            credentials: "omit",
        });
        if (!response.ok) {
            throw new Error(`加载作品展示失败（${response.status}）`);
        }
        const payload = (await response.json().catch(() => null)) as {
            success?: boolean;
            message?: string;
            data?: CiyuanShowcaseItem[];
        } | null;
        if (!payload?.success || !Array.isArray(payload.data)) {
            throw new Error(payload?.message || "作品展示数据格式异常");
        }
        const visual = payload.data.filter(isVisualShowcaseItem);
        cachedItems = visual;
        cachedAt = Date.now();
        return visual;
    })().finally(() => {
        pendingRequest = null;
    });
    return pendingRequest;
}

export function buildShowcaseCreateUrl(
    item: Pick<CiyuanShowcaseItem, "id" | "category" | "model_name" | "description">,
    storage: StorageLike | undefined = typeof localStorage !== "undefined" ? localStorage : undefined,
    now = Date.now(),
): string {
    const capability: "image" | "video" = item.category === "video" ? "video" : "image";
    const prompt = extractShowcasePrompt(item.description);
    const model = item.model_name.trim();
    const params = new URLSearchParams({ mode: capability });
    if (model) params.set("model", model);

    if (prompt) {
        const handoffId = `sc-${item.id}-${now.toString(36)}`;
        if (storage) {
            try {
                const raw = storage.getItem(SHOWCASE_CANVAS_HANDOFF_STORAGE_KEY);
                const parsed = raw ? (JSON.parse(raw) as Record<string, { capability?: string; model?: string; prompt?: string; createdAt?: number }>) : {};
                const valid = Object.entries(parsed && typeof parsed === "object" ? parsed : {}).filter(
                    ([, entry]) => Boolean(entry) && typeof entry.prompt === "string" && typeof entry.createdAt === "number" && now - entry.createdAt <= HANDOFF_TTL_MS,
                );
                const map = Object.fromEntries(valid);
                map[handoffId] = { capability, model, prompt, createdAt: now };
                const trimmed = Object.fromEntries(
                    Object.entries(map)
                        .sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0))
                        .slice(0, HANDOFF_MAX_ENTRIES),
                );
                storage.setItem(SHOWCASE_CANVAS_HANDOFF_STORAGE_KEY, JSON.stringify(trimmed));
                params.set("handoff", handoffId);
                return `/create?${params.toString()}`;
            } catch {
                // 存储受限时回退到 URL 参数透传。
            }
        }
        params.set("prompt", prompt.slice(0, 1200));
    }
    return `/create?${params.toString()}`;
}

export async function fetchShowcaseCanvasTemplate(itemId: number): Promise<Record<string, unknown>> {
    const response = await fetch(`/api/showcase/items/${encodeURIComponent(String(itemId))}/canvas`, {
        cache: "no-store",
        credentials: "omit",
    });
    if (!response.ok) {
        throw new Error(`加载画布模板失败（${response.status}）`);
    }
    const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: Record<string, unknown>;
    } | null;
    if (!payload?.success || !payload.data || typeof payload.data !== "object") {
        throw new Error(payload?.message || "画布模板内容异常");
    }
    return payload.data;
}

export function buildCanvasProjectFromShowcaseTemplate(
    template: Record<string, unknown>,
    options: { id?: string; title?: string; nowIso?: string } = {},
): CanvasProject {
    const now = options.nowIso || new Date().toISOString();
    const id = options.id || `showcase-${nanoid(10)}`;
    const title = (options.title || (typeof template.title === "string" ? template.title : "") || "复刻画布").trim();
    const rawNodes = Array.isArray(template.nodes) ? template.nodes : [];
    const sanitizedNodes = rawNodes.map((node) => {
        if (!node || typeof node !== "object") return node;
        const n = node as Record<string, unknown>;
        const meta = n.metadata && typeof n.metadata === "object" ? { ...(n.metadata as Record<string, unknown>) } : undefined;
        if (meta) {
            delete meta.tasks;
            delete meta.webVideoTask;
            delete meta.webVideoSubmissionId;
        }
        return {
            ...n,
            ...(meta ? { metadata: meta } : {}),
        };
    });

    const doc = canvasDocumentSchema.parse({
        schemaVersion: 1,
        id,
        title,
        createdAt: now,
        updatedAt: now,
        nodes: sanitizedNodes,
        connections: Array.isArray(template.connections) ? template.connections : [],
    });

    return {
        ...doc,
        backgroundMode: "dots",
        showImageInfo: false,
        viewport: { x: 40, y: 40, k: doc.nodes.length > 20 ? 0.35 : 0.65 },
    };
}

export async function cloneShowcaseCanvasProject(item: { id: number; title?: string }): Promise<string> {
    const template = await fetchShowcaseCanvasTemplate(item.id);
    const project = buildCanvasProjectFromShowcaseTemplate(template, {
        title: item.title ? `${item.title}（复刻）` : undefined,
    });
    const { useCanvasStore } = await import("@workbench/stores/canvas/use-canvas-store");
    await useCanvasStore.getState().load().catch(() => undefined);
    const state = useCanvasStore.getState();
    state.replaceProjects([project, ...state.projects], state.deletedProjects);
    return project.id;
}

