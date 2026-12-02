import { create } from "zustand";
import {
    createCanvasMcpWsTicket as requestWsTicket,
    deleteCanvasMcpToken as requestDeleteToken,
    fetchCanvasMcpTokenStatus,
    readAllowMcpGeneration,
    rotateCanvasMcpToken as requestRotateToken,
    updateCanvasMcpTokenEnabled as requestToggleToken,
    writeAllowMcpGeneration,
    type CanvasMcpOnlineClient,
    type CanvasMcpStatus,
} from "@workbench/ciyuan/mcp";
import { registerCiyuanSessionReset } from "@workbench/ciyuan/session";

export const canvasMcpClientId = crypto.randomUUID();

function defaultEndpoint(): string {
    return typeof window !== "undefined" ? `${window.location.origin}/api/canvas/mcp` : "/api/canvas/mcp";
}

type CanvasMcpStore = {
    hydrated: boolean;
    loading: boolean;
    userId: number | null;
    hasToken: boolean;
    tokenPrefix: string;
    enabled: boolean;
    lastUsedAt: string | null;
    endpoint: string;
    onlineClients: CanvasMcpOnlineClient[];
    revealedToken: string;
    connected: boolean;
    error: string;
    allowGeneration: boolean;
    applyServerStatus: (status: CanvasMcpStatus) => void;
    hydrateFromServer: (userId?: number | null) => Promise<void>;
    enableOrGenerate: (userId?: number | null) => Promise<void>;
    setEnabled: (enabled: boolean) => Promise<void>;
    rotateToken: () => Promise<void>;
    deleteToken: () => Promise<void>;
    setAllowGeneration: (userId: number | null | undefined, allow: boolean) => void;
    setState: (patch: Partial<Pick<CanvasMcpStore, "connected" | "error" | "onlineClients">>) => void;
    createWsTicket: (signal?: AbortSignal) => Promise<string>;
    resetForLogout: () => void;
};

export const useCanvasMcpStore = create<CanvasMcpStore>()((set, get) => ({
    hydrated: false,
    loading: false,
    userId: null,
    hasToken: false,
    tokenPrefix: "",
    enabled: false,
    lastUsedAt: null,
    endpoint: defaultEndpoint(),
    onlineClients: [],
    revealedToken: "",
    connected: false,
    error: "",
    allowGeneration: false,

    applyServerStatus: (status) =>
        set((state) => ({
            hydrated: true,
            hasToken: status.has_token,
            tokenPrefix: status.token_prefix || "",
            enabled: status.enabled,
            lastUsedAt: status.last_used_at ?? null,
            endpoint: status.endpoint || state.endpoint || defaultEndpoint(),
            onlineClients: Array.isArray(status.online_clients) ? status.online_clients : [],
            revealedToken: status.token ?? (status.has_token ? state.revealedToken : ""),
            connected: status.has_token && status.enabled ? state.connected : false,
        })),

    hydrateFromServer: async (userId) => {
        const normalizedUserId = userId ?? null;
        set({
            loading: true,
            error: "",
            userId: normalizedUserId,
            allowGeneration: readAllowMcpGeneration(normalizedUserId),
        });
        try {
            const status = await fetchCanvasMcpTokenStatus();
            get().applyServerStatus(status);
            set({ loading: false });
        } catch (err) {
            set({
                loading: false,
                hydrated: true,
                error: err instanceof Error ? err.message : "获取词元云端 MCP 状态失败",
            });
        }
    },

    enableOrGenerate: async (userId) => {
        if (userId !== undefined) {
            set({ userId, allowGeneration: readAllowMcpGeneration(userId) });
        }
        set({ loading: true, error: "" });
        try {
            const current = get();
            const status = current.hasToken
                ? await requestToggleToken(true)
                : await requestRotateToken();
            get().applyServerStatus(status);
            set({ loading: false });
        } catch (err) {
            set({
                loading: false,
                error: err instanceof Error ? err.message : "开启词元云端 MCP 失败",
            });
        }
    },

    setEnabled: async (enabled) => {
        set({ loading: true, error: "" });
        try {
            const status = await requestToggleToken(enabled);
            get().applyServerStatus(status);
            if (!status.enabled) {
                set({ connected: false });
            }
            set({ loading: false });
        } catch (err) {
            set({
                loading: false,
                error: err instanceof Error ? err.message : "更新词元云端 MCP 状态失败",
            });
        }
    },

    rotateToken: async () => {
        set({ loading: true, error: "" });
        try {
            const status = await requestRotateToken();
            get().applyServerStatus(status);
            set({ loading: false });
        } catch (err) {
            set({
                loading: false,
                error: err instanceof Error ? err.message : "重置词元云端 MCP 密钥失败",
            });
        }
    },

    deleteToken: async () => {
        set({ loading: true, error: "" });
        try {
            const status = await requestDeleteToken();
            set({
                hydrated: true,
                loading: false,
                hasToken: status.has_token,
                tokenPrefix: "",
                enabled: false,
                lastUsedAt: null,
                endpoint: status.endpoint || defaultEndpoint(),
                onlineClients: status.online_clients || [],
                revealedToken: "",
                connected: false,
            });
        } catch (err) {
            set({
                loading: false,
                error: err instanceof Error ? err.message : "删除词元云端 MCP 密钥失败",
            });
        }
    },

    setAllowGeneration: (userId, allow) => {
        writeAllowMcpGeneration(userId, allow);
        set({ allowGeneration: allow });
    },

    setState: (patch) => set(patch),

    createWsTicket: async (signal) => {
        const res = await requestWsTicket(signal);
        return res.ticket;
    },

    resetForLogout: () =>
        set({
            hydrated: false,
            loading: false,
            userId: null,
            hasToken: false,
            tokenPrefix: "",
            enabled: false,
            lastUsedAt: null,
            endpoint: defaultEndpoint(),
            onlineClients: [],
            revealedToken: "",
            connected: false,
            error: "",
            allowGeneration: false,
        }),
}));

registerCiyuanSessionReset(() => {
    useCanvasMcpStore.getState().resetForLogout();
});
