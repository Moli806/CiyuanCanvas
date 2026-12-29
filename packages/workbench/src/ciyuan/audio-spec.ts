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
    gender: "female" | "male" | "neutral";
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

export const ELEVENLABS_VOICE_PRESETS: CiyuanVoicePreset[] = [
    { id: "9lHjugDhwqoxA5MhX0az", label: "明亮闲聊女声", gender: "female", category: "生活对白" },
    { id: "E3IuT6dcpXhUwXqAw9Or", label: "温暖闲聊男声", gender: "male", category: "生活对白" },
    { id: "8RCmdqih4CKjJ7Bd3ZxT", label: "干练科普女讲师", gender: "female", category: "知识讲解" },
    { id: "5s3UifUu3OJ90z17rRMA", label: "清亮活力口播男声", gender: "male", category: "短视频口播" },
    { id: "sZB4Q3GDBENMlfIYbV8M", label: "利落美妆口播女声", gender: "female", category: "美妆与商品口播" },
    { id: "WLOnxmJlqAiX5zG0dLlu", label: "清亮视频解说男声", gender: "male", category: "视频解说" },
    { id: "4AfodMgwXps9oZFhHzoj", label: "普通话女播音员", gender: "female", category: "新闻播报" },
    { id: "pU9NaAwkoR3v0Mrg3uKz", label: "沉稳纪录片男旁白", gender: "male", category: "纪录片旁白" },
    { id: "5qr5FEpvZGzmVOPBS55W", label: "细腻故事女声", gender: "female", category: "故事旁白" },
    { id: "QAe8SYEl8U8qnxlfuLRz", label: "轻声睡前故事女声", gender: "female", category: "睡前故事" },
    { id: "pz7hOfW7kgI9kF818eDS", label: "沉稳商务解说男声", gender: "male", category: "职场与企业介绍" },
    { id: "XXxvxx0YUt8icTEFE3c6", label: "自然台式青年男声", gender: "male", category: "台式普通话对白" },
    { id: "JZLpE3AGwpKYZI2X65hN", label: "含泪独白女声", gender: "female", category: "短剧情感独白" },
    { id: "BT0SH7Hb8NRPpT5xbCgg", label: "俏皮女巫角色", gender: "female", category: "动漫角色配音" },
    { id: "rtRocV7drsrJFSQPxlD3", label: "温暖低音女声", gender: "female", category: "成熟低音女声" },
    { id: "M0TrFmFeBJS9H4xzdk8Z", label: "新加坡华语低音男声", gender: "male", category: "新加坡华语旁白" },
    { id: "cIgfFHYNnHGsenWoEwaO", label: "从容成熟男声", gender: "male", category: "沉稳中年男声" },
    { id: "cwzmKSYMCC9Aym1ymCnt", label: "可靠财经解说员", gender: "male", category: "财经与商务解说" },
    { id: "WuLq5z7nEcrhppO0ZQJw", label: "低沉微哑男声", gender: "male", category: "沙哑长篇叙事" },
    { id: "LCVQKRKeVvE8JexXtacE", label: "温柔故事爸爸", gender: "male", category: "家庭与亲子故事" },
    { id: "kGjJqO6wdwRN9iJsoeIC", label: "柔声放松引导员", gender: "female", category: "放松与睡前故事" },
    { id: "FS8UtxyDrvYcNCxVaziq", label: "台式幽默大叔", gender: "male", category: "台式大叔聊天" },
    { id: "lt7GBaCoAHWbT7JSZ5Xs", label: "温暖磁性播客男声", gender: "male", category: "磁性男声播客" },
    { id: "Z5oklYidFFuqcVQNGzYK", label: "轻柔耳语男声", gender: "male", category: "耳语与 ASMR" },
    { id: "lcRaSg5QsH61bfHjo8qM", label: "摇滚电台主持人", gender: "male", category: "摇滚电台" },
    { id: "Fo6zHX740rFxxP1fWDxu", label: "恐怖故事讲述人", gender: "male", category: "恐怖故事旁白" },
    { id: "MwQXU20wCONBtEfjFukj", label: "中性机器助手", gender: "neutral", category: "机器人角色" },
    { id: "DVE92KG0Yd4X7RoMqy8J", label: "喜剧对白男声", gender: "male", category: "情景喜剧" },
    { id: "YaHyfWIwVxVEIhSTnKOi", label: "尖细鼻音角色男声", gender: "male", category: "夸张鼻音角色" },
    { id: "BqljjWyTnrioXPCNkCd4", label: "冷淡克制角色女声", gender: "female", category: "冷感女声角色" },
    { id: "AQbPC7Yz1mwtsONnKsJn", label: "严肃冷幽默男声", gender: "male", category: "严肃幽默对白" },
    { id: "br5zxCrqmrANOZvHTTrb", label: "明亮中性旁白", gender: "neutral", category: "明亮中性叙事" },
    { id: "GtmTpQCao3r0Mlh20d92", label: "台式中英课程女讲师", gender: "female", category: "台式课程讲解" },
    { id: "bMOVbN89zTelT1wK4qNE", label: "亲切短视频说书人", gender: "male", category: "短视频故事口播" },
    { id: "xh2OInDk4GEYuYRtHx4M", label: "影评男中音", gender: "male", category: "电影与文化解说" },
    { id: "LtsCwaGioUKf3ipISxqZ", label: "粤味普通话大叔", gender: "male", category: "粤语口音普通话" },
    { id: "1AKkSX7KMPHIWuz76m0n", label: "台式中英旁白女声", gender: "female", category: "中英双语旁白" },
    { id: "wANHrjUjSeu6xPACDSus", label: "湖北口音生活对白男声", gender: "male", category: "湖北口音对白" },
    { id: "pyCpQJNpFBywhVAwOzn6", label: "自然香港粤语女声", gender: "female", category: "粤语生活与品牌" },
    { id: "QNw2aG63CKdVZC6Tafu1", label: "粤语冷幽默男声", gender: "male", category: "粤语对话与解说" },
    { id: "eVQGYWLFAYLvlBbvSyCs", label: "平静粤语说书女声", gender: "female", category: "粤语故事旁白" },
    { id: "SPRXwABrRtJGzRFBpO1H", label: "温和粤语对白男声", gender: "male", category: "温和粤语对白" },
    { id: "iN00I1rG0iipkjK4TRQ9", label: "随性粤语中年男声", gender: "male", category: "粤语中年男声" },
    { id: "m3H5X5MHcHEGcMyb4GG1", label: "松弛感性粤语男声", gender: "male", category: "粤语感性口播" },
    { id: "iCrb0E1mQG2baVhfLIGF", label: "台式磁性电台女声", gender: "female", category: "台式播客与电台" },
    { id: "YxbjaPemDJV2xlfvkiIG", label: "甜柔优雅女声", gender: "female", category: "优雅甜柔旁白" },
    { id: "hZTuv9Zqrq4yHYrEmF1r", label: "深夜电台男主持", gender: "male", category: "新加坡华语深夜电台" },
    { id: "aKCHSFIIwPcohrgtKRE4", label: "小说朗读男声", gender: "male", category: "小说有声书" },
    { id: "AAYMKjNBrET5q9uPiIQS", label: "脆弱回忆独白男声", gender: "male", category: "男性情感独白" },
    { id: "NIqnuIdrAT3LLSSxN05L", label: "清甜舒缓角色女声", gender: "female", category: "清甜童话与角色" },
    { id: "5mZxJZhSmJTjL7GoYfYI", label: "活泼偏中性男声", gender: "male", category: "年轻活泼社交口播" },
    { id: "Ca5bKgudqKJzq8YRFoAz", label: "微哑青年旁白女声", gender: "female", category: "微哑青年女声旁白" },
    { id: "V3z1DARAbkkTVEx5lmEl", label: "平和科普旁白女声", gender: "female", category: "温暖专业科普" },
    { id: "qDeYqHQrKRH839xMU4nb", label: "台式长篇朗读女声", gender: "female", category: "台式长篇朗读" },
    { id: "76X7rrvQajZEHM3u9zcd", label: "马来西亚华语男讲师", gender: "male", category: "马来西亚华语教学" },
    { id: "92woP8p2Xhz1bZO9vExr", label: "甜暖台式安抚女声", gender: "female", category: "甜暖安抚旁白" },
    { id: "aQwAQvuS5kErJvZlR7wN", label: "台式亲子故事女声", gender: "female", category: "台式亲子故事" },
    { id: "auoHciLZJwKTwYUoRTYz", label: "台式浑厚产品男声", gender: "male", category: "浑厚产品介绍" },
    { id: "m7QGIiNrWASyI5oJn4I8", label: "脆弱内心独白女声", gender: "female", category: "脆弱内心独白" },
    { id: "ggacvEjbmpoSuEinfFWs", label: "低音怀旧女声", gender: "female", category: "低音怀旧叙事" },
    { id: "UFDAUkGzdLAEJlINT3Fx", label: "亲切服务引导男声", gender: "male", category: "客服与产品引导" },
    { id: "bss6xwA9ygVKRihgIbhZ", label: "北京口音表现力女声", gender: "female", category: "北京口音对白" },
    { id: "Iqi0ix5WGtiSXX9VDZB4", label: "成熟知识讲解女声", gender: "female", category: "成熟女声知识讲解" },
    { id: "Z8Aisvg1z70p27kGvkZZ", label: "台式温柔坚定女声", gender: "female", category: "温柔坚定的引导" },
    { id: "ByhETIclHirOlWnWKhHc", label: "普通话元气短视频女声", gender: "female", category: "元气社交口播" },
    { id: "I23uc91tu5zY2PA1tKEN", label: "轻气声教学女旁白", gender: "female", category: "轻气声教学旁白" },
    { id: "t5SIDRTVMdbNUqrSAycs", label: "财经新闻女播报", gender: "female", category: "财经与商务播报" },
    { id: "2I36mEahS1u7ZnTKUoaB", label: "普通话男播音员", gender: "male", category: "普通话男声播报" },
    { id: "8uceOSflAGVvQuMt4HPh", label: "优雅戏剧播报女声", gender: "female", category: "优雅戏剧旁白" },
    { id: "nss5M23ZSzhG3Tn0b7wN", label: "层次感历史解说男声", gender: "male", category: "历史与文化解说" },
    { id: "i2gDhHnLj4CvKBpf3gPR", label: "顺滑低音播客男声", gender: "male", category: "低音播客对谈" },
    { id: "W0geWfW9qmnEg7xuqNoN", label: "俏皮台式口播女声", gender: "female", category: "台式活泼生活口播" },
];

