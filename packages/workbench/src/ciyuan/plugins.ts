import {
    fetchPluginIndex,
    fetchPluginTarball,
    PluginError,
    pluginErrorMessages,
    type InstalledPlugin,
    type PluginAdapter,
    type PluginErrorCode,
    type PluginIndex,
    type PluginInstall,
    type PluginPackageInfo,
    type PluginRegistryConfig,
} from "@infinite-canvas/shared/plugins";
import { storage } from "@workbench/services/storage/runtime";
import { CiyuanUnauthorizedError, sessionRequest } from "./session";

export const USER_DISABLED_PLUGINS_KEY = "ciyuan-plugin-user-disabled";

export type CiyuanPluginsOptions = {
    isAdmin?: () => boolean;
};

async function readUserDisabledPlugins(): Promise<Set<string>> {
    const raw = await storage.preferences.getItem<unknown>(USER_DISABLED_PLUGINS_KEY).catch(() => null);
    if (!Array.isArray(raw)) return new Set();
    return new Set(raw.filter((item): item is string => typeof item === "string" && item.length > 0));
}

async function writeUserDisabledPlugins(disabled: Set<string>): Promise<void> {
    await storage.preferences.setItem(USER_DISABLED_PLUGINS_KEY, Array.from(disabled));
}

async function resolveIsAdmin(options?: CiyuanPluginsOptions): Promise<boolean> {
    if (options?.isAdmin) return options.isAdmin();
    const { useCiyuanStore } = await import("./store");
    return useCiyuanStore.getState().isAdmin;
}

async function pluginRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await sessionRequest(`/api/canvas${path}`, init);
    const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        code?: string;
        message?: string;
        data?: T;
    } | null;

    if (!response.ok || !payload?.success) {
        if (payload?.code && Object.hasOwn(pluginErrorMessages, payload.code)) {
            throw new PluginError(payload.code as PluginErrorCode);
        }
        if (response.status === 401 || response.status === 403) {
            throw new CiyuanUnauthorizedError();
        }
        throw new PluginError(response.status === 404 ? "PLUGIN_NOT_FOUND" : "PLUGIN_OPERATION_FAILED");
    }
    return payload.data as T;
}

async function browserFetchResource(url: string, signal?: AbortSignal): Promise<Response> {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new PluginError("PLUGIN_DOWNLOAD_FAILED");
    return response;
}

/** 词元画布插件适配器：管理员维护主站全局插件库，普通用户仅可按个人偏好本地开关。 */
export function createCiyuanPlugins(options?: CiyuanPluginsOptions): PluginAdapter {
    const assertAdmin = async () => {
        if (!(await resolveIsAdmin(options))) {
            throw new PluginError("PLUGIN_OPERATION_FAILED");
        }
    };

    const json = (method: string, body: unknown, signal?: AbortSignal): RequestInit => ({
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
    });

    const binary = (bytes: Uint8Array, signal?: AbortSignal): RequestInit => ({
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Uint8Array(bytes),
        signal,
    });

    const adapter: PluginAdapter = {
        async list(): Promise<InstalledPlugin[]> {
            const records = await pluginRequest<InstalledPlugin[]>("/plugins", { cache: "no-store" });
            if (await resolveIsAdmin(options)) return records;
            const disabled = await readUserDisabledPlugins();
            return records.map((record) => ({
                ...record,
                enabled: record.enabled && !disabled.has(record.package.infiniteCanvas.id),
            }));
        },

        async config(): Promise<PluginRegistryConfig & { skipThirdPartyPlugins?: boolean }> {
            const result = await pluginRequest<{ registry?: string }>("/plugin-config", { cache: "no-store" });
            return {
                registry: result?.registry ?? "",
                skipThirdPartyPlugins: false,
            };
        },

        async index(): Promise<PluginIndex> {
            if (!(await resolveIsAdmin(options))) return { version: 1, plugins: [] };
            const { registry } = await adapter.config();
            if (!registry) return { version: 1, plugins: [] };
            return fetchPluginIndex(browserFetchResource, registry);
        },

        async configure(config: PluginRegistryConfig): Promise<void> {
            await assertAdmin();
            await pluginRequest("/plugin-config", json("PUT", config));
        },

        async install(spec: PluginInstall, signal?: AbortSignal): Promise<InstalledPlugin> {
            await assertAdmin();
            const { registry } = await adapter.config();
            if (!registry) throw new PluginError("PLUGIN_DOWNLOAD_FAILED");
            const { bytes } = await fetchPluginTarball(browserFetchResource, registry, spec, signal);
            return adapter.installPackage(bytes, signal);
        },

        async inspectPackage(bytes: Uint8Array): Promise<PluginPackageInfo> {
            await assertAdmin();
            return pluginRequest<PluginPackageInfo>("/plugin-packages/inspect", binary(bytes));
        },

        async installPackage(bytes: Uint8Array, signal?: AbortSignal): Promise<InstalledPlugin> {
            await assertAdmin();
            return pluginRequest<InstalledPlugin>("/plugin-packages", binary(bytes, signal));
        },

        async remove(id: string): Promise<void> {
            await assertAdmin();
            await pluginRequest(`/plugins/${encodeURIComponent(id)}`, { method: "DELETE" });
        },

        async enable(id: string, enabled: boolean): Promise<void> {
            if (await resolveIsAdmin(options)) {
                await pluginRequest(`/plugins/${encodeURIComponent(id)}/enabled`, json("PUT", { enabled }));
                return;
            }
            const disabled = await readUserDisabledPlugins();
            if (enabled) disabled.delete(id);
            else disabled.add(id);
            await writeUserDisabledPlugins(disabled);
        },

        source(id: string, version: string, generation?: string): Promise<string> {
            const query = new URLSearchParams({ version, ...(generation && { generation }) });
            return pluginRequest<string>(`/plugins/${encodeURIComponent(id)}/source?${query}`, { cache: "no-store" });
        },

        asset(id: string, version: string, kind: "icon" | "readme", generation?: string): Promise<string> {
            const query = new URLSearchParams({ version, ...(generation && { generation }) });
            return pluginRequest<string>(`/plugins/${encodeURIComponent(id)}/assets/${kind}?${query}`, { cache: "no-store" });
        },

        clientBase(record: InstalledPlugin, instance: string): string {
            const origin = typeof location !== "undefined" ? location.origin : "http://localhost";
            return new URL(
                `/api/canvas/plugin-files/${encodeURIComponent(record.package.infiniteCanvas.id)}/${encodeURIComponent(record.package.version)}/${encodeURIComponent(record.clientFiles!.generation)}/${encodeURIComponent(instance)}/`,
                origin,
            ).href;
        },
    };

    return adapter;
}
