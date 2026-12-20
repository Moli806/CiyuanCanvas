import { Copy, FileText, FolderPlus } from "lucide-react";
import { useState } from "react";

import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { Skeleton } from "@workbench/components/ui/react-bits";

import type { Prompt } from "@workbench/services/api/prompts";

type PromptCardProps = {
    item: Prompt;
    onOpen: () => void;
    onCopy: () => void;
    onSave?: () => void;
    compact?: boolean;
};

export function PromptCard({ item, onOpen, onCopy, onSave, compact = false }: PromptCardProps) {
    const [failedCover, setFailedCover] = useState("");
    const [imageState, setImageState] = useState<"loading" | "loaded" | "failed">("loading");
    const showCover = Boolean(item.coverUrl && failedCover !== item.coverUrl);
    const fallbackSummary = item.prompt || item.description || [item.category, item.author].filter(Boolean).join(" · ") || item.title;

    if (!compact) return (
        <article className="prompt-card group relative overflow-hidden rounded-lg">
            <button type="button" aria-label={item.title} className={cn("relative block w-full cursor-pointer text-left", showCover && imageState === "loading" && "aspect-[3/4]")} onClick={onOpen}>
                {showCover && imageState === "loading" ? <Skeleton className="absolute inset-0 rounded-none" /> : null}
                {showCover ? <img src={item.coverUrl} alt={item.title} crossOrigin="anonymous" referrerPolicy="no-referrer" className={cn("block h-auto w-full transition-opacity duration-300", imageState === "loading" && "opacity-0")} loading="lazy" onLoad={() => setImageState("loaded")} onError={() => { setImageState("failed"); setFailedCover(item.coverUrl); }} />
                    : <span className="flex aspect-[4/3] w-full flex-col justify-between bg-stone-100 p-4 text-left text-stone-600 dark:bg-stone-900 dark:text-stone-300">
                        <FileText className="size-5 shrink-0 text-stone-400 dark:text-stone-500" />
                        <span className="line-clamp-4 text-xs leading-relaxed">{fallbackSummary}</span>
                    </span>}
                {item.category ? <span className="pointer-events-none absolute top-2 right-2 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">{item.category}</span> : null}
            </button>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-2 bg-gradient-to-t from-black/80 via-black/45 to-transparent p-3 pt-10 opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100">
                <h2 className="line-clamp-2 text-sm font-semibold text-white">{item.title}</h2>
                <div className="pointer-events-auto flex gap-1.5">
                    <button type="button" className="inline-flex h-7 items-center gap-1 rounded bg-white/15 px-2 text-xs text-white backdrop-blur transition hover:bg-white/30" onClick={onCopy}><Copy className="size-3.5" />复制</button>
                    {onSave ? <button type="button" className="inline-flex h-7 items-center gap-1 rounded bg-white/15 px-2 text-xs text-white backdrop-blur transition hover:bg-white/30" onClick={onSave}><FolderPlus className="size-3.5" />加入资产</button> : null}
                </div>
            </div>
        </article>
    );

    return (
        <article className="prompt-card group flex flex-col overflow-hidden transition-transform duration-200 hover:-translate-y-0.5">
            <button type="button" aria-label={item.title} className="prompt-card-cover relative block w-full cursor-pointer overflow-hidden bg-stone-100 text-left dark:bg-stone-900" onClick={onOpen}>
                {showCover ? <img src={item.coverUrl} alt={item.title} crossOrigin="anonymous" referrerPolicy="no-referrer" className="aspect-[4/3] w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" onError={() => setFailedCover(item.coverUrl)} />
                    : <span className="flex aspect-[4/3] w-full flex-col justify-between p-3 text-stone-500 dark:text-stone-400">
                        <FileText className="size-5 shrink-0 opacity-60" />
                        <span className="line-clamp-3 text-[11px] leading-snug">{fallbackSummary}</span>
                    </span>}
                {item.category ? <span className="pointer-events-none absolute top-1.5 right-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">{item.category}</span> : null}
                {item.prompt ? <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/55 to-transparent p-2.5 pt-6 opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100">
                    <p className="line-clamp-3 text-[11px] leading-4 text-white/95">{item.prompt}</p>
                </div> : null}
            </button>
            <button type="button" className="block w-full flex-1 cursor-pointer text-left" onClick={onOpen}>
                <div className="flex flex-col gap-1.5 px-2.5 py-2">
                    <h2 className="line-clamp-1 text-[13px] font-semibold leading-5 text-stone-950 dark:text-stone-100">{item.title}</h2>
                    {item.tags.length > 0 ? <div className="flex flex-wrap gap-1">
                        {item.tags.slice(0, 2).map((tag) => (
                            <span key={tag} className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] leading-3.5 text-stone-500 dark:bg-stone-800/80 dark:text-stone-400">{tag}</span>
                        ))}
                    </div> : null}
                </div>
            </button>
        </article>
    );
}
