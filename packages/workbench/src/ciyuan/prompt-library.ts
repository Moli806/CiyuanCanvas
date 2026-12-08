import type { Prompt } from "@workbench/services/api/prompts";

function resolveBaseUrl() {
    try {
        return (import.meta.env?.BASE_URL || "/").replace(/\/?$/, "/");
    } catch {
        return "/";
    }
}

export const promptLibraryBaseUrl = `${resolveBaseUrl()}prompt-library/`;
const anonymousRead: RequestInit = { credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" };

export type LibrarySource = { id: string; count: number };
type CatalogRow = {
    id: string;
    sourceId: string;
    category: string;
    title: string;
    prompt: string;
    tags: string[];
    coverUrl: string;
    description?: string;
    author?: string;
    sourceUrl?: string;
    createdAt?: string;
};
type LibraryIndex = { items: Prompt[]; incomplete: boolean };
export type NativePromptSource = { url: string; mirror: string; integrity: string };

let libraryIndex: Promise<LibraryIndex> | undefined;

export function resolvePromptLibraryAsset(raw: string): string {
    const trimmed = (raw || "").trim();
    if (!trimmed) return "";
    if (/^(https?:|\/)/.test(trimmed)) return trimmed;
    return `${promptLibraryBaseUrl}${trimmed.replace(/^\.\//, "")}`;
}

async function readIndex(): Promise<LibraryIndex> {
    try {
        const response = await fetch(`${promptLibraryBaseUrl}catalog.json`, { ...anonymousRead, cache: "no-cache" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const rows = (await response.json()) as CatalogRow[];
        if (!Array.isArray(rows)) throw new Error("Invalid catalog payload");

        const items: Prompt[] = rows.map((row) => ({
            id: row.id,
            sourceId: row.sourceId,
            category: row.category,
            categories: [row.category],
            title: row.title,
            prompt: row.prompt,
            description: row.description || "",
            tags: Array.isArray(row.tags) ? row.tags : [],
            author: row.author || "",
            githubUrl: row.sourceUrl || "",
            entryUrl: row.sourceUrl || "",
            coverUrl: resolvePromptLibraryAsset(row.coverUrl),
            referenceImageUrls: [],
            preview: "",
            createdAt: row.createdAt || "",
            updatedAt: "",
        }));

        return { items, incomplete: false };
    } catch {
        return { items: [], incomplete: true };
    }
}

export function getPromptLibrary() {
    return (libraryIndex ??= readIndex());
}

export function retryPromptLibrary() {
    libraryIndex = undefined;
}

export async function getPromptLibrarySources() {
    return [
        { id: "ciyuan-showcase", name: "站内作品精选" },
        { id: "ciyuan-gallery", name: "词元创作范例" },
    ];
}

export async function resolveLibraryPrompt(item: Prompt): Promise<Prompt> {
    if (item.prompt?.trim()) return item;
    throw new Error("提示词正文暂不可用");
}
