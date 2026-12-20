import { ArrowRight, Film, ImagePlus, LayoutGrid, Move3d, Play, Puzzle, Settings2, Sparkles, Wand2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { pages } from "@infinite-canvas/plugin-sdk/builtin";
import { Badge } from "@infinite-canvas/plugin-sdk/ui/badge";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";

import { getCiyuanModel } from "@workbench/ciyuan/catalog";
import { ModelBrandIcon } from "@workbench/ciyuan/model-brand-icon";
import { openOrCreatePresetProject } from "@workbench/ciyuan/preset-workflow";
import { CiyuanPromptOptimizerDialog } from "@workbench/ciyuan/prompt-optimizer-dialog";
import { buildShowcaseCreateUrl } from "@workbench/ciyuan/showcase";
import { useCiyuanStore } from "@workbench/ciyuan/store";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { usePluginViewScope } from "@workbench/hooks/use-plugin-view-scope";
import { getPluginContributions } from "@workbench/lib/plugins/runtime";
import { useConfigStore } from "@workbench/stores/use-config-store";
import { usePluginStore } from "@workbench/stores/use-plugin-store";

type ModelToolItem = {
    modelId: string;
    title: string;
    mode: "image" | "video";
    description: string;
    badge?: string;
};

const IMAGE_TOOLS: ModelToolItem[] = [
    {
        modelId: "图片超清",
        title: "图片超清放大",
        mode: "image",
        description: "支持 2K / 4K 画质重塑与细节增强，一键清晰老旧图片",
        badge: "后期增强",
    },
    {
        modelId: "gpt-image-2.5-flare",
        title: "gpt-image-2.5-flare",
        mode: "image",
        description: "综合生图与精细改图主力模型，支持透明底与多比例",
        badge: "推荐",
    },
    {
        modelId: "Seedream-5.5",
        title: "Seedream 5.5",
        mode: "image",
        description: "即梦最新高质感图像模型，中文语义与人像表现优异",
    },
    {
        modelId: "banana-3",
        title: "banana-3",
        mode: "image",
        description: "支持多图参考融合与 2K/4K/8K 超高分辨率原图直出",
    },
];

const VIDEO_TOOLS: ModelToolItem[] = [
    {
        modelId: "视频超分",
        title: "视频画质超分",
        mode: "video",
        description: "把低分辨率视频提升至 1080p / 2K / 4K 高清成片",
        badge: "后期增强",
    },
    {
        modelId: "Seedance-2.5-视频编辑",
        title: "Seedance 2.5 视频编辑",
        mode: "video",
        description: "按提示词精准修改原视频中的画面元素、风格或镜头氛围",
        badge: "视频改片",
    },
    {
        modelId: "深度动作捕捉(白模)",
        title: "深度动作捕捉（白模）",
        mode: "video",
        description: "从参考视频提取三维白模骨骼动作与运镜轨迹",
        badge: "动作提取",
    },
    {
        modelId: "Seedance-2.5-720p",
        title: "Seedance-2.5-720p",
        mode: "video",
        description: "音画同步旗舰视频生成模型，支持首尾帧与多素材参考",
        badge: "推荐",
    },
];

export default function ToolsPage() {
    const navigate = useNavigate();
    const models = useCiyuanStore((state) => state.models);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    usePluginStore((state) => state.revision);
    const viewId = useId();
    const binding = usePluginViewScope(`tools:${viewId}`);

    const [openingPreset, setOpeningPreset] = useState(false);
    const [optimizerOpen, setOptimizerOpen] = useState(false);

    const availableIds = useMemo(() => new Set(models.map((item) => item.id)), [models]);

    const pluginPages = useMemo(() => {
        if (!binding) return [];
        return getPluginContributions(pages, binding).map(({ item, entry }) => ({
            id: entry.id,
            title: item.title,
            icon: item.icon,
            to: `/extensions/${encodeURIComponent(entry.id)}`,
        }));
    }, [binding]);

    const handleOpenPreset = async () => {
        if (openingPreset) return;
        setOpeningPreset(true);
        try {
            const id = await openOrCreatePresetProject(false);
            navigate(id ? `/canvas/${encodeURIComponent(id)}` : "/canvas");
        } catch (error) {
            console.error("[tools] open preset", error);
            toast.error("暂时无法打开官方预设，请重试。", workbenchMessageOptions.error);
        } finally {
            setOpeningPreset(false);
        }
    };

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
            <main className="thin-scrollbar min-h-0 flex-1 overflow-y-auto bg-background bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] px-5 py-7 [background-size:16px_16px] sm:px-8 lg:py-9 dark:bg-[radial-gradient(rgba(245,245,244,.16)_1px,transparent_1px)]">
                <div className="mx-auto max-w-7xl space-y-8">
                    <header className="flex flex-wrap items-end justify-between gap-4">
                        <div>
                            <div className="flex items-center gap-2">
                                <Wand2 className="size-6 text-primary" />
                                <h1 className="text-2xl font-semibold tracking-tight">AI 工具箱</h1>
                            </div>
                            <p className="mt-1 text-sm text-muted-foreground">
                                聚合本站超清放大、视频编辑、动作捕捉、预设工作流与画布插件能力，一键直达对应创作台
                            </p>
                        </div>
                        <Button type="button" variant="outline" size="sm" onClick={() => openConfigDialog(false)}>
                            <Settings2 className="size-4" />
                            管理画布插件与设置
                        </Button>
                    </header>

                    <ToolSection title="图像创作与后期增强" icon={<ImagePlus className="size-4 text-emerald-500" />}>
                        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                            {IMAGE_TOOLS.map((tool) => (
                                <ModelToolCard key={tool.modelId} tool={tool} available={availableIds.has(tool.modelId)} />
                            ))}
                        </div>
                    </ToolSection>

                    <ToolSection title="视频生成与后期特效" icon={<Film className="size-4 text-violet-500" />}>
                        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                            {VIDEO_TOOLS.map((tool) => (
                                <ModelToolCard key={tool.modelId} tool={tool} available={availableIds.has(tool.modelId)} />
                            ))}
                        </div>
                    </ToolSection>

                    <ToolSection title="工作流与提示词工具" icon={<LayoutGrid className="size-4 text-sky-500" />}>
                        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                            <button
                                type="button"
                                disabled={openingPreset}
                                onClick={() => void handleOpenPreset()}
                                className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-border/70 bg-card p-5 text-left transition-all hover:border-foreground/20 hover:shadow-md"
                            >
                                <div className="flex items-center justify-between">
                                    <span className="grid size-10 place-items-center rounded-xl bg-amber-500/10 text-amber-500">
                                        <Play className="size-5 fill-current" />
                                    </span>
                                    <Badge variant="secondary" className="text-[11px]">免费 23s 体验</Badge>
                                </div>
                                <div className="mt-4">
                                    <h3 className="text-base font-semibold">官方预设 · 一键出片</h3>
                                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                                        7 节点角色三视图到电影短片全自动工作流，不改参数免扣费演示
                                    </p>
                                </div>
                            </button>

                            <Link
                                to="/canvas?mode=new"
                                className="group flex flex-col justify-between rounded-2xl border border-border/70 bg-card p-5 transition-all hover:border-foreground/20 hover:shadow-md"
                            >
                                <div className="flex items-center justify-between">
                                    <span className="grid size-10 place-items-center rounded-xl bg-sky-500/10 text-sky-500">
                                        <LayoutGrid className="size-5" />
                                    </span>
                                    <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                                </div>
                                <div className="mt-4">
                                    <h3 className="text-base font-semibold">新建无限画布项目</h3>
                                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                                        自由编排文生图、图生视频、参考图与文本节点，多分支并行创作
                                    </p>
                                </div>
                            </Link>

                            <button
                                type="button"
                                onClick={() => setOptimizerOpen(true)}
                                className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-border/70 bg-card p-5 text-left transition-all hover:border-foreground/20 hover:shadow-md"
                            >
                                <div className="flex items-center justify-between">
                                    <span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary">
                                        <Sparkles className="size-5" />
                                    </span>
                                    <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                                </div>
                                <div className="mt-4">
                                    <h3 className="text-base font-semibold">AI 提示词优化器</h3>
                                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                                        输入简单想法自动扩写生图/视频专业提示词，优化后直达创作页
                                    </p>
                                </div>
                            </button>
                        </div>
                    </ToolSection>

                    {pluginPages.length > 0 ? (
                        <ToolSection title="已启用的画布插件工具" icon={<Puzzle className="size-4 text-cyan-500" />}>
                            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                                {pluginPages.map((plugin) => (
                                    <Link
                                        key={plugin.id}
                                        to={plugin.to}
                                        className="group flex flex-col justify-between rounded-2xl border border-border/70 bg-card p-4 transition-all hover:border-foreground/20 hover:shadow-sm"
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="grid size-9 place-items-center rounded-xl bg-cyan-500/10 text-cyan-500 [&_svg]:size-4">
                                                {plugin.icon ?? <Move3d className="size-4" />}
                                            </span>
                                            <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                                        </div>
                                        <div className="mt-3">
                                            <div className="text-sm font-medium">{plugin.title}</div>
                                            <p className="mt-0.5 text-xs text-muted-foreground">画布扩展功能页</p>
                                        </div>
                                    </Link>
                                ))}
                            </div>
                        </ToolSection>
                    ) : null}
                </div>
            </main>

            <CiyuanPromptOptimizerDialog
                open={optimizerOpen}
                kind="image"
                initialPrompt=""
                onOpenChange={setOptimizerOpen}
                onApply={(optimizedPrompt) => {
                    const url = buildShowcaseCreateUrl({
                        id: 0,
                        category: "image",
                        model_name: "gpt-image-2.5-flare",
                        description: optimizedPrompt,
                    });
                    navigate(url);
                }}
            />
        </div>
    );
}

