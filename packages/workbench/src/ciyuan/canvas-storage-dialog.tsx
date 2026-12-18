import { useCallback, useEffect, useState } from "react";
import { Download, HardDrive, LoaderCircle, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@infinite-canvas/plugin-sdk/ui/alert-dialog";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import {
    cleanupCanvasServerAssets,
    deleteCanvasServerAsset,
    fetchCanvasStorage,
    saveCanvasRetentionDays,
    type CiyuanCanvasAsset,
    type CiyuanCanvasStorage,
} from "./catalog";
import { createBrowserLegacySource, exportV020LegacyZip } from "./migrate-v020";
import { useCiyuanStore } from "./store";

export const RETENTION_OPTIONS = [1, 2];

export function clampRetentionDays(days?: number) {
    return Math.min(2, Math.max(1, Math.round(days || 2)));
}

export function CanvasStorageSettings({ signal, active = true }: { signal?: AbortSignal; active?: boolean }) {
    const setStorage = useCiyuanStore((state) => state.setStorage);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [storage, setLocalStorage] = useState<CiyuanCanvasStorage | null>(null);
    const [assets, setAssets] = useState<CiyuanCanvasAsset[]>([]);
    const [hasLegacyData, setHasLegacyData] = useState(false);

    const load = useCallback(async () => {
        if (signal?.aborted) return;
        setLoading(true);
        try {
            const [data, legacyExists] = await Promise.all([
                fetchCanvasStorage(),
                createBrowserLegacySource().exists().catch(() => false),
            ]);
            if (signal?.aborted) return;
            setLocalStorage(data.storage);
            setAssets(data.assets);
            setHasLegacyData(legacyExists);
            setStorage(data.storage);
        } catch (error) {
            if (!signal?.aborted) {
                toast.error(error instanceof Error ? error.message : "读取存储信息失败", workbenchMessageOptions.error);
            }
        } finally {
            if (!signal?.aborted) setLoading(false);
        }
    }, [setStorage, signal]);

    useEffect(() => {
        if (active) void load();
    }, [active, load]);

    const exportLegacy = async () => {
        setBusy(true);
        try {
            const exported = await exportV020LegacyZip();
            if (exported) {
                toast.success("旧版画布数据已打包导出", workbenchMessageOptions.success);
            } else {
                toast.info("本机未检测到旧版画布数据", workbenchMessageOptions.info);
            }
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "导出旧版数据失败", workbenchMessageOptions.error);
        } finally {
            setBusy(false);
        }
    };

    const changeRetention = async (days: number) => {
        setBusy(true);
        try {
            const next = await saveCanvasRetentionDays(days);
            setLocalStorage(next);
            setStorage(next);
            toast.success(`保留天数已改为 ${days} 天`, workbenchMessageOptions.success);
            await load();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "保存保留天数失败", workbenchMessageOptions.error);
        } finally {
            setBusy(false);
        }
    };

    const cleanup = async () => {
        setBusy(true);
        try {
            const result = await cleanupCanvasServerAssets();
            setLocalStorage(result.storage);
            setStorage(result.storage);
            toast.success(`已清理 ${result.deleted} 个素材，释放 ${formatBytes(result.freed)}`, workbenchMessageOptions.success);
            await load();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "清理失败", workbenchMessageOptions.error);
        } finally {
            setBusy(false);
        }
    };

    const removeAsset = async (name: string) => {
        setBusy(true);
        try {
            await deleteCanvasServerAsset(name);
            toast.success("已删除该素材", workbenchMessageOptions.success);
            await load();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "删除失败", workbenchMessageOptions.error);
        } finally {
            setBusy(false);
        }
    };

    const used = storage?.used_bytes || 0;
    const quota = storage?.quota_bytes || 0;
    const percent = quota > 0 ? Math.min(100, (used / quota) * 100) : 0;
    const now = Date.now() / 1000;

    if (loading) {
        return (
            <div className="flex justify-center py-8 text-sm text-muted-foreground">
                <LoaderCircle className="size-5 animate-spin" />
            </div>
        );
    }

    return (
        <div className="space-y-4 text-sm text-foreground">
            <div>
                <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
                    <span>服务器已用 {formatBytes(used)} / {formatBytes(quota)}</span>
                    <span>{percent.toFixed(0)}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div className={`h-full rounded-full ${percent >= 90 ? "bg-red-500" : "bg-blue-500"}`} style={{ width: `${percent}%` }} />
                </div>
                <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
                    共 {storage?.asset_count || 0} 个素材；超过 1 GB 时会先清理最早生成的素材，为新的生成腾出空间。
                </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">保留天数</span>
                <Select
                    value={String(clampRetentionDays(storage?.retention_days))}
                    disabled={busy}
                    onValueChange={(value) => void changeRetention(Number(value))}
                >
                    <SelectTrigger size="sm" className="w-28">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="z-[1400]">
                        {RETENTION_OPTIONS.map((days) => (
                            <SelectItem key={days} value={String(days)}>
                                {days} 天
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <span className="text-xs leading-5 text-muted-foreground">到期前可在下方查看剩余天数，最长 2 天。</span>
                <AlertDialog>
                    <AlertDialogTrigger asChild>
                        <Button type="button" size="xs" variant="destructive" disabled={busy}>
                            立即清理
                        </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>清理过期素材</AlertDialogTitle>
                            <AlertDialogDescription>将立即删除已过期的素材，确认继续？</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>取消</AlertDialogCancel>
                            <AlertDialogAction onClick={() => void cleanup()}>立即清理</AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            </div>

            <div>
                <div className="mb-2 text-xs text-muted-foreground">服务器素材（最近 50 个）</div>
                {assets.length ? (
                    <div className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                        {assets.map((asset) => {
                            const daysLeft = Math.ceil((asset.expires_at - now) / 86400);
                            return (
                                <div key={asset.name} className="flex items-center gap-2 px-2.5 py-2 text-xs">
                                    <span className="w-10 shrink-0 text-muted-foreground">{asset.kind}</span>
                                    <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">{asset.name}</span>
                                    <span className="w-16 shrink-0 text-right text-muted-foreground">{formatBytes(asset.bytes)}</span>
                                    <span className={`w-16 shrink-0 text-right ${!asset.pinned && daysLeft <= 1 ? "text-red-500" : "text-muted-foreground"}`}>
                                        {asset.pinned ? "项目引用" : `剩 ${Math.max(0, daysLeft)} 天`}
                                    </span>
                                    <button
                                        type="button"
                                        className="shrink-0 cursor-pointer text-muted-foreground transition hover:text-foreground"
                                        title="下载"
                                        onClick={() => window.open(asset.url, "_blank", "noopener,noreferrer")}
                                    >
                                        <Download className="size-3.5" />
                                    </button>
                                    <AlertDialog>
                                        <AlertDialogTrigger asChild>
                                            <button
                                                type="button"
                                                className="shrink-0 cursor-pointer text-muted-foreground transition hover:text-red-500"
                                                title="删除"
                                            >
                                                <Trash2 className="size-3.5" />
                                            </button>
                                        </AlertDialogTrigger>
                                        <AlertDialogContent>
                                            <AlertDialogHeader>
                                                <AlertDialogTitle>删除素材</AlertDialogTitle>
                                                <AlertDialogDescription>删除这个素材？引用它的画布会显示占位图。</AlertDialogDescription>
                                            </AlertDialogHeader>
                                            <AlertDialogFooter>
                                                <AlertDialogCancel>取消</AlertDialogCancel>
                                                <AlertDialogAction onClick={() => void removeAsset(asset.name)}>删除</AlertDialogAction>
                                            </AlertDialogFooter>
                                        </AlertDialogContent>
                                    </AlertDialog>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <p className="text-xs text-muted-foreground">服务器上还没有素材。</p>
                )}
            </div>

            {hasLegacyData ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
                    <div className="text-xs leading-5 text-muted-foreground">
                        检测到本机保留有旧版画布数据（原样未删，可随时备份导出）。
                    </div>
                    <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void exportLegacy()}>
                        <Download className="mr-1 size-3.5" />
                        导出旧版数据（ZIP）
                    </Button>
                </div>
            ) : null}

            <p className="text-xs leading-5 text-muted-foreground">
                浏览器本地缓存仅供加速显示，可以在浏览器设置里随时清除；服务器素材在保留期内始终可用。
            </p>
        </div>
    );
}

export function CanvasStorageDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    return (
        <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
            <DialogContent className="workbench-dialog max-h-[86dvh] overflow-y-auto sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                        <HardDrive className="size-4" />
                        存储与保留
                    </DialogTitle>
                </DialogHeader>
                <CanvasStorageSettings active={open} />
                <div className="flex justify-end">
                    <Button type="button" size="sm" variant="outline" onClick={onClose}>
                        关闭
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}

function formatBytes(bytes: number) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let value = bytes;
    let index = 0;
    while (value >= 1024 && index < units.length - 1) {
        value /= 1024;
        index += 1;
    }
    return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}
