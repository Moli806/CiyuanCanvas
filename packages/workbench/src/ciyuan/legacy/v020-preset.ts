// 仅供 v0.20 → v1 数据迁移使用的旧版预设结构与校验函数，禁止用于新建画布。

export const V020_PRESET_WORKFLOW_PROJECT_ID = "preset-rooftop-chase-v1";
export const V020_RESTORED_PRESET_PROJECT_PREFIX = "preset-restored-";
export const V020_PRESET_WORKFLOW_TITLE = "🎬【官方预设】角色三视图到电影短片 · 一键出片";
export const V020_DEFAULT_PRESET_VIEWPORT = { x: 24, y: 140, k: 0.36 } as const;

export type V020CanvasNodeImage = {
    id: string;
    status: string;
    errorDetails?: string;
    content: string;
    storageKey?: string;
    naturalWidth: number;
    naturalHeight: number;
    bytes: number;
    mimeType: string;
};

export type V020CanvasNodeData = {
    id: string;
    type: string;
    title: string;
    position: { x: number; y: number };
    width: number;
    height: number;
    metadata?: Record<string, any>;
};

export type V020CanvasConnection = {
    id: string;
    fromNodeId: string;
    toNodeId: string;
};

export type V020CanvasProject = {
    id: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    cloud?: { revision: number; updatedAt: string };
    nodes: V020CanvasNodeData[];
    connections: V020CanvasConnection[];
    chatSessions?: unknown[];
    activeChatId?: string | null;
    backgroundMode?: string;
    showImageInfo?: boolean;
    viewport?: { x: number; y: number; k: number };
};

export function isV020PresetProjectId(id: string) {
    return id === V020_PRESET_WORKFLOW_PROJECT_ID || id.startsWith(V020_RESTORED_PRESET_PROJECT_PREFIX);
}

function resolveBaseUrl() {
    try {
        return (import.meta.env?.BASE_URL || "/").replace(/\/?$/, "/");
    } catch {
        return "/canvas/";
    }
}
const BASE = resolveBaseUrl();
const tplAsset = (file: string) => `${BASE}templates/rooftop-chase/${file}`;

export const V020_PRESET_ASSETS = {
    portrait: { url: tplAsset("heroine-portrait.jpg"), width: 960, height: 1280, bytes: 114877, mimeType: "image/jpeg" },
    threeView: { url: tplAsset("heroine-three-view.jpg"), width: 1440, height: 810, bytes: 86670, mimeType: "image/jpeg" },
    scene: { url: tplAsset("rooftop-scene.jpg"), width: 1280, height: 720, bytes: 201428, mimeType: "image/jpeg" },
    storyboard: { url: tplAsset("storyboard-sheet.jpg"), width: 1440, height: 810, bytes: 218803, mimeType: "image/jpeg" },
    video: { url: tplAsset("final-video.mp4"), width: 1280, height: 720, bytes: 5198640, mimeType: "video/mp4", durationMs: 30090 },
} as const;

export const V020_PRESET_NODE_IDS = {
    inputPortrait: "preset-input-portrait",
    inputStory: "preset-input-story",
    cfgThreeView: "preset-cfg-threeview",
    cfgScene: "preset-cfg-scene",
    cfgScript: "preset-cfg-script",
    outThreeView: "preset-out-threeview",
    outScene: "preset-out-scene",
    outScript: "preset-out-script",
    cfgStoryboard: "preset-cfg-storyboard",
    outStoryboard: "preset-out-storyboard",
    cfgVideo: "preset-cfg-video",
    outVideo: "preset-out-video",
} as const;

export const V020_PRESET_STORY_TEXT = `【项目题材】30秒韩国高燃动作大片 · 天台绝境追逐

【女主角设定】
留齐下巴粉彩粉色（pastel pink）波波头短发与轻薄刘海的韩国年轻女性，眼神凌厉坚毅；身穿哑光黑色修身战术背心套装、肩带挂具、黑色露指战术手套与系带作战靴。全程所有镜头严格锁死面部五官、发色与服装比例。

【场景与氛围】
夜幕下密集的混凝土高层公寓楼群，一座狭窄摇晃的银色钢管脚手架天桥悬于高空连接两栋天台；清冷蓝灰色月光与远处公寓火光浓烟形成强烈冷暖对比，数十名感染者沿脚手架疯狂追击。`;

