import { PRESET_ASSETS, PRESET_PROMPTS } from "@workbench/ciyuan/preset-workflow";
import type { Prompt } from "@workbench/services/api/prompts";

/** 词元画布站内自带的 6 条中文本地范例（不依赖外部网络）。 */
export function getCiyuanPromptCatalog(): Prompt[] {
    const entries = [
        {
            id: "character-turnaround",
            category: "图片创作",
            title: "参考图转角色三视图",
            description: "来自画布官方预设。使用自己的参考图时，可以替换发色、服装和配饰。",
            prompt: PRESET_PROMPTS.threeView,
            tags: ["官方预设", "角色设定"],
            coverUrl: PRESET_ASSETS.threeView.url,
            references: [PRESET_ASSETS.portrait.url],
        },
        {
            id: "night-cityscape",
            category: "图片创作",
            title: "电影夜景空镜",
            description: "用冷暖光对比确定场景气氛，适合做短片的环境设定图。",
            prompt: PRESET_PROMPTS.scene,
            tags: ["官方预设", "场景"],
            coverUrl: PRESET_ASSETS.scene.url,
        },
        {
            id: "storyboard-four-shots",
            category: "视频与分镜",
            title: "四格电影分镜",
            description: "用一张图规划四个镜头的位置和先后关系，可附上角色或场景参考图。",
            prompt: "把[故事梗概]画成一张横向 16:9 的四格分镜。按从左到右、从上到下的顺序，先用全景建立地点，再用中景交代人物目标、特写呈现关键细节，最后用远景收束。保持人物外观、光线方向与场景陈设一致。画面之间留细白边，不加字幕。",
            tags: ["分镜", "镜头语言"],
            coverUrl: PRESET_ASSETS.storyboard.url,
        },
        {
            id: "product-studio",
            category: "图片创作",
            title: "产品棚拍主图",
            description: "替换商品名称和材质，或附上产品实拍图。",
            prompt: "为[商品]拍摄一张电商主图，准确呈现[材质]、外形和原有标识。商品置于浅灰无缝背景中央，以四分之三角度展示。左上方使用大面积柔光，保留自然接触阴影，背景干净，周围留白，不添加广告文字。",
            tags: ["电商", "摄影"],
        },
        {
            id: "coffee-closeup",
            category: "视频与分镜",
            title: "咖啡馆固定镜头",
            description: "让画面里的蒸汽和倒影产生运动，同时保持机位稳定。",
            prompt: "咖啡馆清晨，一只白瓷杯放在靠窗的木桌上。固定机位拍摄杯沿近景，焦点保持在咖啡表面，蒸汽缓慢上升，一道行人的倒影从窗外掠过，最后回到安静的桌面。暖色自然光，柔和颗粒，全程单镜头。",
            tags: ["镜头语言", "日常"],
        },
        {
            id: "interview-outline",
            category: "文本写作",
            title: "把采访笔记整理成提纲",
            description: "把笔记中的观点、原话和待核实问题分开，方便继续采访或写稿。",
            prompt: "阅读以下采访笔记，围绕[文章主题]整理一份提纲。给出一个工作标题，按读者理解顺序列出三个段落，各用一句话说明重点。为每段选一句笔记中已有的原话作佐证，没有原话的地方标记为待补证。最后列出两个最值得追问的问题。\n\n采访笔记：[粘贴笔记]",
            tags: ["提纲", "采访"],
        },
    ];
    return entries.map(({ references = [], coverUrl = "", ...item }) => ({
        ...item,
        sourceId: "ciyuan-gallery",
        coverUrl,
        referenceImageUrls: references,
        githubUrl: "",
        preview: "",
        createdAt: "",
        updatedAt: "",
    }));
}
