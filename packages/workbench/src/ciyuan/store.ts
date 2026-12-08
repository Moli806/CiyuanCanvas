import { create } from "zustand";
import { builtinCallScripts } from "@infinite-canvas/model-runtime/call-scripts/builtin";
import { defaultCallScriptId } from "@workbench/lib/model-utils";
import { createModelChannel, createModelGroup, encodeGroupModel, modelOptionName, modelOptionsFromChannels, useConfigStore } from "@workbench/stores/use-config-store";
import type { ChannelModel, ModelChannel } from "@infinite-canvas/shared/channels";
import type { CiyuanPricingEntry } from "./pricing";
import {
    fetchCiyuanBootstrap,
    fetchCiyuanPricing,
    fetchCiyuanTextModels,
    fetchCanvasStorage,
    logoutCiyuan,
    mergeCiyuanCatalog,
    setCiyuanCatalog,
    type CiyuanBootstrap,
    type CiyuanCanvasStorage,
    type CiyuanCapability,
    type CiyuanModel,
    type CiyuanTextModel,
    type CiyuanUser,
} from "./catalog";
import { bumpCanvasLocalSessionEpoch } from "./image-attempts";
import { CiyuanUnauthorizedError, resetCiyuanSession } from "./session";

type SessionStatus = "idle" | "loading" | "ready" | "unauthenticated" | "error";

type CiyuanState = {
    status: SessionStatus;
    user: CiyuanUser | null;
    isAdmin: boolean;
    models: CiyuanModel[];
    textModels: CiyuanTextModel[];
    defaults: Partial<Record<CiyuanCapability, string>>;
    pricing: Record<string, CiyuanPricingEntry>;
    groupRatios: Record<string, number>;
    autoGroups: string[];
    pricingUserGroup: string;
    pricingLoadedAt: number;
    pricingLoading: boolean;
    quotaPerUnit: number;
    error: string;
    storage: CiyuanCanvasStorage | null;
    imageReplayTimeoutSeconds: number;
    recoveredImages: number;
    refresh: (silent?: boolean) => Promise<void>;
    refreshPricing: (force?: boolean) => Promise<void>;
    refreshTextModels: (force?: boolean) => Promise<CiyuanTextModel[]>;
    refreshStorage: () => Promise<void>;
    setStorage: (storage: CiyuanCanvasStorage) => void;
    setRecoveredImages: (count: number) => void;
    logout: () => Promise<void>;
};

let refreshPromise: Promise<void> | null = null;
let pricingPromise: Promise<void> | null = null;
let textModelsPromise: Promise<CiyuanTextModel[]> | null = null;
let textModelsGroup: string | undefined = undefined;
let pricingRequestGroup: string | undefined = undefined;
let pricingRequestSeq = 0;
let sessionVersion = 0;
const canvasOwnerKey = "ciyuan-canvas-owner";

export function resolveCiyuanScriptId(modelName: string, capability: CiyuanCapability): string {
    if (capability === "text") {
        const chatText = builtinCallScripts.find((item) => item.id === "openai-chat-text" && item.capability === "text");
        if (chatText) return chatText.id;
    }
    const candidate = defaultCallScriptId(modelName, capability);
    const matched = builtinCallScripts.find((item) => item.id === candidate && item.capability === capability);
    if (matched) return matched.id;
    const fallbackId = capability === "audio" ? "openai-chat-audio" : `openai-${capability}`;
    const fallback = builtinCallScripts.find((item) => item.id === fallbackId && item.capability === capability);
    return fallback?.id ?? builtinCallScripts.find((item) => item.capability === capability)?.id ?? candidate;
}