export const V020_PRESET_SCRIPT_TEXT = `SCENE 01｜高空脚手架追逐（0:00–0:07）
景别与运镜：广角侧面高速跟拍，带轻微手持震颤感。
画面调度：粉发战术服女主在悬空金属脚手架天桥上全力冲刺，发丝随夜风后扬；身后感染尸群狂奔扑抓，远处楼群火光冲天。

SCENE 02｜钢管倒立极限翻转（0:07–0:14）
景别与运镜：低角度仰拍跟镜，最高点切入短暂电影慢动作。
画面调度：女主冲至竖直钢管前双手死死抓握，借惯性腾空倒立旋转一周避开下方猛扑的感染者，粉色短发随重力垂落。

SCENE 03｜狭窄金属通道冲刺（0:14–0:21）
景别与运镜：正前方中近景快速后退推轨，聚焦面部紧张神情。
画面调度：女主稳稳落地朝镜头方向狂奔，呼吸急促，身后通道护栏在尸群撞击下剧烈摇晃。

SCENE 04｜天台深渊腾空飞跃（0:21–0:30）
景别与运镜：史诗感大远景侧面轮廓跟拍 + 落地特写。
画面调度：脚手架尽头断裂，女主毫不犹豫蹬地跃入高空深渊，身体在月光与火光映衬下舒展飞越两楼间隙，伴随急促脚步声、金属断裂声与管弦打击乐高潮。`;

export const V020_PRESET_PROMPTS = {
    threeView:
        "严格参考输入角色的面部五官、粉彩粉色短发波波头与哑光黑色战术背心套装，在深灰网格标准设定背景上生成同一角色的全身正面、侧面、背面标准三视图，保持头身比例、露指手套与作战靴细节完全一致。",
    scene:
        "根据故事设定生成韩国夜景高层混凝土公寓楼群之间的悬空银色钢管脚手架天桥空镜概念图，清冷蓝灰月光与远处建筑火光浓烟形成冷暖对比，电影级写实质感，无人空镜。",
    script:
        "结合角色参考图与故事创意，拆解为一段 30 秒高燃动作短片的 4 个连续电影分镜脚本（含景别运镜与动作调度），全程保持粉发战术服女主外观一致。",
    storyboard:
        "综合角色三视图、高空天台场景设定图与 4 镜动作分镜脚本，生成一张 16:9 电影级 2×2 四宫格关键帧分镜大图：左上横向跟拍脚手架狂奔，右上低角度钢管倒立翻转，左下狭窄通道正面冲刺，右下腾空飞跃两楼天台深渊，全程锁死粉发黑色战术服女主外观。",
    video:
        "严格锁定角色三视图外观与四宫格分镜动作调度，生成一段紧张刺激的超写实韩国动作大片天台脚手架追逐戏：高空狂奔、钢管倒立旋转闪避、通道正面冲刺与飞跃天台深渊，镜头无缝追踪，带真实金属脚步、呼吸与电影管弦打击乐音效。",
} as const;

type V020PresetStepSpec = {
    configId: string;
    outputId: string;
    mode: "text" | "image" | "video" | "audio";
    model: string;
    prompt: string;
    upstreamIds: string[];
    size?: string;
    quality?: string;
    count?: number;
    textCount?: number;
    vquality?: string;
    seconds?: string;
    videoMode?: string;
};

