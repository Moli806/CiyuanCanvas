import { useMemo } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { Copy, RefreshCw, ShieldAlert, Sparkles, Terminal, Trash2 } from "lucide-react";

import { AgentBeam } from "@workbench/components/agent/agent-beam";
import { buildCiyuanMcpConfigs } from "@workbench/ciyuan/mcp";
import { useCiyuanStore } from "@workbench/ciyuan/store";
import { useCopyText } from "@workbench/hooks/use-copy-text";
import { useCanvasMcpStore } from "@workbench/stores/use-canvas-mcp-store";
import "./config-network.css";

function formatLastUsed(iso: string | null): string {
    if (!iso) return "尚未使用";
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return "尚未使用";
    return new Date(ts).toLocaleString("zh-CN", { hour12: false });
}

export function ConfigExternalAgent() {
    const copyText = useCopyText();
    const userId = useCiyuanStore((state) => state.user?.id ?? null);
    const loading = useCanvasMcpStore((state) => state.loading);
    const hasToken = useCanvasMcpStore((state) => state.hasToken);
    const tokenPrefix = useCanvasMcpStore((state) => state.tokenPrefix);
    const enabled = useCanvasMcpStore((state) => state.enabled);
    const lastUsedAt = useCanvasMcpStore((state) => state.lastUsedAt);
    const endpoint = useCanvasMcpStore((state) => state.endpoint);
    const onlineClients = useCanvasMcpStore((state) => state.onlineClients);
    const revealedToken = useCanvasMcpStore((state) => state.revealedToken);
    const connected = useCanvasMcpStore((state) => state.connected);
    const error = useCanvasMcpStore((state) => state.error);
    const allowGeneration = useCanvasMcpStore((state) => state.allowGeneration);

    const configs = useMemo(
        () => buildCiyuanMcpConfigs(endpoint, revealedToken || undefined),
        [endpoint, revealedToken],
    );

    const statusText = !hasToken
        ? "未开启云端 MCP"
        : !enabled
            ? "云端 MCP 已停用"
            : connected
                ? "词元云端 MCP 已就绪"
                : error
                    ? "云端连接重连中"
                    : "正在连接云端画布…";

    const dotClass = !hasToken || !enabled
        ? "bg-muted-foreground/50"
        : connected
            ? "bg-emerald-500"
            : "animate-pulse bg-amber-500";

    const textClass = !hasToken || !enabled
        ? "text-muted-foreground"
        : connected
            ? "text-emerald-600 dark:text-emerald-400"
            : "text-amber-600 dark:text-amber-400";

    return (
        <div className="agent-connection settings-network generation-workspace-controls flex flex-col gap-4">
            <AgentBeam />

            <div className="rounded-xl border border-border/70 bg-muted/25 p-3 text-xs leading-5 text-muted-foreground">
                无需在电脑安装客户端或 Node.js。开启后把下方配置复制给 Codex、Claude Code 或 Antigravity，保持本画布网页打开，AI 就能直接连上词元账号与模型来操作这张画布。
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                    <p role="status" className={`flex items-center gap-2 text-sm font-medium ${textClass}`}>
                        <span className={`size-2 rounded-full ${dotClass}`} />
                        {statusText}
                    </p>
                    <p className="text-xs text-muted-foreground">
                        在线画布页：{connected ? Math.max(1, onlineClients.length) : onlineClients.length} 个 · 最近调用：{formatLastUsed(lastUsedAt)}
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    {!hasToken ? (
                        <Button
                            type="button"
                            size="sm"
                            disabled={loading}
                            onClick={() => void useCanvasMcpStore.getState().enableOrGenerate(userId)}
                        >
                            <Sparkles aria-hidden className="size-3.5" />
                            开启并生成密钥
                        </Button>
                    ) : (
                        <>
                            <Button
                                type="button"
                                variant={enabled ? "outline" : "default"}
                                size="sm"
                                disabled={loading}
                                onClick={() => void useCanvasMcpStore.getState().setEnabled(!enabled)}
                            >
                                {enabled ? "停用" : "启用"}
                            </Button>
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={loading}
                                title="重新生成新密钥，旧密钥将立即失效"
                                onClick={() => void useCanvasMcpStore.getState().rotateToken()}
                            >
                                <RefreshCw aria-hidden className="size-3.5" />
                                重置密钥
                            </Button>
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={loading}
                                title="删除当前云端 MCP 密钥"
                                aria-label="删除密钥"
                                onClick={() => void useCanvasMcpStore.getState().deleteToken()}
                            >
                                <Trash2 aria-hidden className="size-3.5" />
                            </Button>
                        </>
                    )}
                </div>
            </div>

            {error && (
                <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
                    {error}
                </div>
            )}

            {hasToken && (
                <section className="flex flex-col gap-2 rounded-xl border border-border/70 bg-muted/20 p-3">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-foreground">
                            {revealedToken ? "新生成的专属密钥（请立即保存）" : "当前密钥"}
                        </span>
                        {revealedToken ? (
                            <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                onClick={() => void copyText(revealedToken, "MCP 密钥已复制")}
                            >
                                <Copy aria-hidden className="size-3.5" />
                                复制密钥
                            </Button>
                        ) : (
                            <span className="font-mono text-xs text-muted-foreground">{tokenPrefix || "cmcp_***"}</span>
                        )}
                    </div>
                    {revealedToken ? (
                        <>
                            <code className="block break-all rounded-lg bg-background/80 px-2.5 py-2 font-mono text-xs text-emerald-600 dark:text-emerald-400">
                                {revealedToken}
                            </code>
                            <p className="text-[11px] leading-4 text-muted-foreground">
                                为保障账号安全，完整密钥仅本次展示；刷新页面后将只保留前缀提示。如果遗忘，点「重置密钥」即可重新生成。
                            </p>
                        </>
                    ) : (
                        <p className="text-[11px] leading-4 text-muted-foreground">
                            已生成密钥并加密托管在服务端。需要查看完整密钥或更换设备接入时，点击「重置密钥」即可重新获取。
                        </p>
                    )}
                </section>
            )}

            <div className="flex items-start justify-between gap-3 rounded-xl border border-border/70 bg-muted/20 p-3">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <label htmlFor="ciyuan-mcp-allow-generation" className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                        <ShieldAlert aria-hidden className="size-3.5 text-amber-500" />
                        允许外部 AI 自动触发生成（消耗额度）
                    </label>
                    <p className="text-[11px] leading-4 text-muted-foreground">
                        默认关闭防误触。关闭时，AI 仍可查看画布、读写文本节点与整理连线，但无法自动提交付费生图或视频任务。
                    </p>
                </div>
                <Switch
                    id="ciyuan-mcp-allow-generation"
                    checked={allowGeneration}
                    onCheckedChange={(checked) => useCanvasMcpStore.getState().setAllowGeneration(userId, checked)}
                />
            </div>

            <div className="flex flex-wrap gap-2">
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    onClick={() => void copyText(configs.assistantPrompt, "已复制 AI 连接指令")}
                >
                    <Copy aria-hidden className="size-3.5" />
                    复制给 AI 的配置指令
                </Button>
            </div>

            <section className="flex min-w-0 flex-col gap-1.5" aria-labelledby="ciyuan-mcp-json-heading">
                <div className="flex items-center justify-between gap-2">
                    <h3 id="ciyuan-mcp-json-heading" className="text-xs font-semibold">
                        通用 JSON（Cursor / Antigravity / Claude Code）
                    </h3>
                    <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => void copyText(configs.jsonConfig, "JSON 配置已复制")}
                    >
                        <Copy aria-hidden className="size-3.5" />
                        复制 JSON
                    </Button>
                </div>
                <pre className="whitespace-pre-wrap break-all rounded-lg border border-border/60 bg-muted/30 p-2.5 text-[11px] leading-5">
                    {configs.jsonConfig}
                </pre>
            </section>

            <section className="flex min-w-0 flex-col gap-1.5" aria-labelledby="ciyuan-mcp-claude-heading">
                <div className="flex items-center justify-between gap-2">
                    <h3 id="ciyuan-mcp-claude-heading" className="flex items-center gap-1.5 text-xs font-semibold">
                        <Terminal aria-hidden className="size-3.5" />
                        Claude Code 终端命令
                    </h3>
                    <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => void copyText(configs.claudeCommand, "Claude Code 命令已复制")}
                    >
                        <Copy aria-hidden className="size-3.5" />
                        复制命令
                    </Button>
                </div>
                <pre className="whitespace-pre-wrap break-all rounded-lg border border-border/60 bg-muted/30 p-2.5 text-[11px] leading-5">
                    {configs.claudeCommand}
                </pre>
            </section>

            <section className="flex min-w-0 flex-col gap-1.5" aria-labelledby="ciyuan-mcp-codex-heading">
                <div className="flex items-center justify-between gap-2">
                    <h3 id="ciyuan-mcp-codex-heading" className="text-xs font-semibold">
                        Codex（config.toml）
                    </h3>
                    <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => void copyText(configs.codexToml, "Codex 配置已复制")}
                    >
                        <Copy aria-hidden className="size-3.5" />
                        复制 Codex 配置
                    </Button>
                </div>
                <pre className="whitespace-pre-wrap break-all rounded-lg border border-border/60 bg-muted/30 p-2.5 text-[11px] leading-5">
                    {configs.codexToml}
                </pre>
            </section>
        </div>
    );
}
