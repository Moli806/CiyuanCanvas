import { useState } from "react";
import { DropdownMenu } from "radix-ui";
import { BookOpen, Database, HardDrive, House, KeyRound, LogOut, RefreshCw, ShieldCheck, UserRound, Wallet } from "lucide-react";
import { DOCS_URL } from "@workbench/constant/env";
import { storageInspection } from "@workbench/services/storage-inspection/runtime";
import { canvasThemes } from "@workbench/lib/canvas-theme";
import { formatStorageBytes } from "@workbench/lib/local-storage-utils";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import { CanvasStorageDialog } from "./canvas-storage-dialog";
import { useCiyuanStore } from "./store";
import { buildSecurityCenterUrl, resolveUserRealNameSummary } from "./user-security";

export function CiyuanUserActions({ variant = "default" }: { variant?: "default" | "canvas" }) {
    const theme = useThemeStore((state) => state.theme);
    const user = useCiyuanStore((state) => state.user);
    const quotaPerUnit = useCiyuanStore((state) => state.quotaPerUnit);
    const refresh = useCiyuanStore((state) => state.refresh);
    const logout = useCiyuanStore((state) => state.logout);
    const canvasTheme = canvasThemes[theme];
    const balance = user ? user.quota / (quotaPerUnit || 1) : 0;
    const displayName = user?.display_name || user?.username || "账户";
    const realName = resolveUserRealNameSummary(user);
    const [menuOpen, setMenuOpen] = useState(false);
    const [usage, setUsage] = useState<{ contentBytes: number; totalBytes: number | null } | null>(null);
    const [usageLoading, setUsageLoading] = useState(false);
    const [storageOpen, setStorageOpen] = useState(false);

    const loadUsage = async () => {
        setUsageLoading(true);
        try {
            const snapshot = await storageInspection.usage();
            setUsage({ contentBytes: snapshot.contentBytes, totalBytes: snapshot.totalBytes });
        } catch {
            setUsage(null);
        } finally {
            setUsageLoading(false);
        }
    };

    const storageLabel = usage
        ? `本地缓存：${formatStorageBytes(usage.contentBytes)} / ${usage.totalBytes ? formatStorageBytes(usage.totalBytes) : "—"}`
        : usageLoading
            ? "本地存储：读取中…"
            : "本地存储：不可用";

    const menuItemClass = "flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none select-none data-highlighted:bg-accent";
    const returnTo = typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/canvas";
    const securityHref = buildSecurityCenterUrl(returnTo);
    const realNameHref = buildSecurityCenterUrl(returnTo, "realname");

    return (
        <div className="inline-flex shrink-0 items-center">
            <DropdownMenu.Root
                open={menuOpen}
                onOpenChange={(open) => {
                    setMenuOpen(open);
                    if (open) {
                        void refresh(true);
                        void loadUsage();
                    }
                }}
            >
                <DropdownMenu.Trigger asChild>
                    <button
                        type="button"
                        aria-label={displayName}
                        className="inline-flex h-8 max-w-[240px] cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-sm transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                        style={{
                            background: variant === "canvas" ? canvasTheme.node.fill : undefined,
                            color: variant === "canvas" ? canvasTheme.node.text : undefined,
                        }}
                    >
                        <UserRound className="size-3.5 shrink-0" />
                        <span className="hidden max-w-[110px] truncate sm:inline">{displayName}</span>
                        <span className="hidden shrink-0 text-[11px] opacity-70 sm:inline">{formatBalance(balance)}</span>
                    </button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                    <DropdownMenu.Content
                        align="end"
                        sideOffset={6}
                        className="workbench-dialog z-[1050] min-w-52 rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg"
                    >
                        <div className="px-2.5 py-1.5">
                            <div className="mb-1 max-w-56 truncate text-sm font-medium sm:hidden">{displayName}</div>
                            <div className="text-xs text-muted-foreground">账户余额</div>
                            <div className="mt-0.5 text-base font-semibold tabular-nums">{formatBalance(balance)}</div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                <a
                                    href={realNameHref}
                                    onClick={() => setMenuOpen(false)}
                                    title={realName.verified ? "查看或管理实名认证" : "前往完成实名认证"}
                                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium no-underline transition-opacity hover:opacity-85 ${
                                        realName.verified
                                            ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
                                            : "bg-amber-500/12 text-amber-700 dark:text-amber-400"
                                    }`}
                                >
                                    {realName.label}
                                </a>
                                {realName.maskedName ? (
                                    <span className="max-w-28 truncate text-[11px] text-muted-foreground">{realName.maskedName}</span>
                                ) : null}
                            </div>
                            {realName.companyName ? (
                                <div className="mt-1 max-w-52 truncate text-xs text-muted-foreground" title={realName.companyName}>
                                    {realName.companyName}
                                </div>
                            ) : null}
                        </div>
                        <DropdownMenu.Item className={menuItemClass} onSelect={() => void refresh(true)}>
                            <RefreshCw className="size-4" />
                            <span>刷新余额</span>
                        </DropdownMenu.Item>
                        <div className="flex items-center gap-2 px-2.5 py-1.5 text-xs text-muted-foreground">
                            <HardDrive className="size-3.5 shrink-0" />
                            <span>{storageLabel}</span>
                        </div>
                        <DropdownMenu.Item className={menuItemClass} onSelect={() => setStorageOpen(true)}>
                            <Database className="size-4" />
                            <span>存储与保留</span>
                        </DropdownMenu.Item>
                        <DropdownMenu.Separator className="my-1 h-px bg-border" />
                        <DropdownMenu.Item className={menuItemClass} onSelect={() => window.location.assign("/wallet")}>
                            <Wallet className="size-4" />
                            <span>钱包充值</span>
                        </DropdownMenu.Item>
                        <DropdownMenu.Item className={menuItemClass} onSelect={() => window.location.assign("/keys")}>
                            <KeyRound className="size-4" />
                            <span>密钥管理</span>
                        </DropdownMenu.Item>
                        <DropdownMenu.Item asChild className={menuItemClass}>
                            <a href={securityHref}>
                                <ShieldCheck className="size-4 shrink-0" />
                                <div className="flex min-w-0 flex-col">
                                    <span>账号安全与实名</span>
                                    <span className="text-[11px] leading-tight text-muted-foreground">改密码 / 绑邮箱 / 实名认证</span>
                                </div>
                            </a>
                        </DropdownMenu.Item>
                        <DropdownMenu.Item className={menuItemClass} onSelect={() => window.location.assign("/")}>
                            <House className="size-4" />
                            <span>返回词元主站</span>
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                            className={menuItemClass}
                            onSelect={() => window.open(DOCS_URL, "_blank", "noopener,noreferrer")}
                        >
                            <BookOpen className="size-4" />
                            <span>使用文档</span>
                        </DropdownMenu.Item>
                        <DropdownMenu.Separator className="my-1 h-px bg-border" />
                        <DropdownMenu.Item
                            className={`${menuItemClass} text-destructive`}
                            onSelect={() => void logout()}
                        >
                            <LogOut className="size-4" />
                            <span>退出登录</span>
                        </DropdownMenu.Item>
                    </DropdownMenu.Content>
                </DropdownMenu.Portal>
            </DropdownMenu.Root>
            <CanvasStorageDialog open={storageOpen} onClose={() => setStorageOpen(false)} />
        </div>
    );
}

function formatBalance(balance: number) {
    return `$${balance.toFixed(2)}`;
}
