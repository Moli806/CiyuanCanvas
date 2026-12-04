import { extractShowcasePrompt, type CiyuanShowcaseItem } from "@workbench/ciyuan/showcase";
import type { Prompt } from "@workbench/services/api/prompts";

export const PROMPT_CATEGORIES = [
    "站内精选",
    "视频与分镜",
    "人像与角色",
    "摄影与写实",
    "海报与平面",
    "电商与产品",
    "插画与动漫",
    "场景与建筑",
    "信息图与 UI",
    "音乐与文案",
] as const;

export const PROMPT_TAGS = [
    "官方预设",
    "写实人像",
    "电影质感",
    "角色设定",
    "国风古韵",
    "短剧分镜",
    "运镜特效",
    "电商主图",
    "产品棚拍",
    "品牌海报",
    "商业广告",
    "日系动漫",
    "3D手办",
    "赛博科幻",
    "美食摄影",
    "穿搭时尚",
    "建筑空间",
    "信息图",
    "界面设计",
    "表情包",
    "微缩景观",
    "复古胶片",
    "音乐编曲",
    "文案脚本",
] as const;

const TAG_RULES: ReadonlyArray<readonly [string, readonly string[]]> = [
    ["写实人像", ["人像", "肖像", "写真", "头像", "美女", "少女", "男生", "女生", "模特", "自拍", "面部", "特写人物", "情侣"]],
    ["电影质感", ["电影", "胶片质感", "戏剧光", "大片", "宽屏", "景深", "光影对比", "暗调"]],
    ["角色设定", ["角色", "三视图", "人设", "ip", "吉祥物", "盲盒人物", "拟人"]],
    ["国风古韵", ["国风", "古风", "汉服", "水墨", "故宫", "敦煌", "书法", "中式", "仙侠", "青花瓷", "宋代", "唐朝", "旗袍", "江湖"]],
    ["短剧分镜", ["分镜", "短剧", "四格", "九宫格", "连环画", "故事板", "叙事", "剧情", "对话", "集"]],
    ["运镜特效", ["运镜", "推镜", "拉镜", "摇镜", "跟拍", "航拍", "升格", "慢动作", "匹配剪辑", "一镜到底", "转场", "特效", "延时", "全景", "中景", "特写"]],
    ["电商主图", ["电商", "主图", "详情页", "商品图", "卖货", "带货", "小红书封面"]],
    ["产品棚拍", ["棚拍", "白底", "产品", "包装", "香水", "耳机", "化妆品", "瓶身", "工业设计", "手表", "鞋", "饮品"]],
    ["品牌海报", ["海报", "宣传", "杂志封面", "排版", "字体", "封面", "展板", "banner", "活动图"]],
    ["商业广告", ["广告", "商业", "品牌", "tvc", "营销", "联名", "创意广告"]],
    ["日系动漫", ["动漫", "二次元", "日系", "漫风", "吉卜力", "新海诚", "赛璐璐", "chibi", "漫画", "动画"]],
    ["3D手办", ["3d", "手办", "盲盒", "c4d", "blender", "黏土", "毛毡", "皮克斯", "公仔", "玩偶"]],
    ["赛博科幻", ["赛博", "科幻", "霓虹", "未来", "机甲", "太空", "宇航", "星际", "全息", "废土"]],
    ["美食摄影", ["美食", "食物", "咖啡", "蛋糕", "甜点", "奶茶", "拉面", "火锅", "水果", "餐饮", "烘焙"]],
    ["穿搭时尚", ["穿搭", "时尚", "街拍", "ootd", "礼服", "服装", "高定", "造型", "美妆", "口红"]],
    ["建筑空间", ["建筑", "室内", "家居", "客厅", "书房", "咖啡店", "园林", "街道", "城市", "夜景", "风光", "风景", "山水"]],
    ["信息图", ["信息图", "流程图", "架构图", "思维导图", "科普", "拆解", "爆炸图", "剖面图", "图解", "图表", "ppt", "幻灯片"]],
    ["界面设计", ["ui", "界面", "app", "网页", "小程序", "仪表盘", "bento", "液态玻璃", "图标", "icon", "截图", "卡片"]],
    ["表情包", ["表情包", "贴纸", "sticker", "emoji", "梗图", "搞笑", "吐槽"]],
    ["微缩景观", ["微缩", "移轴", "等距", "箱庭", "沙盘", "立体书", "折纸", "纸雕"]],
    ["复古胶片", ["复古", "胶片", "ccd", "宝丽来", "拍立得", "怀旧", "90年代", "80年代", "港风", "昭和", "y2k"]],
    ["音乐编曲", ["音乐", "歌曲", "编曲", "bpm", "旋律", "人声", "古筝", "二胡", "钢琴", "摇滚", "抒情"]],
    ["文案脚本", ["提纲", "脚本", "文案", "大纲", "总结", "采访"]],
];

