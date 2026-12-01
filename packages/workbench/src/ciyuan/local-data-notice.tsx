import { Info, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useCiyuanStore } from "./store";

const DISMISS_KEY = "ciyuan-canvas:local-data-notice-dismissed";

export function LocalDataNotice({ className = "" }: { className?: string }) {
    const retentionDays = useCiyuanStore((state) => state.storage?.retention_days);
    const [dismissed, setDismissed] = useState(() => typeof window !== "undefined" && window.sessionStorage.getItem(DISMISS_KEY) === "1");

    if (dismissed) return null;

    const dismiss = () => {
        window.sessionStorage.setItem(DISMISS_KEY, "1");
        setDismissed(true);
    };

    const days = retentionDays ?? 7;

    return (
        <div
            role="status"
            className={`inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-amber-900 dark:text-amber-200 ${className}`}
        >
            <Info className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">
                参考素材与生成素材保存在服务器，按设置保留 {days} 天（账户菜单「存储与保留」可调整，最多 30 天）；画布项目同步保存在服务器，本机缓存可随时清理。
            </span>
            <Link className="shrink-0 font-medium underline underline-offset-2" to="/assets">
                去我的资产
            </Link>
            <button
                type="button"
                className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-amber-700 transition hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/50"
                aria-label="关闭提示"
                title="关闭提示"
                onClick={dismiss}
            >
                <X className="size-3.5" aria-hidden="true" />
            </button>
        </div>
    );
}
