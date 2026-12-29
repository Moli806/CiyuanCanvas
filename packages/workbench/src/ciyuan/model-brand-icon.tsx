import type { ComponentType } from "react";
import { Cpu } from "lucide-react";
import ClaudeColor from "@lobehub/icons/es/Claude/components/Color";
import DeepSeekColor from "@lobehub/icons/es/DeepSeek/components/Color";
import DoubaoColor from "@lobehub/icons/es/Doubao/components/Color";
import ElevenLabsMono from "@lobehub/icons/es/ElevenLabs/components/Mono";
import GeminiColor from "@lobehub/icons/es/Gemini/components/Color";
import GrokMono from "@lobehub/icons/es/Grok/components/Mono";
import HappyHorseMono from "@lobehub/icons/es/HappyHorse/components/Mono";
import HunyuanColor from "@lobehub/icons/es/Hunyuan/components/Color";
import KimiColor from "@lobehub/icons/es/Kimi/components/Color";
import KlingColor from "@lobehub/icons/es/Kling/components/Color";
import MetaColor from "@lobehub/icons/es/Meta/components/Color";
import MidjourneyMono from "@lobehub/icons/es/Midjourney/components/Mono";
import MinimaxColor from "@lobehub/icons/es/Minimax/components/Color";
import MoonshotMono from "@lobehub/icons/es/Moonshot/components/Mono";
import NanoBananaColor from "@lobehub/icons/es/NanoBanana/components/Color";
import OpenAIMono from "@lobehub/icons/es/OpenAI/components/Mono";
import QwenColor from "@lobehub/icons/es/Qwen/components/Color";
import StepfunMono from "@lobehub/icons/es/Stepfun/components/Mono";
import ViduColor from "@lobehub/icons/es/Vidu/components/Color";
import XiaomiMiMoMono from "@lobehub/icons/es/XiaomiMiMo/components/Mono";
import ZhipuColor from "@lobehub/icons/es/Zhipu/components/Color";
import wanIcon from "../assets/wan.png";

type BrandIcon = ComponentType<{ size?: number | string }>;

function WanIcon({ size = 16 }: { size?: number | string }) {
    return <img src={wanIcon} alt="" className="shrink-0 object-contain" style={{ width: size, height: size }} />;
}

const ICONS: Record<string, BrandIcon> = {
    OpenAI: OpenAIMono,
    "OpenAI.Color": OpenAIMono,
    Claude: ClaudeColor,
    "Claude.Color": ClaudeColor,
    Anthropic: ClaudeColor,
    "Anthropic.Color": ClaudeColor,
    Gemini: GeminiColor,
    "Gemini.Color": GeminiColor,
    Google: GeminiColor,
    "Google.Color": GeminiColor,
    Kling: KlingColor,
    "Kling.Color": KlingColor,
    Doubao: DoubaoColor,
    "Doubao.Color": DoubaoColor,
    Vidu: ViduColor,
    "Vidu.Color": ViduColor,
    HappyHorse: HappyHorseMono,
    "HappyHorse.Color": HappyHorseMono,
    Minimax: MinimaxColor,
    "Minimax.Color": MinimaxColor,
    Qwen: QwenColor,
    "Qwen.Color": QwenColor,
    Wan: WanIcon,
    "Wan.Color": WanIcon,
    NanoBanana: NanoBananaColor,
    "NanoBanana.Color": NanoBananaColor,
    Zhipu: ZhipuColor,
    "Zhipu.Color": ZhipuColor,
    DeepSeek: DeepSeekColor,
    "DeepSeek.Color": DeepSeekColor,
    Grok: GrokMono,
    "Grok.Color": GrokMono,
    XAI: GrokMono,
    "XAI.Color": GrokMono,
    Hunyuan: HunyuanColor,
    "Hunyuan.Color": HunyuanColor,
    Kimi: KimiColor,
    "Kimi.Color": KimiColor,
    Moonshot: MoonshotMono,
    "Moonshot.Color": MoonshotMono,
    Midjourney: MidjourneyMono,
    "Midjourney.Color": MidjourneyMono,
    Meta: MetaColor,
    "Meta.Color": MetaColor,
    ElevenLabs: ElevenLabsMono,
    "ElevenLabs.Color": ElevenLabsMono,
    Stepfun: StepfunMono,
    "Stepfun.Color": StepfunMono,
    XiaomiMiMo: XiaomiMiMoMono,
    "XiaomiMiMo.Color": XiaomiMiMoMono,
};

export function hasBrandIcon(icon?: string): boolean {
    return Boolean(icon && ICONS[icon]);
}

export function ModelBrandIcon({ icon, size = 16 }: { icon?: string; size?: number }) {
    const Icon = icon ? ICONS[icon] : undefined;
    if (!Icon) return <Cpu className="shrink-0 opacity-70" style={{ width: size, height: size }} />;
    return <Icon size={size} />;
}