export const V020_PRESET_STEPS: Record<string, V020PresetStepSpec> = {
    [V020_PRESET_NODE_IDS.cfgThreeView]: {
        configId: V020_PRESET_NODE_IDS.cfgThreeView,
        outputId: V020_PRESET_NODE_IDS.outThreeView,
        mode: "image",
        model: "gpt-image-2.6-flare",
        prompt: V020_PRESET_PROMPTS.threeView,
        upstreamIds: [V020_PRESET_NODE_IDS.inputPortrait, V020_PRESET_NODE_IDS.inputStory],
        size: "16:9",
        quality: "high",
        count: 1,
    },
    [V020_PRESET_NODE_IDS.cfgScene]: {
        configId: V020_PRESET_NODE_IDS.cfgScene,
        outputId: V020_PRESET_NODE_IDS.outScene,
        mode: "image",
        model: "banana-2.1",
        prompt: V020_PRESET_PROMPTS.scene,
        upstreamIds: [V020_PRESET_NODE_IDS.inputStory],
        size: "16:9",
        count: 1,
    },
    [V020_PRESET_NODE_IDS.cfgScript]: {
        configId: V020_PRESET_NODE_IDS.cfgScript,
        outputId: V020_PRESET_NODE_IDS.outScript,
        mode: "text",
        model: "gpt-6-astra",
        prompt: V020_PRESET_PROMPTS.script,
        upstreamIds: [V020_PRESET_NODE_IDS.inputPortrait, V020_PRESET_NODE_IDS.inputStory],
        textCount: 1,
    },
    [V020_PRESET_NODE_IDS.cfgStoryboard]: {
        configId: V020_PRESET_NODE_IDS.cfgStoryboard,
        outputId: V020_PRESET_NODE_IDS.outStoryboard,
        mode: "image",
        model: "gpt-image-2.6-sunburst",
        prompt: V020_PRESET_PROMPTS.storyboard,
        upstreamIds: [V020_PRESET_NODE_IDS.outThreeView, V020_PRESET_NODE_IDS.outScene, V020_PRESET_NODE_IDS.outScript],
        size: "16:9",
        quality: "high",
        count: 1,
    },
    [V020_PRESET_NODE_IDS.cfgVideo]: {
        configId: V020_PRESET_NODE_IDS.cfgVideo,
        outputId: V020_PRESET_NODE_IDS.outVideo,
        mode: "video",
        model: "Seedance-2.5-480p",
        prompt: V020_PRESET_PROMPTS.video,
        upstreamIds: [V020_PRESET_NODE_IDS.outThreeView, V020_PRESET_NODE_IDS.outStoryboard, V020_PRESET_NODE_IDS.outScript],
        size: "16:9",
        vquality: "480p",
        seconds: "30",
        videoMode: "reference",
    },
};

function presetImageSlot(id: string, asset: { url: string; width: number; height: number; bytes: number; mimeType: string }): V020CanvasNodeImage {
    return {
        id: `${id}-img`,
        status: "success",
        content: asset.url,
        naturalWidth: asset.width,
        naturalHeight: asset.height,
        bytes: asset.bytes,
        mimeType: asset.mimeType,
    };
}

