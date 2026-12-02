import { BookOpen, Compass, Images, LayoutGrid, Sparkles, Wand2 } from "lucide-react";

export const navigationTools = [
    {
        slug: "create",
        label: "创作",
        icon: Sparkles,
    },
    {
        slug: "canvas",
        label: "画布",
        icon: LayoutGrid,
        badge: { text: "Hot", tone: "hot" as const },
    },
    {
        slug: "assets",
        label: "资产",
        icon: Images,
    },
    {
        slug: "explore",
        label: "探索",
        icon: Compass,
    },
    {
        slug: "tools",
        label: "AI工具",
        icon: Wand2,
    },
    {
        slug: "prompts",
        label: "提示词广场",
        icon: BookOpen,
    },
] as const;
