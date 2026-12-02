import { Film, Image, LayoutGrid, LoaderCircle, Play, RefreshCw, Search, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ModelBrandIcon } from "./model-brand-icon";
import {
    cloneShowcaseCanvasProject,
    fetchCiyuanShowcaseItems,
    filterAndSortShowcaseItems,
    getShowcaseMediaUrl,
    getTopShowcaseModels,
    type CiyuanShowcaseItem,
    type CiyuanShowcaseTab,
} from "./showcase";
import { CiyuanShowcaseDetailDialog } from "./showcase-detail-dialog";

const TABS: Array<{ id: CiyuanShowcaseTab; label: string }> = [
    { id: "featured", label: "精选" },
    { id: "video", label: "视频" },
    { id: "image", label: "图片" },
];

export function CiyuanShowcaseFeed({
    mode,
    onUseSameStyle,
    className,
}: {
    mode: "home" | "explore";
    onUseSameStyle: (item: CiyuanShowcaseItem) => void;
    className?: string;
}) {
    const navigate = useNavigate();
    const pageSize = mode === "home" ? 16 : 24;
    const [items, setItems] = useState<CiyuanShowcaseItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<CiyuanShowcaseTab>("featured");
    const [query, setQuery] = useState("");
    const [selectedModel, setSelectedModel] = useState("");
    const [visibleCount, setVisibleCount] = useState(pageSize);
    const [detailItem, setDetailItem] = useState<CiyuanShowcaseItem | null>(null);
    const [cloningId, setCloningId] = useState<number | null>(null);

    const handleCloneCanvas = useCallback(
        async (item: CiyuanShowcaseItem) => {
            if (cloningId !== null) return;
            setCloningId(item.id);
            try {
                const newId = await cloneShowcaseCanvasProject(item);
                setDetailItem(null);
                toast.success(`已复刻画布「${item.title}」`, workbenchMessageOptions.success);
                navigate(`/canvas/${encodeURIComponent(newId)}`);
            } catch (err) {
                console.error("[showcase] clone canvas failed", err);
                toast.error(err instanceof Error ? err.message : "复刻画布失败，请重试", workbenchMessageOptions.error);
            } finally {
                setCloningId(null);
            }
        },
        [cloningId, navigate],
    );

    const load = useCallback(async (force = false) => {
        setLoading(true);
        setError(null);
        try {
            const data = await fetchCiyuanShowcaseItems(force);
            setItems(data);
        } catch (err) {
            setError(err instanceof Error ? err.message : "作品加载失败");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load(false);
    }, [load]);

    useEffect(() => {
        setVisibleCount(pageSize);
    }, [tab, query, selectedModel, pageSize]);

    const counts = useMemo(() => {
        let video = 0;
        let image = 0;
        for (const item of items) {
            if (item.category === "video") video += 1;
            else if (item.category === "image") image += 1;
        }
        return { all: video + image, video, image };
    }, [items]);

    const topModels = useMemo(() => {
        if (mode !== "explore") return [];
        return getTopShowcaseModels(items, 8);
    }, [items, mode]);

    const filtered = useMemo(
        () => filterAndSortShowcaseItems(items, { tab, query, model: selectedModel }),
        [items, tab, query, selectedModel],
    );

    const visibleItems = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
    const hasMore = visibleItems.length < filtered.length;

    return (
        <section className={cn("w-full", className)}>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                    {TABS.map((item) => {
                        const active = tab === item.id;
                        const count = item.id === "featured" ? counts.all : item.id === "video" ? counts.video : counts.image;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => setTab(item.id)}
                                className={cn(
                                    "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors",
                                    active
                                        ? "bg-foreground text-background shadow-xs"
                                        : "bg-card text-muted-foreground ring-1 ring-border/70 hover:text-foreground",
                                )}
                            >
                                {item.id === "featured" ? <Sparkles className="size-3.5" /> : item.id === "video" ? <Film className="size-3.5" /> : <Image className="size-3.5" />}
                                <span>{item.label}</span>
                                {count > 0 ? <span className={cn("text-xs tabular-nums", active ? "opacity-75" : "opacity-60")}>{count}</span> : null}
                            </button>
                        );
                    })}
                </div>

                <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="搜索作品标题、提示词或模型…"
                        aria-label="搜索作品"
                        className="h-9 rounded-full bg-card pr-8 pl-9 text-sm"
                    />
                    {query ? (
                        <button
                            type="button"
                            aria-label="清空搜索"
                            onClick={() => setQuery("")}
                            className="absolute top-1/2 right-2.5 grid size-5 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                            <X className="size-3.5" />
                        </button>
                    ) : null}
                </div>
            </div>

            {mode === "explore" && topModels.length > 0 ? (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <button
                        type="button"
                        onClick={() => setSelectedModel("")}
                        className={cn(
                            "rounded-full px-3 py-1 text-xs transition-colors",
                            !selectedModel
                                ? "bg-primary/15 font-medium text-primary ring-1 ring-primary/30"
                                : "bg-muted/60 text-muted-foreground hover:text-foreground",
                        )}
                    >
                        全部模型
                    </button>
                    {topModels.map((entry) => {
                        const active = selectedModel === entry.name;
                        return (
                            <button
                                key={entry.name}
                                type="button"
                                onClick={() => setSelectedModel(active ? "" : entry.name)}
                                className={cn(
                                    "rounded-full px-3 py-1 text-xs transition-colors",
                                    active
                                        ? "bg-primary/15 font-medium text-primary ring-1 ring-primary/30"
                                        : "bg-muted/60 text-muted-foreground hover:text-foreground",
                                )}
                            >
                                {entry.name}
                            </button>
                        );
                    })}
                </div>
            ) : null}

            {loading ? (
                <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {Array.from({ length: 8 }).map((_, idx) => (
                        <div key={idx} className="overflow-hidden rounded-xl border border-border/60 bg-card">
                            <div className="aspect-[16/10] animate-pulse bg-muted" />
                            <div className="space-y-2 p-3">
                                <div className="h-4 w-3/4 animate-pulse rounded bg-muted" />
                                <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
                            </div>
                        </div>
                    ))}
                </div>
            ) : error ? (
                <div className="mt-6 flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/60 px-6 py-12 text-center">
                    <p className="text-sm text-muted-foreground">{error}</p>
                    <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => void load(true)}>
                        <RefreshCw className="size-3.5" />
                        重新加载
                    </Button>
                </div>
            ) : visibleItems.length === 0 ? (
                <div className="mt-6 flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/60 px-6 py-12 text-center">
                    <p className="text-sm text-muted-foreground">没有找到符合条件的作品</p>
                    {query || selectedModel || tab !== "featured" ? (
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="mt-2"
                            onClick={() => {
                                setQuery("");
                                setSelectedModel("");
                                setTab("featured");
                            }}
                        >
                            重置筛选
                        </Button>
                    ) : null}
                </div>
            ) : (
                <>
                    <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                        {visibleItems.map((item) => (
                            <ShowcaseCard
                                key={item.id}
                                item={item}
                                cloning={cloningId === item.id}
                                onOpen={() => setDetailItem(item)}
                                onUseSameStyle={() => onUseSameStyle(item)}
                                onCloneCanvas={() => void handleCloneCanvas(item)}
                            />
                        ))}
                    </div>
                    {hasMore ? (
                        <div className="mt-6 flex justify-center">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setVisibleCount((prev) => prev + pageSize)}
                            >
                                加载更多（剩余 {filtered.length - visibleItems.length} 个作品）
                            </Button>
                        </div>
                    ) : null}
                </>
            )}

            <CiyuanShowcaseDetailDialog
                item={detailItem}
                open={Boolean(detailItem)}
                onOpenChange={(open) => {
                    if (!open) setDetailItem(null);
                }}
                onUseSameStyle={onUseSameStyle}
                onCloneCanvas={(item) => void handleCloneCanvas(item)}
                cloning={Boolean(detailItem && cloningId === detailItem.id)}
            />
        </section>
    );
}

