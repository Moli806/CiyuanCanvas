import type { ModelCapability } from "@infinite-canvas/shared/models";

const MODEL3D_KEYWORDS = ["seed3d", "3d生成", "3d"];
const VIDEO_KEYWORDS = ["video", "sora", "veo", "kling", "hailuo", "seedance", "vidu", "runway", "luma", "pixverse", "gemini-omni", "即梦", "可灵", "海螺"];
const AUDIO_KEYWORDS = ["audio", "tts", "speech", "voice", "music", "sound", "suno", "lyria"];
const IMAGE_KEYWORDS = ["seedream", "gpt-image", "image", "dall-e", "dalle", "imagen", "flux", "sdxl", "stable-diffusion", "midjourney", "t2i", "i2i", "nano-banana", "nano_banana", "nano banana", "nanobanana"];

/**
 * 按名称预选新增模型的用途，保存后的用途由用户选择决定。
 */
export function guessCapability(name: string): ModelCapability {
    const value = name.toLowerCase();
    if (MODEL3D_KEYWORDS.some((keyword) => value.includes(keyword))) return "model3d";
    if (VIDEO_KEYWORDS.some((keyword) => value.includes(keyword))) return "video";
    if (AUDIO_KEYWORDS.some((keyword) => value.includes(keyword))) return "audio";
    if (IMAGE_KEYWORDS.some((keyword) => value.includes(keyword))) return "image";
    if (/(?:^|[\/_-])wanx?\d/.test(value)) return "video";
    return "text";
}

/**
 * 新增模型或切换用途时，按名称和用途预选调用脚本。
 */
export function defaultCallScriptId(name: string, capability: ModelCapability) {
    if (capability === "image" && /gemini|nano[-_ ]?banana/i.test(name)) return "gemini-image";
    if (capability === "image" && /grok.*image/i.test(name)) return "grok-image";
    if (capability === "video" && /grok.*video/i.test(name)) return "grok-video-generations";
    if (capability === "audio") return "openai-chat-audio";
    if (capability === "model3d") return "openai-model3d";
    return `openai-${capability}`;
}

/**
 * 为手动添加和拉取的模型生成初始配置。
 */
export function detectChannelModel(name: string) {
    const capability = guessCapability(name);
    return { name, capability, scriptId: defaultCallScriptId(name, capability) };
}

/**
 * 按模型名称识别品牌图标，未识别时由展示组件使用通用图标。
 */
export function resolveModelIcon(model: string) {
    const name = model.toLowerCase();
    const base = import.meta.env.BASE_URL || "/";
    if (name.includes("claude") || name.includes("anthropic")) return `${base}icons/claude.svg`;
    if (name.includes("gemini") || name.includes("google") || name.includes("lyria")) return `${base}icons/gemini.svg`;
    if (name.includes("gpt") || name.includes("openai")) return `${base}icons/openai.svg`;
    if (name.includes("grok")) return `${base}icons/grok.svg`;
    if (name.includes("suno")) return `${base}icons/suno.svg`;
    if (name.includes("deepseek")) return `${base}icons/deepseek.svg`;
    if (name.includes("glm")) return `${base}icons/glm.svg`;
    return "";
}

/** 只有 currentColor 的单色图标在暗色下反色；带品牌色的图标保持原色。 */
const MONOCHROME_ICON_FILES = ["icons/openai.svg", "icons/grok.svg", "icons/suno.svg"];

export function isMonochromeModelIcon(icon: string) {
    return MONOCHROME_ICON_FILES.some((file) => icon.endsWith(file));
}