export function buildCiyuanChannel(models: CiyuanModel[], textModels: CiyuanTextModel[] = []): ModelChannel {
    const channelModels: ChannelModel[] = models.map((model) => ({
        name: model.id,
        capability: model.capability,
        scriptId: resolveCiyuanScriptId(model.id, model.capability),
    }));
    const existing = new Set(models.map((item) => item.id));
    for (const item of textModels) {
        if (!item.id || existing.has(item.id)) continue;
        existing.add(item.id);
        channelModels.push({
            name: item.id,
            capability: "text",
            scriptId: resolveCiyuanScriptId(item.id, "text"),
        });
    }
    const group = createModelGroup({
        id: "ciyuan",
        name: "默认分组",
        apiKey: "",
        hasApiKey: true,
        models: channelModels,
    });
    return createModelChannel({
        id: "ciyuan",
        name: "词元API",
        baseUrl: typeof window !== "undefined" ? window.location.origin : "",
        groups: [group],
    });
}

function seedConfig(
    modelsCatalog: CiyuanModel[],
    defaults: Partial<Record<CiyuanCapability, string>>,
    textModels: CiyuanTextModel[] = [],
) {
    const channel = buildCiyuanChannel(modelsCatalog, textModels);
    const channelGroupModels = channel.groups[0]?.models ?? [];
    const models = modelOptionsFromChannels([channel]);
    const hasCapabilityModel = (name: string, capability: CiyuanCapability) =>
        channelGroupModels.some((model) => model.name === name && model.capability === capability);
    const firstOf = (capability: CiyuanCapability) =>
        channelGroupModels.find((model) => model.capability === capability)?.name;
    const pick = (capability: CiyuanCapability) => {
        const preferred = defaults[capability];
        const id = (preferred && hasCapabilityModel(preferred, capability) ? preferred : undefined) || firstOf(capability);
        return id ? encodeGroupModel("ciyuan", id) : "";
    };
    const current = useConfigStore.getState().config;
    const managedBefore = current.channels.some((item) => item.id === "ciyuan");
    // 每分钟刷新目录时尽量保留用户已选中的同类模型，仅当模型下线或能力不匹配时回退到默认模型。
    const pickKeeping = (capability: CiyuanCapability, previous: string) => {
        const name = modelOptionName(previous || "");
        return name && hasCapabilityModel(name, capability) ? encodeGroupModel("ciyuan", name) : pick(capability);
    };
    const image = pickKeeping("image", current.imageModel);
    const video = pickKeeping("video", current.videoModel);
    const text = pickKeeping("text", current.textModel);
    const audio = pickKeeping("audio", current.audioModel);
    const model3d = pickKeeping("model3d", current.model3dModel);
    const activeName = modelOptionName(current.model || "");
    const activeModel = current.model && channelGroupModels.some((model) => model.name === activeName) ? encodeGroupModel("ciyuan", activeName) : image || video || text || audio || model3d;

    useConfigStore.setState({
        config: {
            ...current,
            channelMode: "local",
            baseUrl: typeof window !== "undefined" ? window.location.origin : "",
            apiKey: "",
            channels: [channel],
            models,
            model: activeModel,
            imageModel: image,
            videoModel: video,
            textModel: text,
            audioModel: audio,
            model3dModel: model3d,
            videoMode: managedBefore ? current.videoMode : "reference",
            proxyEnabled: false,
            systemPrompt: managedBefore ? current.systemPrompt : "",
        },
    });
}

function clearConfigToken() {
    const current = useConfigStore.getState().config;
    useConfigStore.setState({
        config: {
            ...current,
            baseUrl: "",
            apiKey: "",
            channels: [],
            models: [],
            model: "",
            imageModel: "",
            videoModel: "",
            textModel: "",
            audioModel: "",
            model3dModel: "",
        },
    });
}

