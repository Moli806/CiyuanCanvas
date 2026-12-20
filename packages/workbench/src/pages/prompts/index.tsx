import { type UIEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";

import { resolveLibraryPrompt } from "@workbench/ciyuan/prompt-library";
import { PromptMasonry } from "@workbench/components/prompts/prompt-masonry";
import { FilterGroup, PromptSearch } from "@workbench/components/prompts/prompt-list-controls";
import { ListEmpty } from "@workbench/components/ui/list-empty";
import { usePromptAction } from "@workbench/components/prompts/use-prompt-action";
import { FadeContent, Skeleton } from "@workbench/components/ui/react-bits";
import { usePromptList } from "@workbench/components/prompts/use-prompt-list";
import { PromptDetailDialog } from "@workbench/components/prompts/prompt-detail-dialog";
import { useCopyText } from "@workbench/hooks/use-copy-text";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ALL_PROMPTS_OPTION, type Prompt } from "@workbench/services/api/prompts";
import { savePromptAssets } from "@workbench/services/prompt-assets";

export default function PromptsPage() {
    const [titleKeyword, setTitleKeyword] = useState("");
    const [selectedCategory, setSelectedCategory] = useState(ALL_PROMPTS_OPTION);
    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [selectedPrompt, setSelectedPrompt] = useState<Prompt | null>(null);
    const copyText = useCopyText();
    const { query, items: promptItems, categories: promptCategoryOptions, tags: promptTagOptions, total: totalPrompts, incomplete, retryLibrary } = usePromptList({ keyword: titleKeyword, tags: selectedTags, category: selectedCategory });
    const action = usePromptAction();

    const toggleTag = (tag: string) => {
        if (tag === ALL_PROMPTS_OPTION) setSelectedTags([]);
        else setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]));
    };

    useEffect(() => {
        if (query.isError) {
            console.error("[提示词] 读取列表失败", query.error);
            toast.error("获取提示词失败", workbenchMessageOptions.error);
        }
    }, [query.error, query.isError]);

    const saveResolvedAsset = async (item: Prompt) => {
        try {
            const result = await savePromptAssets(item);
            if (result.imageFailed) toast.warning("文本已加入，封面图片暂时无法保存。", workbenchMessageOptions.warning);
            else toast.success("已加入我的资产", workbenchMessageOptions.success);
        } catch (error) {
            console.error("[提示词] 加入资产失败", error);
            toast.error("暂时无法保存素材，请重试。", workbenchMessageOptions.error);
        }
    };

    const savePromptAsset = (item: Prompt) => {
        if (item.prompt) void saveResolvedAsset(item);
        else void action.run(item, saveResolvedAsset);
    };

    const copyPrompt = (item: Prompt) => {
        if (item.prompt) {
            void copyText(item.prompt, "提示词已复制");
            return;
        }
        if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
            setSelectedPrompt(item);
            return;
        }
        const text = resolveLibraryPrompt(item).then((resolved) => new Blob([resolved.prompt], { type: "text/plain" }));
        void navigator.clipboard.write([new ClipboardItem({ "text/plain": text })])
            .then(() => toast.success("提示词已复制", workbenchMessageOptions.success))
            .catch(() => setSelectedPrompt(item));
    };

    const handleListScroll = (event: UIEvent<HTMLDivElement>) => {
        const target = event.currentTarget;
        if (query.hasNextPage && !query.isFetchingNextPage && target.scrollTop + target.clientHeight >= target.scrollHeight - 160) void query.fetchNextPage();
    };

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-stone-800 dark:text-stone-100">
            <main className="min-h-0 flex-1 overflow-y-auto bg-background bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] px-4 py-6 [background-size:16px_16px] sm:px-6 lg:py-8 dark:bg-[radial-gradient(rgba(245,245,244,.16)_1px,transparent_1px)]" onScroll={handleListScroll}>
                <div className="mx-auto max-w-7xl">
                    <FadeContent y={6} duration={0.22} className="text-center">
                        <h1 className="text-2xl font-semibold text-stone-950 dark:text-stone-100">提示词广场</h1>
                        <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">{`当前共 ${totalPrompts} 条提示词`}</p>
                    </FadeContent>
                    <div className="mt-6 min-w-0 space-y-3">
                        <PromptSearch value={titleKeyword} onChange={setTitleKeyword} placeholder="搜索标题、场景、风格或关键词（如：古装短剧、电商主图）" />
                        <FilterGroup label="分类" options={promptCategoryOptions} selected={[selectedCategory]} onChange={(next) => { setSelectedCategory(next); setSelectedTags([]); }} />
                        <FilterGroup label="标签" options={promptTagOptions} selected={selectedTags.length ? selectedTags : [ALL_PROMPTS_OPTION]} onChange={toggleTag} />
                        {incomplete ? <div role="alert" className="mt-3 flex items-center gap-2 text-sm text-stone-500 dark:text-stone-400"><span>部分提示词源加载失败</span><Button type="button" size="xs" variant="outline" onClick={retryLibrary}>重试</Button></div> : null}
                        {action.feedback}
                        <section className="min-w-0">
                            {query.isLoading ? <div role="status" aria-label="正在加载提示词" className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                                {(["aspect-[3/4]", "aspect-square", "aspect-[4/5]", "aspect-[3/4]", "aspect-[4/5]", "aspect-[3/4]", "aspect-square", "aspect-[4/5]"] as const).map((ratio, index) => (
                                    <Skeleton key={index} className={`${ratio} w-full rounded-xl`} />
                                ))}
                            </div> : <div className="mt-5">
                                <PromptMasonry items={promptItems} onOpen={setSelectedPrompt} onCopy={copyPrompt} onSave={savePromptAsset} />
                                {!promptItems.length && <ListEmpty className="py-16" text="没有找到匹配的提示词" />}
                            </div>}
                            <div className="mt-6 text-center text-xs text-stone-500 dark:text-stone-400">{query.isFetchingNextPage ? "加载中..." : query.hasNextPage ? "继续向下滚动加载更多" : promptItems.length > 0 ? "已经到底了" : null}</div>
                        </section>
                    </div>
                </div>
            </main>

            <PromptDetailDialog prompt={selectedPrompt} onClose={() => setSelectedPrompt(null)} onCopy={(prompt) => copyText(prompt, "提示词已复制")} onSaveAsset={savePromptAsset} />
        </div>
    );
}

