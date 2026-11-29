import { modelOptionName } from "@/stores/use-config-store";

export const SHOWCASE_CANVAS_HANDOFF_STORAGE_KEY = "ciyuan-canvas-handoff";
export const SHOWCASE_CANVAS_HANDOFF_SESSION_KEY = "ciyuan-canvas-handoff-session";
const HANDOFF_TTL_MS = 30 * 60 * 1000;

type StoredCanvasHandoffEntry = {
    capability?: "image" | "video";
    model?: string;
    prompt?: string;
    createdAt?: number;
};

type StorageLike = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">> | null | undefined;

export type ResolvedWorkbenchHandoff = {
    model: string;
    prompt: string;
    cleanedSearch: string;
    handoffId?: string;
};

function readSessionHandoffMap(sessionStorage: StorageLike): Record<string, StoredCanvasHandoffEntry> {
    if (!sessionStorage) return {};
    try {
        const raw = sessionStorage.getItem(SHOWCASE_CANVAS_HANDOFF_SESSION_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as Record<string, StoredCanvasHandoffEntry>;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

export function clearWorkbenchHandoffSession(sessionStorage?: StorageLike, handoffId?: string) {
    if (!sessionStorage) return;
    try {
        if (!handoffId) {
            if (typeof sessionStorage.removeItem === "function") {
                sessionStorage.removeItem(SHOWCASE_CANVAS_HANDOFF_SESSION_KEY);
            } else {
                sessionStorage.setItem(SHOWCASE_CANVAS_HANDOFF_SESSION_KEY, "{}");
            }
            return;
        }
        const current = readSessionHandoffMap(sessionStorage);
        if (Object.hasOwn(current, handoffId)) {
            delete current[handoffId];
            sessionStorage.setItem(SHOWCASE_CANVAS_HANDOFF_SESSION_KEY, JSON.stringify(current));
        }
    } catch {
        // Ignore storage write errors in restricted privacy contexts.
    }
}

export function resolveWorkbenchHandoff(input: {
    search: string;
    capability: "image" | "video";
    storage?: StorageLike;
    sessionStorage?: StorageLike;
    now?: number;
}): ResolvedWorkbenchHandoff | null {
    const raw = input.search.replace(/^\?/, "");
    if (!raw) return null;
    const params = new URLSearchParams(raw);
    if (!params.has("model") && !params.has("prompt") && !params.has("handoff")) {
        return null;
    }

    const urlModel = params.get("model")?.trim() || "";
    const urlPrompt = params.get("prompt")?.trim() || "";
    const handoffId = params.get("handoff")?.trim() || "";
    const now = input.now ?? Date.now();

    let storedEntry: StoredCanvasHandoffEntry | undefined;
    if (handoffId && input.storage) {
        try {
            const text = input.storage.getItem(SHOWCASE_CANVAS_HANDOFF_STORAGE_KEY);
            if (text) {
                const parsed = JSON.parse(text) as Record<string, StoredCanvasHandoffEntry>;
                if (parsed && typeof parsed === "object") {
                    const validEntries = Object.entries(parsed).filter(
                        ([, entry]) =>
                            Boolean(entry) &&
                            typeof entry.createdAt === "number" &&
                            now - entry.createdAt <= HANDOFF_TTL_MS,
                    );
                    if (validEntries.length !== Object.keys(parsed).length) {
                        input.storage.setItem(SHOWCASE_CANVAS_HANDOFF_STORAGE_KEY, JSON.stringify(Object.fromEntries(validEntries)));
                    }
                    const candidate = Object.fromEntries(validEntries)[handoffId];
                    if (candidate && (!candidate.capability || candidate.capability === input.capability)) {
                        storedEntry = candidate;
                    }
                }
            }
        } catch {
            storedEntry = undefined;
        }
    }

    if (handoffId && input.sessionStorage) {
        if (storedEntry) {
            try {
                const sessionMap = readSessionHandoffMap(input.sessionStorage);
                sessionMap[handoffId] = {
                    capability: input.capability,
                    model: urlModel || storedEntry.model?.trim() || "",
                    prompt: storedEntry.prompt?.trim() || urlPrompt,
                };
                input.sessionStorage.setItem(SHOWCASE_CANVAS_HANDOFF_SESSION_KEY, JSON.stringify(sessionMap));
            } catch {
                // Ignore sessionStorage quota/security errors.
            }
        } else {
            const sessionCandidate = readSessionHandoffMap(input.sessionStorage)[handoffId];
            if (sessionCandidate && (!sessionCandidate.capability || sessionCandidate.capability === input.capability)) {
                storedEntry = sessionCandidate;
            }
        }
    }

    const model = urlModel || storedEntry?.model?.trim() || "";
    const prompt = storedEntry?.prompt?.trim() || urlPrompt;

    params.delete("model");
    params.delete("prompt");
    params.delete("handoff");

    return {
        model,
        prompt,
        cleanedSearch: params.toString(),
        ...(handoffId ? { handoffId } : {}),
    };
}

export function matchWorkbenchModelOption(requestedModel: string, options: string[]): string | null {
    const target = requestedModel.trim();
    if (!target) return null;
    const exact = options.find((option) => modelOptionName(option) === target);
    if (exact) return exact;
    const lower = target.toLowerCase();
    return options.find((option) => modelOptionName(option).toLowerCase() === lower) || null;
}
