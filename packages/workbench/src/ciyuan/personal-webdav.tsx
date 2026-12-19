import { useEffect, useRef, useState } from "react";
import { Download, LoaderCircle, Trash2, Upload, Wifi } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { useCiyuanStore } from "./store";
import { testWebdavConnection, type WebdavProfile } from "./webdav-client";
import { forgetWebdavProfile, readWebdavProfile, rememberWebdavProfile } from "./webdav-profile";

type Action = "test" | "backup" | "restore";

function PersonalWebdavForm({ owner, signal }: { owner: number; signal: AbortSignal }) {
    const [config, setConfig] = useState<WebdavProfile>(() => readWebdavProfile(owner));
    const [busy, setBusy] = useState<Action | null>(null);
    const [status, setStatus] = useState("");
    const operation = useRef<AbortController | null>(null);

    useEffect(() => {
        const cancel = () => operation.current?.abort();
        if (signal.aborted) cancel();
        else signal.addEventListener("abort", cancel, { once: true });
        const unsubscribe = useCiyuanStore.subscribe((state) => {
            if (state.user?.id !== owner || state.status !== "ready") cancel();
        });
        const onStorage = (event: StorageEvent) => {
            if (event.key === "ciyuan-canvas-owner" && event.newValue !== String(owner)) {
                cancel();
                void useCiyuanStore.getState().refresh();
            }
        };
        window.addEventListener("storage", onStorage);
        return () => {
            cancel();
            signal.removeEventListener("abort", cancel);
            unsubscribe();
            window.removeEventListener("storage", onStorage);
        };
    }, [owner, signal]);

    const change = (field: keyof WebdavProfile, value: string) => {
        setStatus("");
        setConfig((previous) => ({
            ...previous,
            ...(field === "url" || field === "username" ? { password: "" } : {}),
            ...(field !== "password" ? { lastSyncedAt: "" } : {}),
            [field]: value,
        }));
    };

    const run = async (action: Action) => {
        if (operation.current) return;
        if (localStorage.getItem("ciyuan-canvas-owner") !== String(owner)) {
            await useCiyuanStore.getState().refresh();
            return;
        }
        const controller = new AbortController();
        operation.current = controller;
        const combinedSignal = AbortSignal.any([signal, controller.signal]);
        const profile: WebdavProfile = { ...config };
        setBusy(action);
        setStatus("");
        try {
            let resultText = "WebDAV 连接可用";
            if (action === "test") {
                await testWebdavConnection(profile, combinedSignal);
            } else {
                const { backupToWebdav, restoreFromWebdav } = await import("./personal-backup");
                combinedSignal.throwIfAborted();
                const transfer = action === "backup" ? backupToWebdav : restoreFromWebdav;
                const result = await transfer(
                    profile,
                    (event) => {
                        if (!combinedSignal.aborted) {
                            setStatus(event.total ? `${event.stage} · ${event.current ?? 0}/${event.total}` : event.stage);
                        }
                    },
                    combinedSignal,
                );
                profile.lastSyncedAt = result.syncedAt;
                const records = result.imageLogs + result.videoLogs + result.audioLogs + result.model3dLogs;
                resultText = `${action === "backup" ? "备份完成" : "恢复完成"}，${result.projects} 个画布、${result.assets} 个资产、${records} 条生成记录，${result.files} 个媒体文件。`;
                if (result.missingFiles) resultText += ` ${result.missingFiles} 个媒体文件未能随备份传输。`;
            }
            combinedSignal.throwIfAborted();
            rememberWebdavProfile(owner, profile);
            setConfig(profile);
            setStatus(resultText);
            toast.success(resultText, workbenchMessageOptions.success);
        } catch (error) {
            if (!combinedSignal.aborted) {
                const text = error instanceof Error ? error.message : "WebDAV 操作失败";
                setStatus(text);
                toast.error(text, workbenchMessageOptions.error);
            }
        } finally {
            if (operation.current === controller) operation.current = null;
            setBusy(null);
        }
    };

    const forget = () => {
        operation.current?.abort();
        forgetWebdavProfile(owner);
        setConfig(readWebdavProfile(owner));
        setStatus("");
        toast.success("已清除此账号的网盘连接设置", workbenchMessageOptions.success);
    };

    const origin = typeof window !== "undefined" ? window.location.origin : "https://ciyuanweb.cn";

    return (
        <div className="max-w-2xl space-y-5 text-sm">
            <p className="text-xs leading-5 text-muted-foreground">
                {`浏览器直连你的 HTTPS WebDAV 地址。请在网盘的跨域访问（CORS）中允许本站来源 ${origin}，放行 OPTIONS、PROPFIND、MKCOL、GET、HEAD、PUT 方法，以及 Authorization、Depth、Content-Type 请求头。`}
            </p>
            <div className="grid gap-4 md:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                    <label htmlFor="ciyuan-webdav-url" className="block text-sm font-medium">WebDAV 地址</label>
                    <Input
                        id="ciyuan-webdav-url"
                        value={config.url}
                        disabled={busy !== null}
                        placeholder="https://nas.example.com/dav"
                        onChange={(event) => change("url", event.target.value)}
                    />
                </div>
                <div className="min-w-0 space-y-1.5">
                    <label htmlFor="ciyuan-webdav-dir" className="block text-sm font-medium">远程目录</label>
                    <Input
                        id="ciyuan-webdav-dir"
                        value={config.directory}
                        disabled={busy !== null}
                        placeholder="ciyuan-canvas"
                        onChange={(event) => change("directory", event.target.value)}
                    />
                </div>
                <div className="min-w-0 space-y-1.5">
                    <label htmlFor="ciyuan-webdav-user" className="block text-sm font-medium">用户名</label>
                    <Input
                        id="ciyuan-webdav-user"
                        value={config.username}
                        disabled={busy !== null}
                        autoComplete="username"
                        onChange={(event) => change("username", event.target.value)}
                    />
                </div>
                <div className="min-w-0 space-y-1.5">
                    <label htmlFor="ciyuan-webdav-pass" className="block text-sm font-medium">密码 / 应用专用密码</label>
                    <Input
                        id="ciyuan-webdav-pass"
                        type="password"
                        value={config.password}
                        disabled={busy !== null}
                        autoComplete="current-password"
                        onChange={(event) => change("password", event.target.value)}
                    />
                </div>
            </div>
            <div className="space-y-1 text-xs leading-5 text-muted-foreground">
                <p>请使用网盘的应用专用密码。密码仅在当前设置页使用，连接成功后只在本机记住地址、用户名和目录。</p>
                <p>备份包括此账号的画布、我的资产、已结束的生成记录以及引用媒体（兼容恢复旧版备份）。恢复时默认生成新副本并同步到云端，保留已有项目与修改。</p>
                {config.lastSyncedAt ? (
                    <p>{`上次备份或恢复 ${new Date(config.lastSyncedAt).toLocaleString("zh-CN")}`}</p>
                ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void run("test")}>
                    {busy === "test" ? <LoaderCircle className="size-4 animate-spin" /> : <Wifi className="size-4" />}
                    测试连接
                </Button>
                <Button type="button" size="sm" disabled={busy !== null} onClick={() => void run("backup")}>
                    {busy === "backup" ? <LoaderCircle className="size-4 animate-spin" /> : <Upload className="size-4" />}
                    备份到网盘
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void run("restore")}>
                    {busy === "restore" ? <LoaderCircle className="size-4 animate-spin" /> : <Download className="size-4" />}
                    从网盘恢复
                </Button>
                <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={forget}>
                    <Trash2 className="size-4" />
                    清除连接设置
                </Button>
            </div>
            {status ? (
                <p role="status" className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs leading-5 text-foreground">
                    {status}
                </p>
            ) : null}
        </div>
    );
}

export function PersonalWebdavSettings({ signal }: { signal: AbortSignal }) {
    const owner = useCiyuanStore((state) => state.user?.id);
    if (!owner) return <p className="text-sm text-muted-foreground">请先登录后使用个人网盘备份。</p>;
    return <PersonalWebdavForm key={owner} owner={owner} signal={signal} />;
}
