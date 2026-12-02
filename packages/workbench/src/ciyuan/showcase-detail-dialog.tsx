import copy from "copy-to-clipboard";
import { Copy, LayoutGrid, LoaderCircle, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@infinite-canvas/plugin-sdk/ui/badge";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ModelBrandIcon } from "./model-brand-icon";
import { extractShowcasePrompt, getShowcaseMediaUrl, type CiyuanShowcaseItem } from "./showcase";

export function CiyuanShowcaseDetailDialog({
    item,
    open,
    onOpenChange,
    onUseSameStyle,
    onCloneCanvas,
    cloning = false,
}: {
    item: CiyuanShowcaseItem | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onUseSameStyle: (item: CiyuanShowcaseItem) => void;
    onCloneCanvas?: (item: CiyuanShowcaseItem) => void;
    cloning?: boolean;
}) {
    if (!item) return null;

    const mediaUrl = getShowcaseMediaUrl(item);
    const prompt = extractShowcasePrompt(item.description);
    const isVideo = item.category === "video";

    const handleCopy = () => {
        if (!prompt) return;
        copy(prompt);
        toast.success("已复制提示词", workbenchMessageOptions.success);
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-h-[90dvh] overflow-hidden border-border bg-popover p-0 text-popover-foreground sm:max-w-4xl">
                <div className="grid max-h-[90dvh] grid-cols-1 md:grid-cols-[minmax(0,1.4fr)_minmax(280px,1fr)]">
                    <div className="flex min-h-[260px] items-center justify-center bg-muted/50 p-3 md:min-h-[460px]">
                        {isVideo ? (
                            <video
                                key={mediaUrl}
                                src={mediaUrl}
                                poster={item.cover_url || undefined}
                                controls
                                autoPlay
                                loop
                                playsInline
                                className="max-h-[65dvh] w-full rounded-lg bg-black object-contain"
                            />
                        ) : (
                            <img
                                src={mediaUrl}
                                alt={item.title}
                                className="max-h-[65dvh] w-full rounded-lg object-contain"
                            />
                        )}
                    </div>
                    <div className="flex min-h-0 flex-col justify-between gap-4 border-t border-border p-5 md:border-t-0 md:border-l">
                        <div className="flex min-h-0 flex-1 flex-col gap-3">
                            <DialogHeader className="pr-8">
                                <div className="flex flex-wrap items-center gap-2">
                                    <Badge variant="secondary" className="text-[11px]">
                                        {isVideo ? "视频作品" : "图片作品"}
                                    </Badge>
                                    {item.featured ? (
                                        <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-600 dark:text-amber-400">
                                            精选
                                        </Badge>
                                    ) : null}
                                    {item.has_canvas_template ? (
                                        <Badge variant="outline" className="gap-1 border-cyan-500/40 bg-cyan-500/15 text-[11px] text-cyan-600 dark:text-cyan-300">
                                            <LayoutGrid className="size-3" />
                                            支持画布复刻
                                        </Badge>
                                    ) : null}
                                </div>
                                <DialogTitle className="mt-1 text-lg leading-snug">{item.title}</DialogTitle>
                                <DialogDescription className="flex items-center gap-1.5 pt-0.5 text-xs">
                                    <ModelBrandIcon icon={item.model_icon} size={14} />
                                    <span className="truncate">{item.model_name || "未知模型"}</span>
                                </DialogDescription>
                            </DialogHeader>
                            <div className="flex min-h-0 flex-1 flex-col gap-1.5">
                                <span className="text-xs font-medium text-muted-foreground">创作提示词</span>
                                <div className="thin-scrollbar min-h-[100px] flex-1 overflow-y-auto rounded-lg border border-border/70 bg-background/60 p-3 text-sm leading-6 text-foreground/90 whitespace-pre-wrap">
                                    {prompt || "该作品暂未附带公开提示词。"}
                                </div>
                            </div>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2 pt-1">
                            {prompt ? (
                                <Button type="button" variant="outline" className="flex-1" onClick={handleCopy}>
                                    <Copy className="size-4" />
                                    复制提示词
                                </Button>
                            ) : null}
                            <Button
                                type="button"
                                variant={item.has_canvas_template && onCloneCanvas ? "outline" : "default"}
                                className="flex-1"
                                onClick={() => {
                                    onUseSameStyle(item);
                                    onOpenChange(false);
                                }}
                            >
                                <Sparkles className="size-4" />
                                做同款
                            </Button>
                            {item.has_canvas_template && onCloneCanvas ? (
                                <Button
                                    type="button"
                                    disabled={cloning}
                                    aria-busy={cloning}
                                    className="flex-1 bg-cyan-600 text-white hover:bg-cyan-500"
                                    onClick={() => onCloneCanvas(item)}
                                >
                                    {cloning ? <LoaderCircle className="size-4 animate-spin" /> : <LayoutGrid className="size-4" />}
                                    {cloning ? "复刻中…" : "复刻画布"}
                                </Button>
                            ) : null}
                        </div>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
