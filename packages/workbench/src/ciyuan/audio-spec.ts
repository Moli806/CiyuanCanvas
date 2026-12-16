import type { CiyuanAudioSpec } from "./catalog";

const LEGACY_OPENAI_VOICES = new Set([
    "alloy",
    "ash",
    "ballad",
    "coral",
    "echo",
    "fable",
    "onyx",
    "nova",
    "sage",
    "shimmer",
    "verse",
]);

export const DEFAULT_MUSIC_DURATIONS = [30, 60, 120, 180, 240, 360] as const;
export const DEFAULT_AUDIO_FORMATS = ["mp3", "wav", "ogg_opus"] as const;
export const DEFAULT_SAMPLE_RATES = [8000, 16000, 24000, 32000, 44100, 48000] as const;

export const AUDIO_FORMAT_LABELS: Record<string, string> = {
    mp3: "MP3",
    wav: "WAV",
    ogg_opus: "OGG Opus",
};

export function isLegacyOpenAiVoice(voice?: string): boolean {
    const trimmed = (voice || "").trim().toLowerCase();
    return Boolean(trimmed && LEGACY_OPENAI_VOICES.has(trimmed));
}

export interface CiyuanVoicePreset {
    id: string;
    label: string;
    gender: "female" | "male";
    category?: string;
}

export const NOVEL_VOICE_PRESETS: CiyuanVoicePreset[] = [
    { id: "zh_female_tuanzi_uranus_bigtts", label: "团子 2.0", gender: "female", category: "通用" },
    { id: "zh_female_vv_uranus_bigtts", label: "Vivi 2.0", gender: "female", category: "通用" },
    { id: "zh_female_xiaohe_uranus_bigtts", label: "小何 2.0", gender: "female", category: "通用" },
    { id: "zh_male_wennuanahu_uranus_bigtts", label: "温暖阿虎 2.0", gender: "male", category: "通用" },
    { id: "zh_male_jieshuoxiaoming_uranus_bigtts", label: "解说小明 2.0", gender: "male", category: "解说" },
    { id: "zh_male_guanggaojieshuo_uranus_bigtts", label: "广告解说 2.0", gender: "male", category: "解说" },
    { id: "zh_male_cixingjieshuonan_uranus_bigtts", label: "磁性解说男声 2.0", gender: "male", category: "解说" },
    { id: "zh_female_wenroumama_uranus_bigtts", label: "温柔妈妈 2.0", gender: "female", category: "故事" },
    { id: "zh_female_meilinvyou_uranus_bigtts", label: "魅力女友 2.0", gender: "female", category: "情感" },
    { id: "zh_male_liufei_uranus_bigtts", label: "刘飞 2.0", gender: "male", category: "通用" },
    { id: "zh_male_shaonianzixin_uranus_bigtts", label: "少年梓辛 2.0", gender: "male", category: "少年" },
    { id: "zh_male_taocheng_uranus_bigtts", label: "小天 2.0", gender: "male", category: "通用" },
    { id: "zh_male_m191_uranus_bigtts", label: "云舟 2.0", gender: "male", category: "通用" },
    { id: "zh_male_qingshuangnanda_uranus_bigtts", label: "清爽男大 2.0", gender: "male", category: "青年" },
    { id: "zh_female_tiexinnvsheng_uranus_bigtts", label: "贴心女声 2.0", gender: "female", category: "情感" },
    { id: "ICL_uranus_zh_female_kefuwanjun_tob", label: "客服婉君 2.0", gender: "female", category: "客服" },
    { id: "zh_female_qiaopinv_uranus_bigtts", label: "俏皮女声 2.0", gender: "female", category: "情感" },
    { id: "zh_female_gujie_uranus_bigtts", label: "顾姐 2.0", gender: "female", category: "故事" },
    { id: "zh_female_shaoergushi_uranus_bigtts", label: "少儿故事 2.0", gender: "female", category: "故事" },
    { id: "zh_male_tiancaitongsheng_uranus_bigtts", label: "天才童声 2.0", gender: "male", category: "童声" },
];

