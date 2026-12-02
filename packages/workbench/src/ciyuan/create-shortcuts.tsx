import { ArrowRight, Film, ImagePlus, LayoutGrid, Move3d, Sparkles, Wand2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { openOrCreatePresetProject } from "@workbench/ciyuan/preset-workflow";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";

const TOOL_SHORTCUTS = [
    {
        title: "无限画布",
        description: "节点串联，自由创作",
        to: "/canvas",
        icon: LayoutGrid,
        accent: "text-sky-500 bg-sky-500/10",
    },
    {
        title: "图片超清",
        description: "2K/4K 细节重塑放大",
        to: "/create?mode=image&model=%E5%9B%BE%E7%89%87%E8%B6%85%E6%B8%85",
        icon: ImagePlus,
        accent: "text-emerald-500 bg-emerald-500/10",
    },
    {
        title: "视频超分",
        description: "画质增强至高 4K",
        to: "/create?mode=video&model=%E8%A7%86%E9%A2%91%E8%B6%85%E5%88%86",
        icon: Sparkles,
        accent: "text-cyan-500 bg-cyan-500/10",
    },
    {
        title: "视频编辑",
        description: "Seedance-2.5 精准改片",
        to: "/create?mode=video&model=Seedance-2.5-%E8%A7%86%E9%A2%91%E7%BC%96%E8%BE%91",
        icon: Film,
        accent: "text-violet-500 bg-violet-500/10",
    },
    {
        title: "深度动作捕捉",
        description: "白模动作提取驱动",
        to: "/create?mode=video&model=%E6%B7%B1%E5%BA%A6%E5%8A%A8%E4%BD%9C%E6%8D%95%E6%8D%89(%E7%99%BD%E6%A8%A1)",
        icon: Move3d,
        accent: "text-amber-500 bg-amber-500/10",
    },
    {
        title: "AI 工具箱",
        description: "探索更多后期与插件工具",
        to: "/tools",
        icon: Wand2,
        accent: "text-rose-500 bg-rose-500/10",
    },
] as const;

export function CiyuanCreateShortcuts() {
    const navigate = useNavigate();
    const [openingPreset, setOpeningPreset] = useState(false);

    const handleOpenPreset = async () => {
        if (openingPreset) return;
        setOpeningPreset(true);
        try {
            const id = await openOrCreatePresetProject(false);
            if (id) {
                navigate(`/canvas/${encodeURIComponent(id)}`);
            } else {
                navigate("/canvas");
            }
        } catch (error) {
            console.error("[create] open preset workflow", error);
            toast.error("暂时无法打开官方预设，请重试。", workbenchMessageOptions.error);
        } finally {
            setOpeningPreset(false);
        }
    };

    return (
        <section aria-label="快捷创作入口" className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            <button
                type="button"
                disabled={openingPreset}
                onClick={() => void handleOpenPreset()}
                className="group relative flex min-h-[156px] cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border border-border/70 p-5 text-left transition-all hover:border-foreground/25 hover:shadow-md lg:col-span-4"
            >
                <img
                    src={`${import.meta.env.BASE_URL}templates/rooftop-chase/rooftop-scene.jpg`}
                    alt=""
                    className="absolute inset-0 size-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-tr from-black/85 via-black/55 to-black/25" />
                <div className="relative z-10 flex items-center justify-between gap-2">
                    <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs">
                        免费 23 秒仿真体验
                    </span>
                    <ArrowRight className="size-4 text-white/80 transition-transform group-hover:translate-x-0.5" />
                </div>
                <div className="relative z-10 mt-6">
                    <h3 className="text-base font-semibold text-white">词元画布 · 一键出片</h3>
                    <p className="mt-1 text-xs leading-relaxed text-white/80">
                        角色三视图到电影短片全流程，7 节点智能工作流开箱即用
                    </p>
                </div>
            </button>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:col-span-8">
                {TOOL_SHORTCUTS.map((item) => {
                    const Icon = item.icon;
                    return (
                        <Link
                            key={item.title}
                            to={item.to}
                            className="group flex flex-col justify-between rounded-2xl border border-border/70 bg-card/90 p-3.5 transition-all hover:border-foreground/20 hover:bg-card hover:shadow-sm"
                        >
                            <div className="flex items-center justify-between gap-2">
                                <span className={`grid size-8 place-items-center rounded-xl ${item.accent}`}>
                                    <Icon className="size-4" />
                                </span>
                                <ArrowRight className="size-3.5 text-muted-foreground opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100" />
                            </div>
                            <div className="mt-3">
                                <div className="text-sm font-medium text-foreground">{item.title}</div>
                                <p className="mt-0.5 truncate text-xs text-muted-foreground">{item.description}</p>
                            </div>
                        </Link>
                    );
                })}
            </div>
        </section>
    );
}