function ToolSection({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
    return (
        <section className="space-y-3">
            <div className="flex items-center gap-2">
                {icon}
                <h2 className="text-base font-semibold text-foreground">{title}</h2>
            </div>
            {children}
        </section>
    );
}

function ModelToolCard({ tool, available }: { tool: ModelToolItem; available: boolean }) {
    const modelMeta = getCiyuanModel(tool.modelId);
    const to = `/create?mode=${tool.mode}&model=${encodeURIComponent(tool.modelId)}`;

    return (
        <Link
            to={to}
            className={cn(
                "group flex flex-col justify-between rounded-2xl border border-border/70 bg-card p-4 transition-all hover:border-foreground/20 hover:shadow-sm",
                !available && "opacity-75",
            )}
        >
            <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                    <span className="grid size-8 place-items-center rounded-lg bg-muted/70">
                        <ModelBrandIcon icon={modelMeta?.icon} size={18} />
                    </span>
                    {tool.badge ? (
                        <Badge variant="secondary" className="text-[10px]">
                            {tool.badge}
                        </Badge>
                    ) : null}
                </div>
                {available ? (
                    <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                ) : (
                    <span className="text-[11px] text-muted-foreground">当前分组未开放</span>
                )}
            </div>
            <div className="mt-3.5">
                <h3 className="truncate text-sm font-semibold text-foreground">{tool.title}</h3>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{tool.description}</p>
            </div>
        </Link>
    );
}