export function buildV020PresetWorkflowGraph(): { nodes: V020CanvasNodeData[]; connections: V020CanvasConnection[] } {
    const portraitImg = presetImageSlot(V020_PRESET_NODE_IDS.inputPortrait, V020_PRESET_ASSETS.portrait);
    const threeViewImg = presetImageSlot(V020_PRESET_NODE_IDS.outThreeView, V020_PRESET_ASSETS.threeView);
    const sceneImg = presetImageSlot(V020_PRESET_NODE_IDS.outScene, V020_PRESET_ASSETS.scene);
    const storyboardImg = presetImageSlot(V020_PRESET_NODE_IDS.outStoryboard, V020_PRESET_ASSETS.storyboard);

    const nodes: V020CanvasNodeData[] = [
        {
            id: V020_PRESET_NODE_IDS.inputPortrait,
            type: "image",
            title: "① 角色原画参考（可点上传换你的角色）",
            position: { x: 60, y: 70 },
            width: 255,
            height: 340,
            metadata: {
                content: V020_PRESET_ASSETS.portrait.url,
                status: "success",
                naturalWidth: V020_PRESET_ASSETS.portrait.width,
                naturalHeight: V020_PRESET_ASSETS.portrait.height,
                bytes: V020_PRESET_ASSETS.portrait.bytes,
                mimeType: V020_PRESET_ASSETS.portrait.mimeType,
                images: [portraitImg],
                primaryImageId: portraitImg.id,
            },
        },
        {
            id: V020_PRESET_NODE_IDS.inputStory,
            type: "text",
            title: "② 故事创意与角色设定（双击可改字）",
            position: { x: 60, y: 460 },
            width: 332,
            height: 300,
            metadata: {
                content: V020_PRESET_STORY_TEXT,
                prompt: V020_PRESET_STORY_TEXT,
                status: "success",
                fontSize: 13,
            },
        },
        {
            id: V020_PRESET_NODE_IDS.cfgThreeView,
            type: "config",
            title: "生成配置 A · 角色三视图锁定",
            position: { x: 456, y: 40 },
            width: 340,
            height: 240,
            metadata: {
                generationMode: "image",
                model: "gpt-image-2.6-flare",
                size: "16:9",
                quality: "high",
                count: 1,
                prompt: V020_PRESET_PROMPTS.threeView,
                status: "success",
            },
        },
        {
            id: V020_PRESET_NODE_IDS.cfgScene,
            type: "config",
            title: "生成配置 B · 场景气氛概念图",
            position: { x: 456, y: 330 },
            width: 340,
            height: 240,
            metadata: {
                generationMode: "image",
                model: "banana-2.1",
                size: "16:9",
                count: 1,
                prompt: V020_PRESET_PROMPTS.scene,
                status: "success",
            },
        },
        {
            id: V020_PRESET_NODE_IDS.cfgScript,
            type: "config",
            title: "生成配置 C · AI 电影分镜拆解",
            position: { x: 456, y: 620 },
            width: 340,
            height: 240,
            metadata: {
                generationMode: "text",
                model: "gpt-6-astra",
                textCount: 1,
                prompt: V020_PRESET_PROMPTS.script,
                status: "success",
            },
        },
        {
            id: V020_PRESET_NODE_IDS.outThreeView,
            type: "image",
            title: "角色标准三视图（正 / 侧 / 背）",
            position: { x: 860, y: 58 },
            width: 352,
            height: 198,
            metadata: {
                content: V020_PRESET_ASSETS.threeView.url,
                prompt: V020_PRESET_PROMPTS.threeView,
                model: "gpt-image-2.6-flare",
                size: "16:9",
                quality: "high",
                generationType: "edit",
                references: [V020_PRESET_ASSETS.portrait.url],
                status: "success",
                naturalWidth: V020_PRESET_ASSETS.threeView.width,
                naturalHeight: V020_PRESET_ASSETS.threeView.height,
                bytes: V020_PRESET_ASSETS.threeView.bytes,
                mimeType: V020_PRESET_ASSETS.threeView.mimeType,
                images: [threeViewImg],
                primaryImageId: threeViewImg.id,
            },
        },
        {
            id: V020_PRESET_NODE_IDS.outScene,
            type: "image",
            title: "高空脚手架夜景设定图",
            position: { x: 860, y: 348 },
            width: 352,
            height: 198,
            metadata: {
                content: V020_PRESET_ASSETS.scene.url,
                prompt: V020_PRESET_PROMPTS.scene,
                model: "banana-2.1",
                size: "16:9",
                generationType: "generation",
                status: "success",
                naturalWidth: V020_PRESET_ASSETS.scene.width,
                naturalHeight: V020_PRESET_ASSETS.scene.height,
                bytes: V020_PRESET_ASSETS.scene.bytes,
                mimeType: V020_PRESET_ASSETS.scene.mimeType,
                images: [sceneImg],
                primaryImageId: sceneImg.id,
            },
        },
        {
            id: V020_PRESET_NODE_IDS.outScript,
            type: "text",
            title: "AI 拆解 4 镜动作分镜脚本",
            position: { x: 860, y: 600 },
            width: 352,
            height: 280,
            metadata: {
                content: V020_PRESET_SCRIPT_TEXT,
                prompt: V020_PRESET_PROMPTS.script,
                model: "gpt-6-astra",
                status: "success",
                fontSize: 13,
                textCount: 1,
                texts: [{ id: "preset-script-item", status: "success", content: V020_PRESET_SCRIPT_TEXT }],
                primaryTextId: "preset-script-item",
            },
        },
        {
            id: V020_PRESET_NODE_IDS.cfgStoryboard,
            type: "config",
            title: "生成配置 D · 四宫格分镜关键帧",
            position: { x: 1276, y: 330 },
            width: 340,
            height: 240,
            metadata: {
                generationMode: "image",
                model: "gpt-image-2.6-sunburst",
                size: "16:9",
                quality: "high",
                count: 1,
                prompt: V020_PRESET_PROMPTS.storyboard,
                status: "success",
            },
        },
        {
            id: V020_PRESET_NODE_IDS.outStoryboard,
            type: "image",
            title: "电影 2×2 四宫格分镜关键帧",
            position: { x: 1680, y: 348 },
            width: 352,
            height: 198,
            metadata: {
                content: V020_PRESET_ASSETS.storyboard.url,
                prompt: V020_PRESET_PROMPTS.storyboard,
                model: "gpt-image-2.6-sunburst",
                size: "16:9",
                quality: "high",
                generationType: "edit",
                references: [V020_PRESET_ASSETS.threeView.url, V020_PRESET_ASSETS.scene.url],
                status: "success",
                naturalWidth: V020_PRESET_ASSETS.storyboard.width,
                naturalHeight: V020_PRESET_ASSETS.storyboard.height,
                bytes: V020_PRESET_ASSETS.storyboard.bytes,
                mimeType: V020_PRESET_ASSETS.storyboard.mimeType,
                images: [storyboardImg],
                primaryImageId: storyboardImg.id,
            },
        },
        {
            id: V020_PRESET_NODE_IDS.cfgVideo,
            type: "config",
            title: "生成配置 E · 多镜有声动作短片",
            position: { x: 2096, y: 330 },
            width: 340,
            height: 240,
            metadata: {
                generationMode: "video",
                model: "Seedance-2.5-480p",
                size: "16:9",
                vquality: "480p",
                seconds: "30",
                videoMode: "reference",
                generateAudio: "true",
                prompt: V020_PRESET_PROMPTS.video,
                status: "success",
            },
        },
        {
            id: V020_PRESET_NODE_IDS.outVideo,
            type: "video",
            title: "🎬 最终成片 · 天台追逐战（30s 有声）",
            position: { x: 2500, y: 338 },
            width: 400,
            height: 225,
            metadata: {
                content: V020_PRESET_ASSETS.video.url,
                prompt: V020_PRESET_PROMPTS.video,
                model: "Seedance-2.5-480p",
                size: "16:9",
                vquality: "480p",
                seconds: "30",
                videoMode: "reference",
                generateAudio: "true",
                status: "success",
                naturalWidth: V020_PRESET_ASSETS.video.width,
                naturalHeight: V020_PRESET_ASSETS.video.height,
                bytes: V020_PRESET_ASSETS.video.bytes,
                mimeType: V020_PRESET_ASSETS.video.mimeType,
                durationMs: V020_PRESET_ASSETS.video.durationMs,
                references: [V020_PRESET_ASSETS.threeView.url, V020_PRESET_ASSETS.storyboard.url],
            },
        },
    ];

    const pairs: Array<[string, string]> = [
        [V020_PRESET_NODE_IDS.inputPortrait, V020_PRESET_NODE_IDS.cfgThreeView],
        [V020_PRESET_NODE_IDS.inputStory, V020_PRESET_NODE_IDS.cfgThreeView],
        [V020_PRESET_NODE_IDS.inputStory, V020_PRESET_NODE_IDS.cfgScene],
        [V020_PRESET_NODE_IDS.inputPortrait, V020_PRESET_NODE_IDS.cfgScript],
        [V020_PRESET_NODE_IDS.inputStory, V020_PRESET_NODE_IDS.cfgScript],
        [V020_PRESET_NODE_IDS.cfgThreeView, V020_PRESET_NODE_IDS.outThreeView],
        [V020_PRESET_NODE_IDS.cfgScene, V020_PRESET_NODE_IDS.outScene],
        [V020_PRESET_NODE_IDS.cfgScript, V020_PRESET_NODE_IDS.outScript],
        [V020_PRESET_NODE_IDS.outThreeView, V020_PRESET_NODE_IDS.cfgStoryboard],
        [V020_PRESET_NODE_IDS.outScene, V020_PRESET_NODE_IDS.cfgStoryboard],
        [V020_PRESET_NODE_IDS.outScript, V020_PRESET_NODE_IDS.cfgStoryboard],
        [V020_PRESET_NODE_IDS.cfgStoryboard, V020_PRESET_NODE_IDS.outStoryboard],
        [V020_PRESET_NODE_IDS.outThreeView, V020_PRESET_NODE_IDS.cfgVideo],
        [V020_PRESET_NODE_IDS.outStoryboard, V020_PRESET_NODE_IDS.cfgVideo],
        [V020_PRESET_NODE_IDS.outScript, V020_PRESET_NODE_IDS.cfgVideo],
        [V020_PRESET_NODE_IDS.cfgVideo, V020_PRESET_NODE_IDS.outVideo],
    ];

    const connections: V020CanvasConnection[] = pairs.map(([fromNodeId, toNodeId], index) => ({
        id: `preset-conn-${index + 1}`,
        fromNodeId,
        toNodeId,
    }));

    return { nodes, connections };
}

