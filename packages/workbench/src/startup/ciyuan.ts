import { fetchCiyuanBootstrap, setCiyuanCatalog, type CiyuanBootstrap } from "../ciyuan/catalog";
import { CiyuanUnauthorizedError } from "../ciyuan/session";
import { createBrowserStorage } from "../services/storage/browser";
import { prepareBrowserStorage } from "../services/storage/browser-stores";
import { initializeStorage } from "../services/storage/runtime";
import { initializeChannels } from "../services/channels/runtime";
import { initializeModels } from "../services/api/models/runtime";
import { initializeNetwork } from "../services/network/runtime";
import { initializeWorkspaceConfig } from "../services/workspace-config/runtime";
import { createBrowserWorkspaceConfig } from "../services/workspace-config/browser";
import { loadWorkspaceConfig } from "../stores/use-workspace-config-store";
import { initializeStorageInspection } from "../services/storage-inspection/runtime";
import { createBrowserStorageInspection } from "../services/storage-inspection/browser";
import { initializePlugins } from "../services/plugins/runtime";
import { setDatabaseScope } from "../utils/indexed-db";

let ciyuanDatabaseUserId: number | null = null;

export function getCiyuanDatabaseUserId(): number | null {
    return ciyuanDatabaseUserId;
}

export async function startCiyuan() {
    let bootstrap: CiyuanBootstrap;
    try {
        bootstrap = await fetchCiyuanBootstrap();
    } catch (error) {
        if (error instanceof CiyuanUnauthorizedError) {
            const redirect = `${window.location.pathname}${window.location.search}`;
            window.location.replace(`/sign-in?redirect=${encodeURIComponent(redirect)}`);
            return new Promise<never>(() => {});
        }
        throw error;
    }

    ciyuanDatabaseUserId = bootstrap.user.id;
    setDatabaseScope(bootstrap.user.id);
    await prepareBrowserStorage();

    const storage = createBrowserStorage();
    initializeStorage(storage);
    initializeStorageInspection(createBrowserStorageInspection());
    initializeWorkspaceConfig(createBrowserWorkspaceConfig());
    await loadWorkspaceConfig();

    const { createBrowserNetwork } = await import("../services/network/browser");
    initializeNetwork(createBrowserNetwork());

    setCiyuanCatalog(bootstrap.models);
    const { applyBootstrapSnapshot, useCiyuanStore } = await import("../ciyuan/store");
    applyBootstrapSnapshot(bootstrap);

    const { createCiyuanChannels } = await import("../ciyuan/channels");
    initializeChannels(createCiyuanChannels());
    const { loadChannelConfig } = await import("../stores/use-config-store");
    await loadChannelConfig();

    const { createCiyuanModels } = await import("../ciyuan/model-call");
    initializeModels(createCiyuanModels());

    const { createCiyuanPlugins } = await import("../ciyuan/plugins");
    initializePlugins(createCiyuanPlugins());

    void useCiyuanStore.getState().refreshPricing(true);
}
