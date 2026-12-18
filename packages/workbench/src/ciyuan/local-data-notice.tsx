import { Info, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

const DISMISS_KEY = "ciyuan-canvas:local-data-notice-dismissed";

export function LocalDataNotice({ className = "" }: { className?: string }) {
    const [dismissed, setDismissed] = useState(() => typeof window !== "undefined" && window.sessionStorage.getItem(DISMISS_KEY) === "1");

    if (dismissed) return null;

    const dismiss = () => {
        window.sessionStorage.setItem(DISMISS_KEY, "1");
        setDismissed(true);
    };

    return (
        <div
            role="status"
            className={`inline-flex max-w-full flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border border-amber-300/80 bg-amber-50/90 px-3 py-1.5 text-base font-semibold leading-6 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-100 ${className}`}
        >
            <Info className="size-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            <span className="leading-6">
                参考素材与生成素材保存在服务器，按设置最大保留 2 天（账户菜单「存储与保留」可调整，最多 2 天）；画布项目同步保存在服务器，本机缓存可随时清理。
            </span>
            <Link className="shrink-0 font-semibold underline underline-offset-2" to="/assets">
                去我的资产
            </Link>
            <button
                type="button"
                className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-amber-700 transition hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/50"
                aria-label="关闭提示"
                title="关闭提示"
                onClick={dismiss}
            >
                <X className="size-4" aria-hidden="true" />
            </button>
        </div>
    );
}
