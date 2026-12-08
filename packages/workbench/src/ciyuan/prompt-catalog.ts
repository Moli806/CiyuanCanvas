import { resolvePromptLibraryAsset } from "@workbench/ciyuan/prompt-library";
import { PRESET_ASSETS, PRESET_PROMPTS } from "@workbench/ciyuan/preset-workflow";
import type { Prompt } from "@workbench/services/api/prompts";

/** 词元创作站内自带的 12 条中文本地范例（零外部依赖，涵盖官方预设、视频运镜/短剧分镜与电商实拍）。 */
export function getCiyuanPromptCatalog(): Prompt[] {
    const entries: Array<{
        id: string;
        category: string;
        categories?: string[];
        title: string;
        description: string;
        prompt: string;
        tags: string[];
        coverUrl?: string;
        references?: string[];
    }> = [
        {
            id: "character-turnaround",
            category: "人像与角色",
            categories: ["站内精选", "人像与角色"],
            title: "参考图转角色三视图",
            description: "来自画布官方预设。使用自己的参考图时，可以替换发色、服装和配饰。",
            prompt: PRESET_PROMPTS.threeView,
            tags: ["官方预设", "角色设定"],
            coverUrl: PRESET_ASSETS.threeView.url,
            references: [PRESET_ASSETS.portrait.url],
        },
        {
            id: "night-cityscape",
            category: "场景与建筑",
            categories: ["站内精选", "场景与建筑"],
            title: "电影夜景空镜",
            description: "用冷暖光对比确定场景气氛，适合做短片的环境设定图。",
            prompt: PRESET_PROMPTS.scene,
            tags: ["官方预设", "电影质感"],
            coverUrl: PRESET_ASSETS.scene.url,
        },
        {
            id: "storyboard-four-shots",
            category: "视频与分镜",
            categories: ["站内精选", "视频与分镜"],
            title: "四格电影分镜",
            description: "用一张图规划四个镜头的位置和先后关系，可附上角色或场景参考图。",
            prompt: "把[故事梗概]画成一张横向 16:9 的四格分镜。按从左到右、从上到下的顺序，先用全景建立地点，再用中景交代人物目标、特写呈现关键细节，最后用远景收束。保持人物外观、光线方向与场景陈设一致。画面之间留细白边，不加字幕。",
            tags: ["官方预设", "短剧分镜"],
            coverUrl: PRESET_ASSETS.storyboard.url,
        },
        {
            id: "product-studio",
            category: "电商与产品",
            categories: ["站内精选", "电商与产品"],
            title: "产品棚拍主图",
            description: "替换商品名称和材质，或附上产品实拍图即可直出电商白灰底主图。",
            prompt: "为[商品]拍摄一张电商主图，准确呈现[材质]、外形和原有标识。商品置于浅灰无缝背景中央，以四分之三角度展示。左上方使用大面积柔光，保留自然接触阴影，背景干净，周围留白，不添加广告文字。",
            tags: ["官方预设", "电商主图", "产品棚拍"],
            coverUrl: resolvePromptLibraryAsset("thumbs/5a443ecdf8e7a829.webp"),
        },
        {
            id: "coffee-closeup",
            category: "视频与分镜",
            categories: ["站内精选", "视频与分镜"],
            title: "咖啡馆固定镜头",
            description: "让画面里的蒸汽和倒影产生运动，同时保持机位稳定。",
            prompt: "咖啡馆清晨，一只白瓷杯放在靠窗的木桌上。固定机位拍摄杯沿近景，焦点保持在咖啡表面，蒸汽缓慢上升，一道行人的倒影从窗外掠过，最后回到安静的桌面。暖色自然光，柔和颗粒，全程单镜头。",
            tags: ["官方预设", "电影质感"],
            coverUrl: resolvePromptLibraryAsset("thumbs/4da56476239ccd2a.webp"),
        },
        {
            id: "short-drama-dialogue",
            category: "视频与分镜",
            categories: ["站内精选", "视频与分镜"],
            title: "古装短剧冲突对峙分镜",
            description: "适配 Seedance-2.5 等视频模型的短剧正反打过肩构图与情绪递进。",
            prompt: "90年代香港新武侠胶片质感，夜雨古刹檐下。镜头1（中近景过肩）：黑衣侠客手按剑柄侧对镜头，雨水沿斗笠滴落，语气压低说台词；镜头2（反打推近景）：对面白衣女子抬眸冷笑，眼眶微红，身后灯笼暖光在雨幕中晃动，衣袖随夜风猎猎作响。冷青雨夜与暖橙灯火形成强烈戏剧反差。",
            tags: ["官方预设", "短剧分镜", "国风古韵"],
            coverUrl: PRESET_ASSETS.scene.url,
        },
        {
            id: "fpv-cyber-shuttle",
            category: "视频与分镜",
            categories: ["站内精选", "视频与分镜"],
            title: "一镜到底都市穿行运镜",
            description: "适合做影视开场空镜、片头转场与震撼航拍推镜。",
            prompt: "一镜到底第一人称FPV航拍穿过雨后霓虹都市，镜头从高空云层急速俯冲掠过玻璃幕墙反光，钻过跨江大桥钢索与繁华夜市招牌，最后丝滑降落停在天台边缘人物背影前，全程无剪辑、运动模糊自然流畅，24fps电影级宽银幕质感。",
            tags: ["官方预设", "运镜特效", "赛博科幻"],
            coverUrl: resolvePromptLibraryAsset("thumbs/64902dd625dbcf38.webp"),
        },
        {
            id: "ecommerce-macro-drip",
            category: "视频与分镜",
            categories: ["站内精选", "视频与分镜", "电商与产品"],
            title: "护肤品水滴微距商业短片",
            description: "高频用于美妆/饮品短视频广告的高速升格微距动态提示词。",
            prompt: "商业级高速微距升格视频，晶莹玻璃瓶[品牌护肤精华]静置在浅水波纹中央，缓慢围绕瓶身微轨道环绕推进，上方落下一滴金黄精华液砸起慢动作皇冠水花与细碎气泡，棚拍环形轮廓光照亮玻璃通透折射质感，高级极简纯净背景。",
            tags: ["电商主图", "产品棚拍", "运镜特效"],
            coverUrl: resolvePromptLibraryAsset("thumbs/5a443ecdf8e7a829.webp"),
        },
        {
            id: "drama-emotional-closeup",
            category: "视频与分镜",
            categories: ["站内精选", "视频与分镜"],
            title: "人物微表情缓慢推镜",
            description: "适合情感短剧高潮段落、人物独白与眼神情绪渲染。",
            prompt: "85mm电影人像镜头缓慢前推至主角面部大特写，室内窗边侧逆光勾勒发丝与睫毛细节，主角从短暂沉默到突然眼眶含泪轻轻抬头看向镜头外，微弱风吹动几缕碎发，景深极浅背景化为柔和光斑，真实肌肤纹理与胶片细腻颗粒。",
            tags: ["短剧分镜", "写实人像", "电影质感"],
            coverUrl: PRESET_ASSETS.portrait.url,
        },
        {
            id: "ecommerce-model-lookbook",
            category: "电商与产品",
            categories: ["站内精选", "电商与产品"],
            title: "穿搭服装电商实拍大片",
            description: "替换衣服款式与场景光线，即可生成自然无AI感的上身穿搭图。",
            prompt: "淘宝高端女装Lookbook自然实拍，25岁亚洲模特身穿米白色亚麻廓形风衣漫步在午后法式梧桐街头，自然抓拍迈步瞬间，阳光穿过树叶在服装面料上投下斑驳光影，清晰还原亚麻编织肌理与纽扣细节，微仰拍九头身比例，真实自然摄影直出，无文字水印。",
            tags: ["电商主图", "穿搭时尚", "写实人像"],
            coverUrl: resolvePromptLibraryAsset("thumbs/be08c7113cbbca44.webp"),
        },
        {
            id: "ecommerce-unboxing-table",
            category: "电商与产品",
            categories: ["站内精选", "电商与产品"],
            title: "质感好物桌面开箱场景图",
            description: "适用于小红书种草、数码外设与礼盒类商品的实景主图。",
            prompt: "小红书高点击桌面场景实拍，45度俯拍视角，[核心商品]与原装礼盒拆开错落摆放在胡桃木桌面上，旁边点缀手冲咖啡杯与暖黄台灯柔光，晨光从右侧百叶窗斜射形成立体明暗条纹，色彩高级温暖，清晰对焦商品主体与质感细节，留出顶部文案空白。",
            tags: ["电商主图", "产品棚拍", "商业广告"],
            coverUrl: resolvePromptLibraryAsset("thumbs/f1402c51f4a0d487.webp"),
        },
        {
            id: "interview-outline",
            category: "音乐与文案",
            categories: ["音乐与文案"],
            title: "把采访笔记整理成提纲",
            description: "把笔记中的观点、原话和待核实问题分开，方便继续采访或写稿。",
            prompt: "阅读以下采访笔记，围绕[文章主题]整理一份提纲。给出一个工作标题，按读者理解顺序列出三个段落，各用一句话说明重点。为每段选一句笔记中已有的原话作佐证，没有原话的地方标记为待补证。最后列出两个最值得追问的问题。\n\n采访笔记：[粘贴笔记]",
            tags: ["文案脚本"],
            coverUrl: resolvePromptLibraryAsset("thumbs/5a559960ff3caf70.webp"),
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
