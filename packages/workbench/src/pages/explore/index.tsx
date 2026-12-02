import { Compass } from "lucide-react";
import { useCallback } from "react";
import { useNavigate } from "react-router-dom";

import { buildShowcaseCreateUrl, type CiyuanShowcaseItem } from "@workbench/ciyuan/showcase";
import { CiyuanShowcaseFeed } from "@workbench/ciyuan/showcase-feed";

export default function ExplorePage() {
    const navigate = useNavigate();

    const handleUseSameStyle = useCallback(
        (item: CiyuanShowcaseItem) => {
            navigate(buildShowcaseCreateUrl(item));
        },
        [navigate],
    );

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
            <main className="thin-scrollbar min-h-0 flex-1 overflow-y-auto bg-background bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] px-5 py-7 [background-size:16px_16px] sm:px-8 lg:py-9 dark:bg-[radial-gradient(rgba(245,245,244,.16)_1px,transparent_1px)]">
                <div className="mx-auto max-w-7xl">
                    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
                        <div>
                            <div className="flex items-center gap-2">
                                <Compass className="size-6 text-primary" />
                                <h1 className="text-2xl font-semibold tracking-tight">探索广场</h1>
                            </div>
                            <p className="mt-1 text-sm text-muted-foreground">
                                浏览本站精选视频与图片创作，悬停预览动态效果，一键复制提示词或做同款
                            </p>
                        </div>
                    </header>

                    <CiyuanShowcaseFeed mode="explore" onUseSameStyle={handleUseSameStyle} />
                </div>
            </main>
        </div>
    );
}
