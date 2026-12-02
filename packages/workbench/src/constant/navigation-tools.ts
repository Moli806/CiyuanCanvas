import type { PluginNavigationEntry } from "@infinite-canvas/plugin-sdk";
import { createContext } from "react";
import type { LucideIcon } from "lucide-react";

type NavigationBadge = {
    text: string;
    tone?: "hot" | "new";
};

type NavigationTool = {
    /**
     * 导航对应的一级路由。
     */
    slug: string;
    /**
     * 导航显示名称。
     */
    label: string;
    /**
     * 导航图标。
     */
    icon: LucideIcon;
    /**
     * 可选徽章（如 Hot / New）。
     */
    badge?: NavigationBadge;
};

export const NavigationContext = createContext<readonly NavigationTool[]>([]);

export const NavigationCatalogContext = createContext<readonly PluginNavigationEntry[]>([]);