const CANVAS_VOICE_MODELS = new Set(["Seed-Audio-1.0", "Seed-TTS-3.0", "MiniMax-Speech-2.8-HD", "MiniMax-Speech-2.8-Turbo"]);
const NOVEL_VOICE_MODELS = new Set(["Seed-Audio-1.5", "Qwen-TTS"]);
const ELEVENLABS_VOICE_MODELS = new Set(["ElevenLabs-V4"]);

export function getCiyuanVoicePresets(modelName?: string): CiyuanVoicePreset[] {
    const name = (modelName || "").trim();
    if (CANVAS_VOICE_MODELS.has(name)) return CANVAS_VOICE_PRESETS;
    if (NOVEL_VOICE_MODELS.has(name)) return NOVEL_VOICE_PRESETS;
    if (ELEVENLABS_VOICE_MODELS.has(name)) return ELEVENLABS_VOICE_PRESETS;
    return NOVEL_VOICE_PRESETS;
}

export function isVoiceCompatibleWithModel(voice: string, modelName?: string): boolean {
    const trimmed = voice.trim();
    if (!trimmed) return true;
    const name = (modelName || "").trim();
    const isNumericId = /^\d{15,}$/.test(trimmed);
    const isNovelId = /^(zh_|ICL_)/i.test(trimmed);
    const isElevenLabsId = /^[A-Za-z0-9]{16,32}$/.test(trimmed) && !isNumericId;
    if (CANVAS_VOICE_MODELS.has(name)) return !isNovelId && !isElevenLabsId;
    if (NOVEL_VOICE_MODELS.has(name)) return !isNumericId && !isElevenLabsId;
    if (ELEVENLABS_VOICE_MODELS.has(name)) return !isNumericId && !isNovelId;
    return true;
}

export function getCiyuanVoiceLabel(voice?: string, modelName?: string): string {
    const clean = sanitizeCiyuanVoice(voice, modelName);
    if (!clean) return "默认音色";
    const all = [
        ...getCiyuanVoicePresets(modelName),
        ...NOVEL_VOICE_PRESETS,
        ...CANVAS_VOICE_PRESETS,
        ...ELEVENLABS_VOICE_PRESETS,
    ];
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