export const CANVAS_VOICE_PRESETS: CiyuanVoicePreset[] = [
    { id: "7592679314714268186", label: "生动解说", gender: "male", category: "解说" },
    { id: "7592679474223649318", label: "精品有声书", gender: "female", category: "故事" },
    { id: "7595874585833116170", label: "灵动女声", gender: "female", category: "通用" },
    { id: "7595864918235025961", label: "厚实男声", gender: "male", category: "通用" },
    { id: "7595864529204941348", label: "阳光美眉", gender: "female", category: "青年" },
    { id: "7595864590013960747", label: "苏感低音", gender: "male", category: "情感" },
    { id: "7595862660667675178", label: "磁性男主播", gender: "male", category: "解说" },
    { id: "7595863083214443014", label: "清醒语录", gender: "female", category: "情感" },
    { id: "7595864041617101353", label: "甜美软妹", gender: "female", category: "青年" },
    { id: "7366933865698431515", label: "活泼女声", gender: "female", category: "通用" },
    { id: "7382879228393427493", label: "开朗学长", gender: "male", category: "青年" },
    { id: "7459778019725414962", label: "妩媚女声", gender: "female", category: "情感" },
    { id: "7462472428438950452", label: "活泼女孩", gender: "female", category: "青年" },
    { id: "7595874438051009050", label: "和蔼奶奶", gender: "female", category: "角色" },
    { id: "7595860804197421594", label: "萌娃百科", gender: "female", category: "童声" },
    { id: "7023305056589976095", label: "天津小哥", gender: "male", category: "方言" },
    { id: "7200262470802346557", label: "台湾男生", gender: "male", category: "方言" },
    { id: "7203252693555483196", label: "黛玉", gender: "female", category: "角色" },
    { id: "7236944659547689531", label: "猴哥", gender: "male", category: "角色" },
    { id: "7595864466315547142", label: "唐僧", gender: "male", category: "角色" },
];

const CANVAS_VOICE_MODELS = new Set(["Seed-Audio-1.0", "Seed-TTS-3.0", "MiniMax-Speech-2.8-HD", "MiniMax-Speech-2.8-Turbo"]);
const NOVEL_VOICE_MODELS = new Set(["Seed-Audio-1.5", "Qwen-TTS"]);

export function getCiyuanVoicePresets(modelName?: string): CiyuanVoicePreset[] {
    const name = (modelName || "").trim();
    if (CANVAS_VOICE_MODELS.has(name)) return CANVAS_VOICE_PRESETS;
    if (NOVEL_VOICE_MODELS.has(name)) return NOVEL_VOICE_PRESETS;
    return NOVEL_VOICE_PRESETS;
}

export function isVoiceCompatibleWithModel(voice: string, modelName?: string): boolean {
    const trimmed = voice.trim();
    if (!trimmed) return true;
    const name = (modelName || "").trim();
    const isNumericId = /^\d{15,}$/.test(trimmed);
    const isNovelId = /^(zh_|ICL_)/i.test(trimmed);
    if (CANVAS_VOICE_MODELS.has(name)) return !isNovelId;
    if (NOVEL_VOICE_MODELS.has(name)) return !isNumericId;
    return true;
}

export function getCiyuanVoiceLabel(voice?: string, modelName?: string): string {
    const clean = sanitizeCiyuanVoice(voice, modelName);
    if (!clean) return "默认音色";
    const all = [...getCiyuanVoicePresets(modelName), ...NOVEL_VOICE_PRESETS, ...CANVAS_VOICE_PRESETS];
    return all.find((item) => item.id === clean)?.label || clean;
}

export function sanitizeCiyuanVoice(voice?: string, modelName?: string): string {
    const trimmed = (voice || "").trim();
    if (!trimmed || isLegacyOpenAiVoice(trimmed)) return "";
    if (modelName && !isVoiceCompatibleWithModel(trimmed, modelName)) return "";
    return trimmed;
}

export function clampMusicDuration(
    raw: unknown,
    spec?: Pick<CiyuanAudioSpec, "min_duration" | "max_duration" | "default_duration">,
): number {
    const min = spec?.min_duration && spec.min_duration > 0 ? Math.round(spec.min_duration) : 30;
    const max = spec?.max_duration && spec.max_duration >= min ? Math.round(spec.max_duration) : 360;
    const fallback = spec?.default_duration && spec.default_duration >= min && spec.default_duration <= max
        ? Math.round(spec.default_duration)
        : Math.min(max, Math.max(min, 60));
    const num = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
    if (!Number.isFinite(num) || num <= 0) return fallback;
    return Math.min(max, Math.max(min, Math.round(num)));
}

export function normalizeCiyuanAudioFormat(raw: string | undefined, spec?: CiyuanAudioSpec): string {
    const allowed = spec?.formats?.length ? spec.formats : [...DEFAULT_AUDIO_FORMATS];
    const normalized = (raw || "").trim().toLowerCase();
    if (normalized && allowed.includes(normalized)) return normalized;
    return allowed[0] || "mp3";
}

export function normalizeCiyuanSampleRate(raw: unknown, spec?: CiyuanAudioSpec): number {
    const allowed = spec?.sample_rates?.length ? spec.sample_rates : [...DEFAULT_SAMPLE_RATES];
    const num = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
    if (Number.isInteger(num) && allowed.includes(num)) return num;
    return allowed.includes(44100) ? 44100 : (allowed[0] ?? 44100);
}

export function ciyuanAudioFormatLabel(format?: string, spec?: CiyuanAudioSpec): string {
    const normalized = normalizeCiyuanAudioFormat(format, spec);
    return AUDIO_FORMAT_LABELS[normalized] || normalized.toUpperCase();
}

export function ciyuanSampleRateLabel(sampleRate?: unknown, spec?: CiyuanAudioSpec): string {
    const rate = normalizeCiyuanSampleRate(sampleRate, spec);
    return `${rate / 1000}kHz`;
}
