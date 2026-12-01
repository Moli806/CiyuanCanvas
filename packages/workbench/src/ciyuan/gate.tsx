import { useEffect, type ReactNode } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { getCiyuanDatabaseUserId } from "@workbench/startup/ciyuan";
import { BrandLogo } from "./brand-logo";
import { useCiyuanStore } from "./store";

export function CiyuanGate({ children }: { children: ReactNode }) {
    const status = useCiyuanStore((state) => state.status);
    const error = useCiyuanStore((state) => state.error);
    const userId = useCiyuanStore((state) => state.user?.id);
    const refresh = useCiyuanStore((state) => state.refresh);

    useEffect(() => {
        if (status === "idle") void refresh();
    }, [refresh, status]);

    useEffect(() => {
        const storage = navigator.storage;
        if (storage?.persist) void storage.persist().catch(() => undefined);
    }, []);

    useEffect(() => {
        if (status !== "ready" || userId === undefined) return;
        const dbUserId = getCiyuanDatabaseUserId();
        if (dbUserId !== null && dbUserId !== userId) {
            window.location.reload();
        }
    }, [status, userId]);

    useEffect(() => {
        if (status !== "ready") return;
        // TODO(阶段D/E): 接入 pullAndMergeCanvasProjects、ensureDefaultPresetProject 与 resumeImageAttempts。
        const timer = window.setInterval(() => {
            if (document.visibilityState !== "visible") return;
            void refresh(true);
        }, 60_000);
        return () => window.clearInterval(timer);
    }, [refresh, status, userId]);

    useEffect(() => {
        if (status !== "unauthenticated") return;
        const redirect = `${window.location.pathname}${window.location.search}`;
        window.location.replace(`/sign-in?redirect=${encodeURIComponent(redirect)}`);
    }, [status]);

    if (status === "ready") return <>{children}</>;

    return (
        <div className="flex h-dvh flex-col items-center justify-center gap-5 bg-background px-6 text-center text-foreground">
            <div className="flex items-center gap-2 text-lg font-semibold">
                <BrandLogo className="size-8" />
                <span>词元画布</span>
            </div>
            {status === "error" ? (
                <>
                    <div className="max-w-md text-sm text-muted-foreground">{error || "连接词元API失败"}</div>
                    <Button type="button" onClick={() => void refresh()}>
                        重试
                    </Button>
                </>
            ) : (
                <div className="text-sm text-muted-foreground">{status === "unauthenticated" ? "正在跳转登录…" : "正在连接词元API…"}</div>
            )}
        </div>
    );
}