export function applyBootstrapSnapshot(data: CiyuanBootstrap) {
    localStorage.setItem(canvasOwnerKey, String(data.user.id));
    const existingTextModels = useCiyuanStore.getState().textModels;
    setCiyuanCatalog(data.models, existingTextModels);
    seedConfig(data.models, data.defaults, existingTextModels);
    useCiyuanStore.setState({
        status: "ready",
        user: data.user,
        isAdmin: Boolean(data.user.is_admin),
        models: data.models,
        defaults: data.defaults,
        quotaPerUnit: data.quota_per_unit,
        error: "",
        ...(data.storage ? { storage: data.storage } : {}),
        imageReplayTimeoutSeconds: data.image_replay_timeout_seconds && data.image_replay_timeout_seconds > 0 ? data.image_replay_timeout_seconds : 1800,
    });
    void useCiyuanStore.getState().refreshTextModels();
}

export const useCiyuanStore = create<CiyuanState>((set, get) => ({
    status: "idle",
    user: null,
    isAdmin: false,
    models: [],
    textModels: [],
    defaults: {},
    pricing: {},
    groupRatios: {},
    autoGroups: [],
    pricingUserGroup: "",
    pricingLoadedAt: 0,
    pricingLoading: false,
    quotaPerUnit: 500000,
    error: "",
    storage: null,
    imageReplayTimeoutSeconds: 1800,
    recoveredImages: 0,

    refresh: (silent = false) => {
        if (refreshPromise) return refreshPromise;
        const version = sessionVersion;
        if (!silent) set({ status: "loading", error: "" });
        const promise = (async () => {
            try {
                const data = await fetchCiyuanBootstrap();
                if (version !== sessionVersion) return;
                const owner = String(data.user.id);
                let activeTextModels = get().textModels;
                if (localStorage.getItem(canvasOwnerKey) !== owner || (get().user && get().user?.id !== data.user.id)) {
                    pricingPromise = null;
                    textModelsPromise = null;
                    textModelsGroup = undefined;
                    pricingRequestGroup = undefined;
                    pricingRequestSeq += 1;
                    activeTextModels = [];
                    set({ status: "loading", user: null, isAdmin: false, textModels: [], defaults: {}, pricing: {}, groupRatios: {}, autoGroups: [], pricingUserGroup: "", pricingLoadedAt: 0, pricingLoading: false, storage: null, recoveredImages: 0 });
                    resetCiyuanSession();
                    localStorage.setItem(canvasOwnerKey, owner);
                }
                setCiyuanCatalog(data.models, activeTextModels);
                seedConfig(data.models, data.defaults, activeTextModels);
                set({
                    status: "ready",
                    user: data.user,
                    isAdmin: Boolean(data.user.is_admin),
                    models: data.models,
                    defaults: data.defaults,
                    quotaPerUnit: data.quota_per_unit,
                    error: "",
                    ...(data.storage ? { storage: data.storage } : {}),
                    imageReplayTimeoutSeconds: data.image_replay_timeout_seconds && data.image_replay_timeout_seconds > 0 ? data.image_replay_timeout_seconds : 1800,
                });
                void get().refreshPricing(true);
                void get().refreshTextModels();
            } catch (error) {
                if (version !== sessionVersion) return;
                if (error instanceof CiyuanUnauthorizedError) {
                    pricingPromise = null;
                    textModelsPromise = null;
                    textModelsGroup = undefined;
                    pricingRequestGroup = undefined;
                    pricingRequestSeq += 1;
                    resetCiyuanSession();
                    clearConfigToken();
                    set({ status: "unauthenticated", user: null, isAdmin: false, models: [], textModels: [], defaults: {}, pricing: {}, groupRatios: {}, autoGroups: [], pricingUserGroup: "", pricingLoadedAt: 0, pricingLoading: false, error: "" });
                    return;
                }
                if (silent && get().status === "ready") return;
                set({ status: "error", error: error instanceof Error ? error.message : "连接词元API失败" });
            } finally {
                if (version === sessionVersion) refreshPromise = null;
            }
        })();
        refreshPromise = promise;
        return promise;
    },

    refreshTextModels: (force = false) => {
        const currentGroup = get().user?.group || "";
        if (!force && textModelsPromise && textModelsGroup === currentGroup) return textModelsPromise;
        const version = sessionVersion;
        const userId = get().user?.id;
        textModelsGroup = currentGroup;
        const promise = (async () => {
            try {
                const list = await fetchCiyuanTextModels(currentGroup || undefined, force);
                if (version !== sessionVersion || (userId !== undefined && userId !== get().user?.id)) return [];
                const currentModels = get().models;
                const filtered = list.filter((item) => {
                    const known = currentModels.find((model) => model.id === item.id);
                    return !known || known.capability === "text";
                });
                mergeCiyuanCatalog(filtered.map((item) => ({ id: item.id, capability: "text", icon: item.icon })));
                set({ textModels: filtered });
                seedConfig(currentModels, get().defaults, filtered);
                return filtered;
            } catch {
                return get().textModels;
            } finally {
                if (version === sessionVersion) {
                    textModelsPromise = null;
                    textModelsGroup = undefined;
                }
            }
        })();
        textModelsPromise = promise;
        return promise;
    },

    refreshPricing: (force = false) => {
        const currentGroup = get().user?.group ?? "";
        if (pricingPromise && pricingRequestGroup === currentGroup) return pricingPromise;
        const loadedAt = get().pricingLoadedAt;
        const groupChanged = loadedAt > 0 && get().pricingUserGroup !== currentGroup;
        const minInterval = force ? 2_000 : 30_000;
        if (!groupChanged && loadedAt > 0 && Date.now() - loadedAt < minInterval) return Promise.resolve();
        const version = sessionVersion;
        const seq = ++pricingRequestSeq;
        pricingRequestGroup = currentGroup;
        const userId = get().user?.id;
        set({ pricingLoading: true });
        const promise = (async () => {
            try {
                const snapshot = await fetchCiyuanPricing();
                if (version !== sessionVersion || seq !== pricingRequestSeq || (userId !== undefined && userId !== get().user?.id)) return;
                set({
                    pricing: snapshot.models,
                    groupRatios: snapshot.groupRatios,
                    autoGroups: Array.isArray(snapshot.autoGroups) ? snapshot.autoGroups : [],
                    pricingUserGroup: currentGroup,
                    pricingLoadedAt: Date.now(),
                });
            } catch {
                // 价格展示失败不阻断画布编辑和生成。
            } finally {
                if (version === sessionVersion && seq === pricingRequestSeq) {
                    pricingPromise = null;
                    pricingRequestGroup = undefined;
                    set({ pricingLoading: false });
                }
            }
        })();
        pricingPromise = promise;
        return promise;
    },

    refreshStorage: async () => {
        const version = sessionVersion;
        const userId = get().user?.id;
        const { storage } = await fetchCanvasStorage();
        if (version === sessionVersion && userId === get().user?.id) set({ storage });
    },

    setStorage: (storage) => set({ storage }),

    setRecoveredImages: (count) => set({ recoveredImages: count }),

    logout: async () => {
        sessionVersion += 1;
        pricingRequestSeq += 1;
        refreshPromise = null;
        pricingPromise = null;
        textModelsPromise = null;
        textModelsGroup = undefined;
        pricingRequestGroup = undefined;
        bumpCanvasLocalSessionEpoch();
        set({ status: "loading", user: null, isAdmin: false, models: [], textModels: [], defaults: {}, pricing: {}, groupRatios: {}, autoGroups: [], pricingUserGroup: "", pricingLoadedAt: 0, pricingLoading: false, storage: null });
        const logout = logoutCiyuan();
        try {
            localStorage.removeItem(canvasOwnerKey);
        } finally {
            await logout;
            clearConfigToken();
            set({ status: "unauthenticated", user: null, isAdmin: false, models: [], textModels: [], defaults: {}, pricing: {}, groupRatios: {}, autoGroups: [], pricingUserGroup: "", pricingLoadedAt: 0, pricingLoading: false, error: "", storage: null, imageReplayTimeoutSeconds: 1800, recoveredImages: 0 });
        }
    },
}));