export function createV020PresetWorkflowProject(
    id = V020_PRESET_WORKFLOW_PROJECT_ID,
    title = V020_PRESET_WORKFLOW_TITLE,
): V020CanvasProject {
    const now = new Date().toISOString();
    const { nodes, connections } = buildV020PresetWorkflowGraph();
    return {
        id,
        title,
        createdAt: now,
        updatedAt: now,
        nodes,
        connections,
        chatSessions: [],
        activeChatId: null,
        backgroundMode: "dots",
        showImageInfo: false,
        viewport: { ...V020_DEFAULT_PRESET_VIEWPORT },
    };
}

function samePath(actual: string | undefined, expected: string): boolean {
    if (!actual) return false;
    try {
        const baseOrigin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "http://localhost";
        const a = new URL(actual, baseOrigin).pathname;
        const b = new URL(expected, baseOrigin).pathname;
        return a === b;
    } catch {
        return actual === expected;
    }
}

function stripChannelPrefix(model: string | undefined): string {
    if (!model) return "";
    const idx = model.indexOf("::");
    return idx >= 0 ? model.slice(idx + 2) : model;
}

function isPresetResourceNodeUnmodified(nodeId: string, nodesById: Map<string, V020CanvasNodeData>, allowEmptyOutput: boolean): boolean {
    const node = nodesById.get(nodeId);
    if (!node) return false;
    if (nodeId === V020_PRESET_NODE_IDS.inputPortrait) {
        return node.type === "image" && !node.metadata?.storageKey && samePath(node.metadata?.content, V020_PRESET_ASSETS.portrait.url);
    }
    if (nodeId === V020_PRESET_NODE_IDS.inputStory) {
        return node.type === "text" && (node.metadata?.content || "").trim() === V020_PRESET_STORY_TEXT.trim();
    }
    if (nodeId === V020_PRESET_NODE_IDS.outThreeView) {
        if (allowEmptyOutput && !node.metadata?.content && !node.metadata?.storageKey) return true;
        return node.type === "image" && !node.metadata?.storageKey && samePath(node.metadata?.content, V020_PRESET_ASSETS.threeView.url);
    }
    if (nodeId === V020_PRESET_NODE_IDS.outScene) {
        if (allowEmptyOutput && !node.metadata?.content && !node.metadata?.storageKey) return true;
        return node.type === "image" && !node.metadata?.storageKey && samePath(node.metadata?.content, V020_PRESET_ASSETS.scene.url);
    }
    if (nodeId === V020_PRESET_NODE_IDS.outStoryboard) {
        if (allowEmptyOutput && !node.metadata?.content && !node.metadata?.storageKey) return true;
        return node.type === "image" && !node.metadata?.storageKey && samePath(node.metadata?.content, V020_PRESET_ASSETS.storyboard.url);
    }
    if (nodeId === V020_PRESET_NODE_IDS.outScript) {
        const text = (node.metadata?.content || "").trim();
        if (allowEmptyOutput && !text) return true;
        return node.type === "text" && text === V020_PRESET_SCRIPT_TEXT.trim();
    }
    return false;
}

