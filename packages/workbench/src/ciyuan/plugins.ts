import { PluginError, type PluginAdapter } from "@infinite-canvas/shared/plugins";

/** 阶段 C 只读空插件适配器占位，阶段 G 接入主站画布插件库。 */
export function createCiyuanPlugins(): PluginAdapter {
    const unsupported = () => Promise.reject(new PluginError("PLUGIN_NOT_FOUND"));
    return {
        list: async () => [],
        config: async () => ({ registry: "" }),
        index: async () => ({ version: 1, plugins: [] }),
        configure: unsupported,
        install: unsupported,
        inspectPackage: unsupported,
        installPackage: unsupported,
        remove: async () => undefined,
        enable: async () => undefined,
        source: unsupported,
        asset: unsupported,
    };
}
