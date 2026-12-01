import { nanoid } from "nanoid";
import type { Dispatch, SetStateAction } from "react";
import { canvasDocumentSchema, CanvasNodeType, type CanvasConnection, type CanvasGenerationMode, type CanvasNodeData, type CanvasNodeImage } from "@infinite-canvas/shared/canvas/schema/canvas";
import { getGroupResourceNodes } from "@workbench/lib/canvas/canvas-resource-references";
import type { CanvasProject } from "@workbench/stores/canvas/use-canvas-store";

export const PRESET_WORKFLOW_PROJECT_ID = "preset-rooftop-chase-v1";
export const RESTORED_PRESET_PROJECT_PREFIX = "preset-restored-";
export const PRESET_WORKFLOW_TITLE = "🎬【官方预设】角色三视图到电影短片 · 一键出片";
export const DEFAULT_PRESET_VIEWPORT = { x: 40, y: 120, k: 0.48 } as const;

export function isDefaultPresetProjectId(id: string) {
    return id === PRESET_WORKFLOW_PROJECT_ID || id.startsWith(RESTORED_PRESET_PROJECT_PREFIX);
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

export const PRESET_ASSETS = {
    portrait: { url: tplAsset("heroine-portrait.jpg"), width: 960, height: 1280, bytes: 114877, mimeType: "image/jpeg" },
    threeView: { url: tplAsset("heroine-three-view.jpg"), width: 1440, height: 810, bytes: 86670, mimeType: "image/jpeg" },
    scene: { url: tplAsset("rooftop-scene.jpg"), width: 1280, height: 720, bytes: 201428, mimeType: "image/jpeg" },
    storyboard: { url: tplAsset("storyboard-sheet.jpg"), width: 1440, height: 810, bytes: 218803, mimeType: "image/jpeg" },
    video: { url: tplAsset("final-video.mp4"), width: 1280, height: 720, bytes: 5198640, mimeType: "video/mp4", durationMs: 30090 },
} as const;

export const PRESET_NODE_IDS = {
    inputPortrait: "preset-input-portrait",
    inputStory: "preset-input-story",
    outThreeView: "preset-out-threeview",
    outScene: "preset-out-scene",
    outScript: "preset-out-script",
    outStoryboard: "preset-out-storyboard",
    outVideo: "preset-out-video",
} as const;

export const PRESET_STORY_TEXT = `【项目题材】30秒韩国高燃动作大片 · 天台绝境追逐

【女主角设定】
留齐下巴粉彩粉色（pastel pink）波波头短发与轻薄刘海的韩国年轻女性，眼神凌厉坚毅；身穿哑光黑色修身战术背心套装、肩带挂具、黑色露指战术手套与系带作战靴。全程所有镜头严格锁死面部五官、发色与服装比例。

【场景与氛围】
夜幕下密集的混凝土高层公寓楼群，一座狭窄摇晃的银色钢管脚手架天桥悬于高空连接两栋天台；清冷蓝灰色月光与远处公寓火光浓烟形成强烈冷暖对比，数十名感染者沿脚手架疯狂追击。`;

export const PRESET_SCRIPT_TEXT = `SCENE 01｜高空脚手架追逐（0:00–0:07）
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

export const PRESET_PROMPTS = {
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

export type PresetStepSpec = {
    nodeId: string;
    label: string;
    mode: CanvasGenerationMode;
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

export const PRESET_STEPS: Record<string, PresetStepSpec> = {
    [PRESET_NODE_IDS.outThreeView]: {
        nodeId: PRESET_NODE_IDS.outThreeView,
        label: "角色三视图锁定",
        mode: "image",
        model: "gpt-image-2.6-flare",
        prompt: PRESET_PROMPTS.threeView,
        upstreamIds: [PRESET_NODE_IDS.inputPortrait, PRESET_NODE_IDS.inputStory],
        size: "16:9",
        quality: "high",
        count: 1,
    },
    [PRESET_NODE_IDS.outScene]: {
        nodeId: PRESET_NODE_IDS.outScene,
        label: "高空场景设定图",
        mode: "image",
        model: "banana-2.1",
        prompt: PRESET_PROMPTS.scene,
        upstreamIds: [PRESET_NODE_IDS.inputStory],
        size: "16:9",
        count: 1,
    },
    [PRESET_NODE_IDS.outScript]: {
        nodeId: PRESET_NODE_IDS.outScript,
        label: "AI 动作分镜脚本",
        mode: "text",
        model: "gpt-6-astra",
        prompt: PRESET_PROMPTS.script,
        upstreamIds: [PRESET_NODE_IDS.inputPortrait, PRESET_NODE_IDS.inputStory],
        textCount: 1,
    },
    [PRESET_NODE_IDS.outStoryboard]: {
        nodeId: PRESET_NODE_IDS.outStoryboard,
        label: "四宫格分镜关键帧",
        mode: "image",
        model: "gpt-image-2.6-sunburst",
        prompt: PRESET_PROMPTS.storyboard,
        upstreamIds: [PRESET_NODE_IDS.outThreeView, PRESET_NODE_IDS.outScene, PRESET_NODE_IDS.outScript],
        size: "16:9",
        quality: "high",
        count: 1,
    },
    [PRESET_NODE_IDS.outVideo]: {
        nodeId: PRESET_NODE_IDS.outVideo,
        label: "30s 有声电影短片",
        mode: "video",
        model: "Seedance-2.5-480p",
        prompt: PRESET_PROMPTS.video,
        upstreamIds: [PRESET_NODE_IDS.outThreeView, PRESET_NODE_IDS.outStoryboard, PRESET_NODE_IDS.outScript],
        size: "16:9",
        vquality: "480p",
        seconds: "30",
        videoMode: "reference",
    },
};

function presetImageSlot(id: string, asset: { url: string; width: number; height: number; bytes: number; mimeType: string }): CanvasNodeImage {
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

/** 生成 v1 无 Config 节点结构的官方预设工作流图（7 个节点、11 条连线）。 */
export function buildPresetWorkflowGraph(): { nodes: CanvasNodeData[]; connections: CanvasConnection[] } {
    const portraitImg = presetImageSlot(PRESET_NODE_IDS.inputPortrait, PRESET_ASSETS.portrait);
    const threeViewImg = presetImageSlot(PRESET_NODE_IDS.outThreeView, PRESET_ASSETS.threeView);
    const sceneImg = presetImageSlot(PRESET_NODE_IDS.outScene, PRESET_ASSETS.scene);
    const storyboardImg = presetImageSlot(PRESET_NODE_IDS.outStoryboard, PRESET_ASSETS.storyboard);

    const nodes: CanvasNodeData[] = [
        {
            id: PRESET_NODE_IDS.inputPortrait,
            type: CanvasNodeType.Image,
            title: "① 角色原画参考（可点上传换你的角色）",
            position: { x: 60, y: 70 },
            width: 255,
            height: 340,
            metadata: {
                content: PRESET_ASSETS.portrait.url,
                status: "success",
                naturalWidth: PRESET_ASSETS.portrait.width,
                naturalHeight: PRESET_ASSETS.portrait.height,
                bytes: PRESET_ASSETS.portrait.bytes,
                mimeType: PRESET_ASSETS.portrait.mimeType,
                images: [portraitImg],
                primaryImageId: portraitImg.id,
            },
        },
        {
            id: PRESET_NODE_IDS.inputStory,
            type: CanvasNodeType.Text,
            title: "② 故事创意与角色设定（双击可改字）",
            position: { x: 60, y: 460 },
            width: 332,
            height: 300,
            metadata: {
                content: PRESET_STORY_TEXT,
                prompt: PRESET_STORY_TEXT,
                status: "success",
                fontSize: 13,
            },
        },
        {
            id: PRESET_NODE_IDS.outThreeView,
            type: CanvasNodeType.Image,
            title: "角色标准三视图（正 / 侧 / 背）",
            position: { x: 540, y: 58 },
            width: 352,
            height: 198,
            metadata: {
                content: PRESET_ASSETS.threeView.url,
                prompt: PRESET_PROMPTS.threeView,
                composerContent: PRESET_PROMPTS.threeView,
                model: "gpt-image-2.6-flare",
                size: "16:9",
                quality: "high",
                count: 1,
                generationType: "edit",
                references: [{ kind: "image", url: PRESET_ASSETS.portrait.url }],
                status: "success",
                naturalWidth: PRESET_ASSETS.threeView.width,
                naturalHeight: PRESET_ASSETS.threeView.height,
                bytes: PRESET_ASSETS.threeView.bytes,
                mimeType: PRESET_ASSETS.threeView.mimeType,
                images: [threeViewImg],
                primaryImageId: threeViewImg.id,
            },
        },
        {
            id: PRESET_NODE_IDS.outScene,
            type: CanvasNodeType.Image,
            title: "高空脚手架夜景设定图",
            position: { x: 540, y: 348 },
            width: 352,
            height: 198,
            metadata: {
                content: PRESET_ASSETS.scene.url,
                prompt: PRESET_PROMPTS.scene,
                composerContent: PRESET_PROMPTS.scene,
                model: "banana-2.1",
                size: "16:9",
                count: 1,
                generationType: "generation",
                status: "success",
                naturalWidth: PRESET_ASSETS.scene.width,
                naturalHeight: PRESET_ASSETS.scene.height,
                bytes: PRESET_ASSETS.scene.bytes,
                mimeType: PRESET_ASSETS.scene.mimeType,
                images: [sceneImg],
                primaryImageId: sceneImg.id,
            },
        },
        {
            id: PRESET_NODE_IDS.outScript,
            type: CanvasNodeType.Text,
            title: "AI 拆解 4 镜动作分镜脚本",
            position: { x: 540, y: 610 },
            width: 352,
            height: 280,
            metadata: {
                content: PRESET_SCRIPT_TEXT,
                prompt: PRESET_PROMPTS.script,
                composerContent: PRESET_PROMPTS.script,
                model: "gpt-6-astra",
                status: "success",
                fontSize: 13,
                textCount: 1,
                texts: [{ id: "preset-script-item", status: "success", content: PRESET_SCRIPT_TEXT }],
                primaryTextId: "preset-script-item",
            },
        },
        {
            id: PRESET_NODE_IDS.outStoryboard,
            type: CanvasNodeType.Image,
            title: "电影 2×2 四宫格分镜关键帧",
            position: { x: 1040, y: 348 },
            width: 352,
            height: 198,
            metadata: {
                content: PRESET_ASSETS.storyboard.url,
                prompt: PRESET_PROMPTS.storyboard,
                composerContent: PRESET_PROMPTS.storyboard,
                model: "gpt-image-2.6-sunburst",
                size: "16:9",
                quality: "high",
                count: 1,
                generationType: "edit",
                references: [
                    { kind: "image", url: PRESET_ASSETS.threeView.url },
                    { kind: "image", url: PRESET_ASSETS.scene.url },
                ],
                status: "success",
                naturalWidth: PRESET_ASSETS.storyboard.width,
                naturalHeight: PRESET_ASSETS.storyboard.height,
                bytes: PRESET_ASSETS.storyboard.bytes,
                mimeType: PRESET_ASSETS.storyboard.mimeType,
                images: [storyboardImg],
                primaryImageId: storyboardImg.id,
            },
        },
        {
            id: PRESET_NODE_IDS.outVideo,
            type: CanvasNodeType.Video,
            title: "🎬 最终成片 · 天台追逐战（30s 有声）",
            position: { x: 1540, y: 338 },
            width: 400,
            height: 225,
            metadata: {
                content: PRESET_ASSETS.video.url,
                prompt: PRESET_PROMPTS.video,
                composerContent: PRESET_PROMPTS.video,
                model: "Seedance-2.5-480p",
                size: "16:9",
                vquality: "480p",
                seconds: "30",
                videoMode: "reference",
                generateAudio: "true",
                status: "success",
                naturalWidth: PRESET_ASSETS.video.width,
                naturalHeight: PRESET_ASSETS.video.height,
                bytes: PRESET_ASSETS.video.bytes,
                mimeType: PRESET_ASSETS.video.mimeType,
                durationMs: PRESET_ASSETS.video.durationMs,
                references: [
                    { kind: "image", url: PRESET_ASSETS.threeView.url },
                    { kind: "image", url: PRESET_ASSETS.storyboard.url },
                ],
            },
        },
    ];

    const pairs: Array<[string, string]> = [
        [PRESET_NODE_IDS.inputPortrait, PRESET_NODE_IDS.outThreeView],
        [PRESET_NODE_IDS.inputStory, PRESET_NODE_IDS.outThreeView],
        [PRESET_NODE_IDS.inputStory, PRESET_NODE_IDS.outScene],
        [PRESET_NODE_IDS.inputPortrait, PRESET_NODE_IDS.outScript],
        [PRESET_NODE_IDS.inputStory, PRESET_NODE_IDS.outScript],
        [PRESET_NODE_IDS.outThreeView, PRESET_NODE_IDS.outStoryboard],
        [PRESET_NODE_IDS.outScene, PRESET_NODE_IDS.outStoryboard],
        [PRESET_NODE_IDS.outScript, PRESET_NODE_IDS.outStoryboard],
        [PRESET_NODE_IDS.outThreeView, PRESET_NODE_IDS.outVideo],
        [PRESET_NODE_IDS.outStoryboard, PRESET_NODE_IDS.outVideo],
        [PRESET_NODE_IDS.outScript, PRESET_NODE_IDS.outVideo],
    ];

    const connections: CanvasConnection[] = pairs.map(([fromNodeId, toNodeId], index) => ({
        id: `preset-conn-${index + 1}`,
        fromNodeId,
        toNodeId,
    }));

    return { nodes, connections };
}

export function createPresetWorkflowProject(id = PRESET_WORKFLOW_PROJECT_ID, title = PRESET_WORKFLOW_TITLE): CanvasProject {
    const now = new Date().toISOString();
    const { nodes, connections } = buildPresetWorkflowGraph();
    const doc = canvasDocumentSchema.parse({
        schemaVersion: 1,
        id,
        title,
        createdAt: now,
        updatedAt: now,
        nodes,
        connections,
    });
    return {
        ...doc,
        backgroundMode: "dots",
        showImageInfo: false,
        viewport: { ...DEFAULT_PRESET_VIEWPORT },
    };
}

export function createPresetWorkflowCopyTitle(existingCount: number) {
    return existingCount <= 0 ? PRESET_WORKFLOW_TITLE : `${PRESET_WORKFLOW_TITLE} (${existingCount + 1})`;
}

/** 仅当账号下既无预设项目、也无官方预设墓碑时，自动初始化置顶官方预设。 */
export async function ensureDefaultPresetProject() {
    const { useCanvasStore } = await import("@workbench/stores/canvas/use-canvas-store");
    await useCanvasStore.getState().load().catch(() => undefined);
    const state = useCanvasStore.getState();
    if (!state.hydrated || Object.keys(state.projectDeletions).length > 0) return;
    if (state.projects.some((project) => isDefaultPresetProjectId(project.id))) return;
    if (state.deletedProjects.some((item) => item.id === PRESET_WORKFLOW_PROJECT_ID)) return;

    const preset = createPresetWorkflowProject(PRESET_WORKFLOW_PROJECT_ID);
    state.replaceProjects([preset, ...state.projects], state.deletedProjects);
}

/** 打开现有官方预设，或恢复/新建一套官方预设副本并返回项目 ID。 */
export async function openOrCreatePresetProject(asCopy = false): Promise<string | null> {
    const { useCanvasStore } = await import("@workbench/stores/canvas/use-canvas-store");
    await useCanvasStore.getState().load().catch(() => undefined);
    const state = useCanvasStore.getState();
    if (!state.hydrated || Object.keys(state.projectDeletions).length > 0) return null;

    if (!asCopy) {
        const existing = state.projects.find((project) => isDefaultPresetProjectId(project.id));
        if (existing) return existing.id;
    }

    const canReuseDefaultId =
        !asCopy &&
        !state.projects.some((project) => project.id === PRESET_WORKFLOW_PROJECT_ID) &&
        !state.deletedProjects.some((item) => item.id === PRESET_WORKFLOW_PROJECT_ID);
    const presetCount = state.projects.filter((project) => isDefaultPresetProjectId(project.id)).length;
    const id = canReuseDefaultId ? PRESET_WORKFLOW_PROJECT_ID : `${RESTORED_PRESET_PROJECT_PREFIX}${nanoid(8)}`;
    const title = asCopy ? createPresetWorkflowCopyTitle(presetCount) : PRESET_WORKFLOW_TITLE;
    const preset = createPresetWorkflowProject(id, title);
    state.replaceProjects([preset, ...state.projects], state.deletedProjects);
    return id;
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

function expectedNodeTypeForMode(mode: CanvasGenerationMode): CanvasNodeType {
    if (mode === "video") return CanvasNodeType.Video;
    if (mode === "audio") return CanvasNodeType.Audio;
    if (mode === "text") return CanvasNodeType.Text;
    return CanvasNodeType.Image;
}

function isPresetResourceNodeUnmodified(nodeId: string, nodesById: Map<string, CanvasNodeData>, allowEmptyOutput: boolean): boolean {
    const node = nodesById.get(nodeId);
    if (!node) return false;
    if (nodeId === PRESET_NODE_IDS.inputPortrait) {
        return node.type === CanvasNodeType.Image && !node.metadata?.storageKey && samePath(node.metadata?.content, PRESET_ASSETS.portrait.url);
    }
    if (nodeId === PRESET_NODE_IDS.inputStory) {
        return node.type === CanvasNodeType.Text && (node.metadata?.content || "").trim() === PRESET_STORY_TEXT.trim();
    }
    if (nodeId === PRESET_NODE_IDS.outThreeView) {
        if (allowEmptyOutput && !node.metadata?.content && !node.metadata?.storageKey) return true;
        return node.type === CanvasNodeType.Image && !node.metadata?.storageKey && samePath(node.metadata?.content, PRESET_ASSETS.threeView.url);
    }
    if (nodeId === PRESET_NODE_IDS.outScene) {
        if (allowEmptyOutput && !node.metadata?.content && !node.metadata?.storageKey) return true;
        return node.type === CanvasNodeType.Image && !node.metadata?.storageKey && samePath(node.metadata?.content, PRESET_ASSETS.scene.url);
    }
    if (nodeId === PRESET_NODE_IDS.outStoryboard) {
        if (allowEmptyOutput && !node.metadata?.content && !node.metadata?.storageKey) return true;
        return node.type === CanvasNodeType.Image && !node.metadata?.storageKey && samePath(node.metadata?.content, PRESET_ASSETS.storyboard.url);
    }
    if (nodeId === PRESET_NODE_IDS.outScript) {
        const text = (node.metadata?.content || "").trim();
        if (allowEmptyOutput && !text) return true;
        return node.type === CanvasNodeType.Text && text === PRESET_SCRIPT_TEXT.trim();
    }
    return false;
}

/**
 * 判断某个预设输出步骤及其整条上游链路是否仍保持未改动（用于决定是否走免费模拟演示）。
 * `strict = false`（即 allowEmptyIntermediate = false）用于“一键运行”前逐项检测或中间产物检查；
 * `strict = true`（即 allowEmptyIntermediate = true）允许已被清空待重生成的中间产物沿用免费分支，只要参数与上游输入未变。
 */
export function isPresetStepUnmodified(
    nodeId: string,
    nodes: CanvasNodeData[],
    connections: CanvasConnection[],
    strict = false,
    promptOverride?: string,
    memo = new Map<string, boolean>(),
    ancestors = new Set<string>(),
): boolean {
    const cacheKey = `${nodeId}:${promptOverride ?? ""}`;
    const cached = memo.get(cacheKey);
    if (cached !== undefined) return cached;
    if (ancestors.has(nodeId)) return false;
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(nodeId);

    const finish = (ok: boolean) => {
        memo.set(cacheKey, ok);
        return ok;
    };

    const spec = PRESET_STEPS[nodeId];
    if (!spec) return finish(false);
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const node = nodesById.get(nodeId);
    if (!node || node.type !== expectedNodeTypeForMode(spec.mode)) return finish(false);

    const actualModel = stripChannelPrefix(node.metadata?.model);
    if (actualModel && actualModel !== spec.model) return finish(false);
    if (spec.size && node.metadata?.size && node.metadata.size !== spec.size) return finish(false);
    if (spec.quality && node.metadata?.quality && node.metadata.quality !== spec.quality) return finish(false);
    if (spec.count && (node.metadata?.count || 1) !== spec.count) return finish(false);
    if (spec.textCount && (node.metadata?.textCount || 1) !== spec.textCount) return finish(false);
    if (spec.vquality && node.metadata?.vquality && node.metadata.vquality !== spec.vquality) return finish(false);
    if (spec.seconds && node.metadata?.seconds && node.metadata.seconds !== spec.seconds) return finish(false);
    if (spec.videoMode && node.metadata?.videoMode && node.metadata.videoMode !== spec.videoMode) return finish(false);
    if (node.metadata?.reasoningEffort && node.metadata.reasoningEffort !== "auto") return finish(false);

    const currentPrompt = (promptOverride ?? node.metadata?.composerContent ?? node.metadata?.prompt ?? "").trim();
    if (currentPrompt !== spec.prompt.trim()) return finish(false);

    const actualUpstream = connections.filter((c) => c.toNodeId === nodeId).map((c) => c.fromNodeId).sort();
    const expectedUpstream = [...spec.upstreamIds].sort();
    if (actualUpstream.length !== expectedUpstream.length || actualUpstream.some((id, idx) => id !== expectedUpstream[idx])) {
        return finish(false);
    }

    for (const upId of spec.upstreamIds) {
        if (!isPresetResourceNodeUnmodified(upId, nodesById, strict)) return finish(false);
        if (PRESET_STEPS[upId] && !isPresetStepUnmodified(upId, nodes, connections, strict, undefined, memo, nextAncestors)) {
            return finish(false);
        }
    }
    return finish(true);
}

export function hasPresetWorkflowNodes(nodes: CanvasNodeData[]) {
    return nodes.some((node) => node.id in PRESET_STEPS || node.id === PRESET_NODE_IDS.inputPortrait || node.id === PRESET_NODE_IDS.inputStory);
}

export function isEntireWorkflowUnmodifiedPreset(nodes: CanvasNodeData[], connections: CanvasConnection[]): boolean {
    const stepIds = Object.keys(PRESET_STEPS);
    if (!stepIds.every((id) => nodes.some((node) => node.id === id))) return false;
    return stepIds.every((id) => isPresetStepUnmodified(id, nodes, connections, true));
}

/** 按拓扑依赖将工作流可生成节点（Preset 步骤或含提示词的输出节点）分组为并行批次。 */
export function buildWorkflowStages(nodes: CanvasNodeData[], connections: CanvasConnection[]): CanvasNodeData[][] {
    const stepNodes = nodes.filter(
        (node) =>
            node.id in PRESET_STEPS ||
            (node.id !== PRESET_NODE_IDS.inputPortrait &&
                node.id !== PRESET_NODE_IDS.inputStory &&
                node.type !== CanvasNodeType.Group &&
                Boolean((node.metadata?.composerContent ?? node.metadata?.prompt ?? "").trim())),
    );
    if (!stepNodes.length) return [];

    const stepIds = new Set(stepNodes.map((node) => node.id));
    const nodesById = new Map(nodes.map((node) => [node.id, node]));
    const depsByNodeId = new Map<string, Set<string>>();

    for (const step of stepNodes) {
        const deps = new Set<string>();
        for (const conn of connections) {
            if (conn.toNodeId !== step.id) continue;
            const source = nodesById.get(conn.fromNodeId);
            if (!source) continue;
            const expanded = source.type === CanvasNodeType.Group ? getGroupResourceNodes(source.id, nodes) : [source];
            for (const item of expanded) {
                if (stepIds.has(item.id) && item.id !== step.id) deps.add(item.id);
            }
        }
        depsByNodeId.set(step.id, deps);
    }

    const remaining = new Map(stepNodes.map((node) => [node.id, node]));
    const stages: CanvasNodeData[][] = [];
    while (remaining.size > 0) {
        const ready = Array.from(remaining.values())
            .filter((node) => {
                const deps = depsByNodeId.get(node.id);
                return !deps || Array.from(deps).every((depId) => !remaining.has(depId));
            })
            .sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y);

        if (!ready.length) {
            const fallback = Array.from(remaining.values()).sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y)[0];
            stages.push([fallback]);
            remaining.delete(fallback.id);
            continue;
        }
        stages.push(ready);
        ready.forEach((node) => remaining.delete(node.id));
    }
    return stages;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
        }
        const timer = window.setTimeout(() => {
            signal.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            window.clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        };
        signal.addEventListener("abort", onAbort, { once: true });
    });
}

/** 模拟官方预设步骤的无扣费演示（完整 3 阶段总耗时约 23 秒，支持中止；绝不写入 webVideoTask）。 */
export async function simulatePresetStep(
    nodeId: string,
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>,
    signal: AbortSignal,
): Promise<void> {
    const spec = PRESET_STEPS[nodeId];
    if (!spec) return;

    const patchOutput = (patch: Partial<CanvasNodeData["metadata"]>) => {
        setNodes((prev) =>
            prev.map((node) =>
                node.id === nodeId
                    ? { ...node, metadata: { ...node.metadata, ...patch, errorDetails: undefined } }
                    : node,
            ),
        );
    };

    if (nodeId === PRESET_NODE_IDS.outScript) {
        const itemId = "preset-script-item";
        patchOutput({
            content: "",
            status: "loading",
            progressLabel: "gpt-6-astra 思考分镜结构…",
            texts: [{ id: itemId, status: "loading", content: "" }],
            primaryTextId: itemId,
        });
        await abortableSleep(900, signal);
        let cursor = 0;
        const full = PRESET_SCRIPT_TEXT;
        while (cursor < full.length) {
            const step = full[cursor] === "\n" ? 2 : 9;
            cursor = Math.min(full.length, cursor + step);
            const partial = full.slice(0, cursor);
            patchOutput({
                content: partial,
                status: "loading",
                progressLabel: undefined,
                texts: [{ id: itemId, status: "loading", content: partial }],
                primaryTextId: itemId,
            });
            await abortableSleep(full[cursor - 1] === "\n" ? 130 : 58, signal);
        }
        patchOutput({
            content: full,
            status: "success",
            progressLabel: undefined,
            texts: [{ id: itemId, status: "success", content: full }],
            primaryTextId: itemId,
        });
        return;
    }

    if (nodeId === PRESET_NODE_IDS.outThreeView || nodeId === PRESET_NODE_IDS.outScene || nodeId === PRESET_NODE_IDS.outStoryboard) {
        const asset =
            nodeId === PRESET_NODE_IDS.outThreeView
                ? PRESET_ASSETS.threeView
                : nodeId === PRESET_NODE_IDS.outScene
                  ? PRESET_ASSETS.scene
                  : PRESET_ASSETS.storyboard;
        const phases =
            nodeId === PRESET_NODE_IDS.outThreeView
                ? [
                      { ms: 1850, text: "锁定角色五官与发色 · 24%" },
                      { ms: 2200, text: "绘制正 / 侧 / 背三视图 · 63%" },
                      { ms: 1950, text: "校准战术服细节一致性 · 91%" },
                  ]
                : nodeId === PRESET_NODE_IDS.outScene
                  ? [
                        { ms: 1650, text: "构建高空脚手架透视 · 28%" },
                        { ms: 1850, text: "渲染夜景月光与火光 · 67%" },
                        { ms: 1550, text: "细化混凝土与金属质感 · 92%" },
                    ]
                  : [
                        { ms: 1950, text: "融合角色三视图与夜景设定 · 22%" },
                        { ms: 2350, text: "绘制 2×2 四宫格动作分镜 · 61%" },
                        { ms: 1950, text: "统一电影光影与景深 · 89%" },
                    ];
        const slotId = `${nodeId}-img`;
        patchOutput({
            content: "",
            storageKey: undefined,
            status: "loading",
            progressLabel: phases[0].text,
            images: [{ id: slotId, status: "loading", content: "", naturalWidth: 0, naturalHeight: 0, bytes: 0, mimeType: "" }],
            primaryImageId: slotId,
        });
        for (let i = 0; i < phases.length; i += 1) {
            if (i > 0) patchOutput({ progressLabel: phases[i].text });
            await abortableSleep(phases[i].ms, signal);
        }
        const doneSlot: CanvasNodeImage = {
            id: slotId,
            status: "success",
            content: asset.url,
            naturalWidth: asset.width,
            naturalHeight: asset.height,
            bytes: asset.bytes,
            mimeType: asset.mimeType,
        };
        patchOutput({
            content: asset.url,
            storageKey: undefined,
            status: "success",
            progressLabel: undefined,
            naturalWidth: asset.width,
            naturalHeight: asset.height,
            bytes: asset.bytes,
            mimeType: asset.mimeType,
            images: [doneSlot],
            primaryImageId: doneSlot.id,
        });
        return;
    }

    if (nodeId === PRESET_NODE_IDS.outVideo) {
        const phases = [
            { ms: 1500, text: "Seedance 任务排队受理 · 8%" },
            { ms: 1850, text: "锁定角色外观与分镜连续性 · 24%" },
            { ms: 2100, text: "生成脚手架狂奔与倒立翻转 · 47%" },
            { ms: 2100, text: "渲染通道冲刺与天台飞跃 · 72%" },
            { ms: 1750, text: "合成脚步声与电影打击乐 · 89%" },
            { ms: 1200, text: "封装 720P 有声成片 · 96%" },
        ];
        patchOutput({
            content: "",
            storageKey: undefined,
            webVideoTask: undefined,
            webVideoSubmissionId: undefined,
            status: "loading",
            progressLabel: phases[0].text,
        });
        for (let i = 0; i < phases.length; i += 1) {
            if (i > 0) patchOutput({ progressLabel: phases[i].text });
            await abortableSleep(phases[i].ms, signal);
        }
        patchOutput({
            content: PRESET_ASSETS.video.url,
            storageKey: undefined,
            webVideoTask: undefined,
            webVideoSubmissionId: undefined,
            status: "success",
            progressLabel: undefined,
            naturalWidth: PRESET_ASSETS.video.width,
            naturalHeight: PRESET_ASSETS.video.height,
            bytes: PRESET_ASSETS.video.bytes,
            mimeType: PRESET_ASSETS.video.mimeType,
            durationMs: PRESET_ASSETS.video.durationMs,
        });
    }
}