function isV020PresetConfigStepUnmodified(
    configNodeId: string,
    nodes: V020CanvasNodeData[],
    connections: V020CanvasConnection[],
    allowEmptyIntermediate = false,
    memo = new Map<string, boolean>(),
    ancestors = new Set<string>(),
): boolean {
    const cached = memo.get(configNodeId);
    if (cached !== undefined) return cached;
    if (ancestors.has(configNodeId)) return false;
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(configNodeId);

    const finish = (ok: boolean) => {
        memo.set(configNodeId, ok);
        return ok;
    };

    const spec = V020_PRESET_STEPS[configNodeId];
    if (!spec) return finish(false);
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const configNode = nodesById.get(configNodeId);
    const outputNode = nodesById.get(spec.outputId);
    if (!configNode || configNode.type !== "config" || !outputNode) return finish(false);

    const mode = configNode.metadata?.generationMode || "image";
    if (mode !== spec.mode) return finish(false);
    const actualModel = stripChannelPrefix(configNode.metadata?.model);
    if (actualModel && actualModel !== spec.model) return finish(false);
    if (spec.size && configNode.metadata?.size && configNode.metadata.size !== spec.size) return finish(false);
    if (spec.quality && configNode.metadata?.quality && configNode.metadata.quality !== spec.quality) return finish(false);
    if (spec.count && (configNode.metadata?.count || 1) !== spec.count) return finish(false);
    if (spec.textCount && (configNode.metadata?.textCount || 1) !== spec.textCount) return finish(false);
    if (spec.vquality && configNode.metadata?.vquality && configNode.metadata.vquality !== spec.vquality) return finish(false);
    if (spec.seconds && configNode.metadata?.seconds && configNode.metadata.seconds !== spec.seconds) return finish(false);
    if (spec.videoMode && configNode.metadata?.videoMode && configNode.metadata.videoMode !== spec.videoMode) return finish(false);
    if (configNode.metadata?.reasoningEffort && configNode.metadata.reasoningEffort !== "auto") return finish(false);

    const currentPrompt = (configNode.metadata?.composerContent ?? configNode.metadata?.prompt ?? "").trim();
    if (currentPrompt !== spec.prompt.trim()) return finish(false);

    const hasOutputConn = connections.some((c) => c.fromNodeId === configNodeId && c.toNodeId === spec.outputId);
    if (!hasOutputConn) return finish(false);

    const actualUpstream = connections.filter((c) => c.toNodeId === configNodeId).map((c) => c.fromNodeId).sort();
    const expectedUpstream = [...spec.upstreamIds].sort();
    if (actualUpstream.length !== expectedUpstream.length || actualUpstream.some((id, idx) => id !== expectedUpstream[idx])) {
        return finish(false);
    }

    for (const upId of spec.upstreamIds) {
        if (!isPresetResourceNodeUnmodified(upId, nodesById, allowEmptyIntermediate)) return finish(false);
        const producerStep = Object.values(V020_PRESET_STEPS).find((item) => item.outputId === upId);
        if (producerStep && !isV020PresetConfigStepUnmodified(producerStep.configId, nodes, connections, allowEmptyIntermediate, memo, nextAncestors)) {
            return finish(false);
        }
    }
    return finish(true);
}

export function isV020EntireWorkflowUnmodifiedPreset(nodes: V020CanvasNodeData[], connections: V020CanvasConnection[]): boolean {
    const configNodes = nodes.filter((node) => node.type === "config");
    if (configNodes.length !== Object.keys(V020_PRESET_STEPS).length) return false;
    return configNodes.every((node) => isV020PresetConfigStepUnmodified(node.id, nodes, connections, true));
}
