import { getCiyuanPromptCatalog } from "@workbench/ciyuan/prompt-catalog";
import { getPromptLibrary, getPromptLibrarySources, type NativePromptSource } from "@workbench/ciyuan/prompt-library";
import type { RawPrompt } from "./prompt-source-runtime";

export type Prompt = RawPrompt & {
    sourceId: string;
    category: string;
    githubUrl: string;
    entryUrl?: string;
    nativeSource?: NativePromptSource;
};

export const ALL_PROMPTS_OPTION = "all";

export type PromptListResponse = {
    items: Prompt[];
    tags: string[];
    categories: string[];
    total: number;
    incomplete: boolean;
};

export type PromptSourceStatus = {
    sourceId: string;
    count: number;
    lastSuccessAt: string;
    lastError: string;
};

export type PromptSourceRefreshResult = PromptSourceStatus & {
    sourceName: string;
    success: boolean;
};

export type PromptSourceRefreshSummary = {
    results: PromptSourceRefreshResult[];
    total: number;
    successCount: number;
    failureCount: number;
};

export async function fetchPrompts({ keyword = "", tag = [], category = ALL_PROMPTS_OPTION, page = 1, pageSize = 20 }: { keyword?: string; tag?: string[]; category?: string; page?: number; pageSize?: number } = {}): Promise<PromptListResponse> {
    const library = await getPromptLibrary();
    const items = [...getCiyuanPromptCatalog(), ...library.items];
    const normalizedKeyword = keyword.trim().toLowerCase();
    const normalizedPage = Math.max(1, page);
    const normalizedPageSize = Math.max(1, Math.min(100, pageSize));
    const withoutTagFilter = filterPrompts(items, { keyword: normalizedKeyword, category, tags: [] });
    const filtered = filterPrompts(items, { keyword: normalizedKeyword, category, tags: tag });
    const categories = Array.from(new Set(items.map((item) => item.category).filter(Boolean)));

    return {
        items: filtered.slice((normalizedPage - 1) * normalizedPageSize, normalizedPage * normalizedPageSize),
        tags: collectTags(withoutTagFilter),
        categories,
        total: filtered.length,
        incomplete: library.incomplete,
    };
}

export async function fetchPromptSources(): Promise<Array<{ id: string; name: string }>> {
    return getPromptLibrarySources();
}

export async function fetchSourcePrompts(sourceId: string): Promise<Prompt[]> {
    if (sourceId === "ciyuan-gallery") return getCiyuanPromptCatalog();
    const library = await getPromptLibrary();
    return library.items.filter((item) => item.sourceId === sourceId);
}

export async function refreshSource(sourceId: string): Promise<PromptSourceRefreshResult> {
    const items = await fetchSourcePrompts(sourceId);
    return { sourceId, sourceName: items[0]?.category || sourceId, count: items.length, lastSuccessAt: "", lastError: "", success: true };
}

export async function refreshAllSources(): Promise<PromptSourceRefreshSummary> {
    return { results: [], total: 0, successCount: 0, failureCount: 0 };
}

export async function refreshDueSources(_maxAgeMs: number): Promise<PromptSourceRefreshSummary> {
    return { results: [], total: 0, successCount: 0, failureCount: 0 };
}

export async function fetchPromptSourceStatuses(): Promise<Record<string, PromptSourceStatus>> {
    return {};
}

function filterPrompts(items: Prompt[], options: { keyword: string; category: string; tags: string[] }) {
    return items.filter((item) => {
        if (isActiveOption(options.category) && item.category !== options.category) return false;
        if (options.tags.length && !options.tags.some((tag) => item.tags.includes(tag))) return false;
        if (!options.keyword) return true;
        return [item.title, item.prompt, item.description, item.category, item.author ?? "", ...item.tags].join(" ").toLowerCase().includes(options.keyword);
    });
}

function collectTags(items: Prompt[]) {
    return Array.from(new Set(items.flatMap((item) => item.tags).filter(Boolean)));
}

function isActiveOption(value: string) {
    return value && value !== ALL_PROMPTS_OPTION && value !== "all";
}

export function formatPromptDate(value: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
