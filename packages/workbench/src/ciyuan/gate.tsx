import { useEffect, type ReactNode } from "react";
import { toast } from "sonner";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { getCiyuanDatabaseUserId } from "@workbench/startup/ciyuan";
import { CanvasMcpBridge } from "@workbench/components/agent/canvas-mcp-bridge";
import { BrandLogo } from "./brand-logo";
import { resumeImageAttempts } from "./image-attempts";
import { convertLegacyServerProjects, migrateV020LocalData } from "./migrate-v020";
import { ensureDefaultPresetProject } from "./preset-workflow";
import { pullAndMergeCanvasProjects, startCanvasProjectSync } from "./project-sync";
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
        let cancelled = false;
        const stopSync = startCanvasProjectSync();
        void (async () => {
            if (userId !== undefined) {
                const migration = await migrateV020LocalData({ userId }).catch((error) => {
                    console.warn("[ciyuan] v0.20 本地数据迁移失败", error);
                    return null;
                });
                if (!cancelled && migration && migration.projects.migrated > 0) {
                    const failHint = migration.projects.failed.length > 0
                        ? `；${migration.projects.failed.length} 项未能转换，旧数据已原样保留，可在「存储管理」导出`
                        : "";
                    toast.success(
                        `已将旧版 ${migration.projects.migrated} 个画布项目迁移到新版${failHint}`,
                        workbenchMessageOptions.success,
                    );
                } else if (!cancelled && migration && migration.projects.failed.length > 0) {
                    toast.warning(
                        `${migration.projects.failed.length} 个旧版项目未能转换，旧数据已原样保留，可在「存储管理」导出`,
                        workbenchMessageOptions.warning,
                    );
                }
            }
            if (cancelled) return;
            await pullAndMergeCanvasProjects().catch(() => undefined);
            if (cancelled) return;
            await convertLegacyServerProjects().catch((error) => {
                console.warn("[ciyuan] 服务端旧版项目转换失败", error);
                return null;
            });
            if (cancelled) return;
            await ensureDefaultPresetProject();
            if (cancelled) return;
            const recovered = await resumeImageAttempts().catch(() => 0);
            if (!cancelled && recovered > 0) {
                toast.success(`已恢复 ${recovered} 张中断的生成图片到「我的资产」`, workbenchMessageOptions.success);
            }
        })();
        const syncDeletions = () => {
            if (document.visibilityState === "visible") {
                void pullAndMergeCanvasProjects({ deletionsOnly: true }).catch(() => undefined);
            }
        };
        const timer = window.setInterval(() => {
            if (document.visibilityState !== "visible") return;
            void refresh(true);
            syncDeletions();
        }, 60_000);
        document.addEventListener("visibilitychange", syncDeletions);
        return () => {
            cancelled = true;
            stopSync();
            document.removeEventListener("visibilitychange", syncDeletions);
            window.clearInterval(timer);
        };
    }, [refresh, status, userId]);

    useEffect(() => {
        if (status !== "unauthenticated") return;
        const redirect = `${window.location.pathname}${window.location.search}`;
        window.location.replace(`/sign-in?redirect=${encodeURIComponent(redirect)}`);
    }, [status]);

    if (status === "ready") return (
        <>
            <CanvasMcpBridge />
            {children}
        </>
    );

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
