import { getCiyuanPromptCatalog } from "@workbench/ciyuan/prompt-catalog";
import { getPromptLibrary, getPromptLibrarySources, type NativePromptSource } from "@workbench/ciyuan/prompt-library";
import { PROMPT_CATEGORIES, PROMPT_TAGS, showcaseItemToPrompt } from "@workbench/ciyuan/prompt-taxonomy";
import { fetchCiyuanShowcaseItems } from "@workbench/ciyuan/showcase";
import type { RawPrompt } from "./prompt-source-runtime";

export type Prompt = RawPrompt & {
    sourceId: string;
    category: string;
    categories?: string[];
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

export async function fetchPrompts({
    keyword = "",
    tag = [],
    category = ALL_PROMPTS_OPTION,
    page = 1,
    pageSize = 20,
}: {
    keyword?: string;
    tag?: string[];
    category?: string;
    page?: number;
    pageSize?: number;
} = {}): Promise<PromptListResponse> {
    const [library, showcaseRaw] = await Promise.all([
        getPromptLibrary(),
        fetchCiyuanShowcaseItems().catch(() => []),
    ]);

    const showcasePrompts = showcaseRaw
        .map(showcaseItemToPrompt)
        .filter((item): item is Prompt => item !== null);

    const items = [...getCiyuanPromptCatalog(), ...showcasePrompts, ...library.items];
    const normalizedKeyword = keyword.trim().toLowerCase();
    const normalizedPage = Math.max(1, page);
    const normalizedPageSize = Math.max(1, Math.min(100, pageSize));
    const withoutTagFilter = filterPrompts(items, { keyword: normalizedKeyword, category, tags: [] });
    const filtered = filterPrompts(items, { keyword: normalizedKeyword, category, tags: tag });

    return {
        items: filtered.slice((normalizedPage - 1) * normalizedPageSize, normalizedPage * normalizedPageSize),
        tags: collectTags(withoutTagFilter),
        categories: collectCategories(items),
        total: filtered.length,
        incomplete: library.incomplete,
    };
}

export async function fetchPromptSources(): Promise<Array<{ id: string; name: string }>> {
    return getPromptLibrarySources();
}

export async function fetchSourcePrompts(sourceId: string): Promise<Prompt[]> {
    if (sourceId === "ciyuan-gallery") return getCiyuanPromptCatalog();
    if (sourceId === "ciyuan-showcase") {
        const rows = await fetchCiyuanShowcaseItems().catch(() => []);
        return rows.map(showcaseItemToPrompt).filter((item): item is Prompt => item !== null);
    }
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

function matchesCategory(item: Prompt, category: string): boolean {
    return item.category === category || Boolean(item.categories?.includes(category));
}

function filterPrompts(items: Prompt[], options: { keyword: string; category: string; tags: string[] }) {
    return items.filter((item) => {
        if (isActiveOption(options.category) && !matchesCategory(item, options.category)) return false;
        if (options.tags.length && !options.tags.some((tag) => item.tags.includes(tag))) return false;
        if (!options.keyword) return true;
        return [
            item.title,
            item.prompt,
            item.description,
            item.category,
            ...(item.categories || []),
            item.author ?? "",
            ...item.tags,
        ]
            .join(" ")
            .toLowerCase()
            .includes(options.keyword);
    });
}

function collectCategories(items: Prompt[]): string[] {
    const present = new Set<string>();
    for (const item of items) {
        if (item.category) present.add(item.category);
        for (const cat of item.categories || []) {
            if (cat) present.add(cat);
        }
    }
    return PROMPT_CATEGORIES.filter((cat) => present.has(cat));
}

function collectTags(items: Prompt[]): string[] {
    const present = new Set<string>();
    for (const item of items) {
        for (const tag of item.tags) {
            if (tag) present.add(tag);
        }
    }
    return PROMPT_TAGS.filter((tag) => present.has(tag));
}

function isActiveOption(value: string) {
    return value && value !== ALL_PROMPTS_OPTION && value !== "all";
}

export function formatPromptDate(value: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
