import { useEffect, type ReactNode } from "react";
import { ensurePluginsLoaded } from "@workbench/lib/plugins/manager";

export function ClientRootInit({ children }: { children: ReactNode }) {
    useEffect(() => { void ensurePluginsLoaded().catch((error) => console.error("[plugins] startup failed", error)); }, []);

    return <>{children}</>;
}