const CATEGORY_DEFAULT_TAG: Record<string, string> = {
    视频与分镜: "运镜特效",
    人像与角色: "写实人像",
    摄影与写实: "电影质感",
    海报与平面: "品牌海报",
    电商与产品: "电商主图",
    插画与动漫: "日系动漫",
    场景与建筑: "建筑空间",
    "信息图与 UI": "信息图",
    音乐与文案: "音乐编曲",
    站内精选: "电影质感",
};

export function classifyChinesePromptCategory(
    mediaType: "image" | "video" | "audio",
    title: string,
    prompt: string,
    hint = "",
): string {
    if (mediaType === "video") return "视频与分镜";
    if (mediaType === "audio") return "音乐与文案";
    if (hint && (PROMPT_CATEGORIES as readonly string[]).includes(hint) && hint !== "站内精选") return hint;
    for (const scope of [`${title} ${hint}`.toLowerCase(), `${title} ${prompt.slice(0, 180)} ${hint}`.toLowerCase()]) {
        if (/信息图|流程图|架构图|思维导图|bento|液态玻璃|\bui\b|界面|app截图|爆炸图|剖面|ppt|图表/.test(scope)) return "信息图与 UI";
        if (/电商|主图|棚拍|商品|带货|包装设计|护肤品|化妆品|香水瓶/.test(scope)) return "电商与产品";
        if (/人像|肖像|头像|自拍|写真|情侣|模特|职业照|角色设定|三视图/.test(scope)) return "人像与角色";
        if (/海报|封面|杂志|字体|书法|宣传|小红书/.test(scope)) return "海报与平面";
        if (/插画|动漫|漫画|卡通|手办|盲盒|chibi|吉卜力|黏土|毛毡|贴纸|表情包/.test(scope)) return "插画与动漫";
        if (/建筑|室内|家居|风景|山水|街道|夜景|微缩|等距|场景|环境/.test(scope)) return "场景与建筑";
        if (/一镜到底|匹配剪辑|运镜|分镜|短剧/.test(scope)) return "视频与分镜";
        if (/摄影|拍照|美食|胶片|写实|ccd|iphone|抓拍/.test(scope)) return "摄影与写实";
    }
    return "海报与平面";
}

export function extractCanonicalTags(category: string, title: string, prompt: string, rawTags: readonly string[] = []): string[] {
    const haystack = `${title} ${prompt.slice(0, 260)} ${rawTags.join(" ")}`.toLowerCase();
    const matched: string[] = [];
    for (const [tag, keywords] of TAG_RULES) {
        if (keywords.some((kw) => haystack.includes(kw))) {
            matched.push(tag);
        }
        if (matched.length >= 3) break;
    }
    if (!matched.length) {
        const fallback = CATEGORY_DEFAULT_TAG[category];
        if (fallback) matched.push(fallback);
    }
    return matched;
}

export function showcaseItemToPrompt(item: CiyuanShowcaseItem): Prompt | null {
    if (item.category !== "video" && item.category !== "image" && item.category !== "audio") {
        return null;
    }
    const prompt = extractShowcasePrompt(item.description);
    if (!prompt || prompt.length < 8) return null;
    const coverUrl = (item.cover_url || "").trim();
    if (!coverUrl) return null;

    const subCategory = classifyChinesePromptCategory(item.category, item.title, prompt);
    const categories = Array.from(new Set(["站内精选", subCategory]));
    const tags = extractCanonicalTags(subCategory, item.title, prompt);

    return {
        id: `showcase-${item.id}`,
        sourceId: "ciyuan-showcase",
        category: "站内精选",
        categories,
        title: item.title.trim(),
        prompt,
        description: item.model_name ? `词元站内作品示范 · 模型：${item.model_name}` : "词元站内精选作品",
        tags,
        author: item.model_name || "词元作品",
        coverUrl,
        referenceImageUrls: [],
        githubUrl: "",
        preview: "",
        createdAt: "",
        updatedAt: "",
    };
}
