import { create } from "zustand";
import { builtinCallScripts } from "@infinite-canvas/model-runtime/call-scripts/builtin";
import { defaultCallScriptId } from "@workbench/lib/model-utils";
import { createModelChannel, createModelGroup, encodeGroupModel, modelOptionName, modelOptionsFromChannels, useConfigStore } from "@workbench/stores/use-config-store";
import type { ChannelModel, ModelChannel } from "@infinite-canvas/shared/channels";
import type { CiyuanPricingEntry } from "./pricing";
import {
    fetchCiyuanBootstrap,
    fetchCiyuanPricing,
    fetchCanvasStorage,
    logoutCiyuan,
    setCiyuanCatalog,
    type CiyuanBootstrap,
    type CiyuanCanvasStorage,
    type CiyuanCapability,
    type CiyuanModel,
    type CiyuanUser,
} from "./catalog";
import { CiyuanUnauthorizedError, resetCiyuanSession } from "./session";

type SessionStatus = "idle" | "loading" | "ready" | "unauthenticated" | "error";

type CiyuanState = {
    status: SessionStatus;
    user: CiyuanUser | null;
    models: CiyuanModel[];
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
    refreshStorage: () => Promise<void>;
    setStorage: (storage: CiyuanCanvasStorage) => void;
    setRecoveredImages: (count: number) => void;
    logout: () => Promise<void>;
};

let refreshPromise: Promise<void> | null = null;
let pricingPromise: Promise<void> | null = null;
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

export function buildCiyuanChannel(models: CiyuanModel[]): ModelChannel {
    const channelModels: ChannelModel[] = models.map((model) => ({
        name: model.id,
        capability: model.capability,
        scriptId: resolveCiyuanScriptId(model.id, model.capability),
    }));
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

function seedConfig(data: CiyuanBootstrap) {
    const channel = buildCiyuanChannel(data.models);
    const models = modelOptionsFromChannels([channel]);
    const firstOf = (capability: CiyuanCapability) => data.models.find((model) => model.capability === capability)?.id;
    const pick = (capability: CiyuanCapability) => {
        const id = data.models.find((model) => model.id === data.defaults[capability] && model.capability === capability)?.id || firstOf(capability);
        return id ? encodeGroupModel("ciyuan", id) : "";
    };
    const current = useConfigStore.getState().config;
    const managedBefore = current.channels.some((item) => item.id === "ciyuan");
    // 每分钟刷新目录时尽量保留用户已选中的同类模型，仅当模型下线或能力不匹配时回退到默认模型。
    const pickKeeping = (capability: CiyuanCapability, previous: string) => {
        const name = modelOptionName(previous || "");
        return name && data.models.some((model) => model.id === name && model.capability === capability) ? encodeGroupModel("ciyuan", name) : pick(capability);
    };
    const image = pickKeeping("image", current.imageModel);
    const video = pickKeeping("video", current.videoModel);
    const text = pickKeeping("text", current.textModel);
    const audio = pickKeeping("audio", current.audioModel);
    const activeName = modelOptionName(current.model || "");
    const activeModel = current.model && data.models.some((model) => model.id === activeName) ? encodeGroupModel("ciyuan", activeName) : image || video || text || audio;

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
        },
    });
}

export function applyBootstrapSnapshot(data: CiyuanBootstrap) {
    localStorage.setItem(canvasOwnerKey, String(data.user.id));
    setCiyuanCatalog(data.models);
    seedConfig(data);
    useCiyuanStore.setState({
        status: "ready",
        user: data.user,
        models: data.models,
        quotaPerUnit: data.quota_per_unit,
        error: "",
        ...(data.storage ? { storage: data.storage } : {}),
        imageReplayTimeoutSeconds: data.image_replay_timeout_seconds && data.image_replay_timeout_seconds > 0 ? data.image_replay_timeout_seconds : 1800,
    });
}

export const useCiyuanStore = create<CiyuanState>((set, get) => ({
    status: "idle",
    user: null,
    models: [],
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
                if (localStorage.getItem(canvasOwnerKey) !== owner || (get().user && get().user?.id !== data.user.id)) {
                    pricingPromise = null;
                    pricingRequestGroup = undefined;
                    pricingRequestSeq += 1;
                    set({ status: "loading", user: null, pricing: {}, groupRatios: {}, autoGroups: [], pricingUserGroup: "", pricingLoadedAt: 0, pricingLoading: false, storage: null, recoveredImages: 0 });
                    resetCiyuanSession();
                    localStorage.setItem(canvasOwnerKey, owner);
                }
                setCiyuanCatalog(data.models);
                seedConfig(data);
                set({
                    status: "ready",
                    user: data.user,
                    models: data.models,
                    quotaPerUnit: data.quota_per_unit,
                    error: "",
                    ...(data.storage ? { storage: data.storage } : {}),
                    imageReplayTimeoutSeconds: data.image_replay_timeout_seconds && data.image_replay_timeout_seconds > 0 ? data.image_replay_timeout_seconds : 1800,
                });
                void get().refreshPricing(true);
            } catch (error) {
                if (version !== sessionVersion) return;
                if (error instanceof CiyuanUnauthorizedError) {
                    pricingPromise = null;
                    pricingRequestGroup = undefined;
                    pricingRequestSeq += 1;
                    resetCiyuanSession();
                    clearConfigToken();
                    set({ status: "unauthenticated", user: null, models: [], pricing: {}, groupRatios: {}, autoGroups: [], pricingUserGroup: "", pricingLoadedAt: 0, pricingLoading: false, error: "" });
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
        pricingRequestGroup = undefined;
        set({ status: "loading", user: null, models: [], pricing: {}, groupRatios: {}, autoGroups: [], pricingUserGroup: "", pricingLoadedAt: 0, pricingLoading: false, storage: null });
        const logout = logoutCiyuan();
        try {
            localStorage.removeItem(canvasOwnerKey);
        } finally {
            await logout;
            clearConfigToken();
            set({ status: "unauthenticated", user: null, models: [], pricing: {}, groupRatios: {}, autoGroups: [], pricingUserGroup: "", pricingLoadedAt: 0, pricingLoading: false, error: "", storage: null, imageReplayTimeoutSeconds: 1800, recoveredImages: 0 });
        }
    },
}));