function ShowcaseCard({
    item,
    cloning,
    onOpen,
    onUseSameStyle,
    onCloneCanvas,
}: {
    item: CiyuanShowcaseItem;
    cloning?: boolean;
    onOpen: () => void;
    onUseSameStyle: () => void;
    onCloneCanvas: () => void;
}) {
    const [hovered, setHovered] = useState(false);
    const mediaUrl = getShowcaseMediaUrl(item);
    const isVideo = item.category === "video";

    return (
        <article
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            className="group relative flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card transition-all hover:border-foreground/20 hover:shadow-md"
        >
            <button
                type="button"
                onClick={onOpen}
                aria-label={`查看作品：${item.title}`}
                className="relative aspect-[16/10] w-full cursor-pointer overflow-hidden bg-muted text-left"
            >
                {isVideo ? (
                    hovered ? (
                        <video
                            src={mediaUrl}
                            poster={item.cover_url || undefined}
                            autoPlay
                            muted
                            loop
                            playsInline
                            className="size-full object-cover"
                        />
                    ) : item.cover_url ? (
                        <img
                            src={item.cover_url}
                            alt={item.title}
                            loading="lazy"
                            className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                    ) : (
                        <video
                            src={mediaUrl}
                            preload="metadata"
                            muted
                            playsInline
                            className="size-full object-cover"
                        />
                    )
                ) : (
                    <img
                        src={item.cover_url || mediaUrl}
                        alt={item.title}
                        loading="lazy"
                        className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                )}

                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/55 to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100" />

                <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5">
                    {isVideo ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs">
                            <Play className="size-3 fill-current" />
                            视频
                        </span>
                    ) : null}
                    {item.featured ? (
                        <span className="rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-semibold text-white">
                            精选
                        </span>
                    ) : null}
                </div>

                {item.has_canvas_template ? (
                    <span className="pointer-events-none absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-cyan-500/95 px-2.5 py-0.5 text-[10px] font-semibold text-slate-950 shadow-xs">
                        <LayoutGrid className="size-3" />
                        支持画布复刻
                    </span>
                ) : null}
            </button>

            <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                <button type="button" onClick={onOpen} className="min-w-0 flex-1 cursor-pointer text-left">
                    <h3 className="truncate text-sm font-medium text-foreground">{item.title}</h3>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <ModelBrandIcon icon={item.model_icon} size={13} />
                        <span className="truncate">{item.model_name || "默认模型"}</span>
                    </div>
                </button>
                {item.has_canvas_template ? (
                    <Button
                        type="button"
                        size="xs"
                        disabled={cloning}
                        onClick={(event) => {
                            event.stopPropagation();
                            onCloneCanvas();
                        }}
                        className="shrink-0 bg-cyan-600 text-white hover:bg-cyan-500"
                    >
                        {cloning ? <LoaderCircle className="size-3 animate-spin" /> : null}
                        复刻画布
                    </Button>
                ) : (
                    <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        onClick={(event) => {
                            event.stopPropagation();
                            onUseSameStyle();
                        }}
                        className="shrink-0 opacity-90 transition-opacity group-hover:opacity-100"
                    >
                        做同款
                    </Button>
                )}
            </div>
        </article>
    );
}
