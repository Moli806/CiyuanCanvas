import { useMemo, useState, type ReactNode } from "react";

import {
    AUDIO_FORMAT_LABELS,
    ciyuanAudioFormatLabel,
    ciyuanSampleRateLabel,
    clampMusicDuration,
    DEFAULT_AUDIO_FORMATS,
    DEFAULT_MUSIC_DURATIONS,
    DEFAULT_SAMPLE_RATES,
    getCiyuanVoiceLabel,
    getCiyuanVoicePresets,
    isLegacyOpenAiVoice,
    isVoiceCompatibleWithModel,
    normalizeCiyuanAudioFormat,
    normalizeCiyuanSampleRate,
    sanitizeCiyuanVoice,
    type CiyuanVoicePreset,
} from "@workbench/ciyuan/audio-spec";
import { getCiyuanModel } from "@workbench/ciyuan/catalog";
import type { CanvasTheme } from "@workbench/lib/canvas-theme";
import { modelOptionName, type AiConfig } from "@workbench/stores/use-config-store";

export {
    ciyuanAudioFormatLabel,
    ciyuanSampleRateLabel,
    clampMusicDuration,
    getCiyuanVoiceLabel,
    getCiyuanVoicePresets,
    isLegacyOpenAiVoice,
    isVoiceCompatibleWithModel,
    normalizeCiyuanAudioFormat,
    normalizeCiyuanSampleRate,
    sanitizeCiyuanVoice,
    type CiyuanVoicePreset,
};

export type CiyuanAudioSettingKey =
    | "audioVoice"
    | "audioFormat"
    | "audioSpeed"
    | "audioDuration"
    | "audioSampleRate"
    | "audioInstructions";

export function formatCiyuanAudioSummary(config: AiConfig, modelId?: string): string {
    const modelName = modelOptionName(modelId || config.audioModel || config.model || "");
    const spec = getCiyuanModel(modelName)?.audio;
    if (!spec) {
        const voice = sanitizeCiyuanVoice(config.audioVoice, modelName);
        return voice ? `音色 · ${getCiyuanVoiceLabel(voice, modelName)}` : "默认参数";
    }
    if (spec.mode === "music") {
        return `${clampMusicDuration(config.audioDuration, spec)} 秒`;
    }
    const voice = sanitizeCiyuanVoice(config.audioVoice, modelName);
    const voiceLabel = voice ? getCiyuanVoiceLabel(voice, modelName) : "";
    if (spec.supports_format) {
        const parts = [ciyuanAudioFormatLabel(config.audioFormat, spec), ciyuanSampleRateLabel(config.audioSampleRate, spec)];
        if (voiceLabel) parts.push(voiceLabel);
        return parts.join(" · ");
    }
    return voiceLabel ? `音色 · ${voiceLabel}` : "默认音色";
}

export function CiyuanAudioSettingsPanel({
    config,
    model,
    onConfigChange,
    theme,
    showTitle = true,
    className = "w-[320px] space-y-4 rounded-2xl px-1 py-0.5",
}: {
    config: AiConfig;
    model?: string;
    onConfigChange: (key: CiyuanAudioSettingKey, value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
}) {
    const modelName = modelOptionName(model || config.audioModel || config.model || "");
    const spec = getCiyuanModel(modelName)?.audio;
    const mode = spec?.mode || "tts";

    if (mode === "music") {
        const minDuration = spec?.min_duration && spec.min_duration > 0 ? spec.min_duration : 30;
        const maxDuration = spec?.max_duration && spec.max_duration >= minDuration ? spec.max_duration : 360;
        const duration = clampMusicDuration(config.audioDuration, spec);
        const presets = DEFAULT_MUSIC_DURATIONS.filter((sec) => sec >= minDuration && sec <= maxDuration);
        return (
            <div className={className} style={{ color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()}>
                {showTitle ? <div className="text-lg font-semibold">音乐设置</div> : null}
                <SettingGroup title={`音乐时长（${minDuration}–${maxDuration} 秒）`} color={theme.node.muted}>
                    <div className="grid grid-cols-3 gap-2">
                        {presets.map((sec) => (
                            <OptionPill
                                key={sec}
                                selected={duration === sec}
                                theme={theme}
                                onClick={() => onConfigChange("audioDuration", String(sec))}
                            >
                                {sec} 秒
                            </OptionPill>
                        ))}
                    </div>
                    <input
                        type="number"
                        min={minDuration}
                        max={maxDuration}
                        step={1}
                        aria-label="音乐时长（秒）"
                        className="h-9 w-full rounded-full border bg-transparent px-3 text-center text-sm outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        style={{ borderColor: theme.node.stroke, color: theme.node.text, WebkitTextFillColor: theme.node.text }}
                        value={config.audioDuration || String(duration)}
                        onChange={(event) => onConfigChange("audioDuration", event.target.value)}
                        onBlur={(event) => onConfigChange("audioDuration", String(clampMusicDuration(event.target.value, spec)))}
                        onMouseDown={(event) => event.stopPropagation()}
                    />
                </SettingGroup>
            </div>
        );
    }

    const formats = spec?.formats?.length ? spec.formats : [...DEFAULT_AUDIO_FORMATS];
    const sampleRates = spec?.sample_rates?.length ? spec.sample_rates : [...DEFAULT_SAMPLE_RATES];
    const activeFormat = normalizeCiyuanAudioFormat(config.audioFormat, spec);
    const activeSampleRate = normalizeCiyuanSampleRate(config.audioSampleRate, spec);
    const rawVoice = (config.audioVoice || "").trim();
    const voiceValue = sanitizeCiyuanVoice(config.audioVoice, modelName);
    const voiceIncompatible = Boolean(rawVoice && !voiceValue && !isLegacyOpenAiVoice(rawVoice) && !isVoiceCompatibleWithModel(rawVoice, modelName));
    const voicePresets = spec?.supports_voice === false ? [] : getCiyuanVoicePresets(modelName);
    const [voiceSearch, setVoiceSearch] = useState("");
    const showVoiceSearch = voicePresets.length > 24;
    const filteredVoicePresets = useMemo(() => {
        const keyword = voiceSearch.trim().toLowerCase();
        if (!showVoiceSearch || !keyword) return voicePresets;
        return voicePresets.filter((preset) =>
            preset.label.toLowerCase().includes(keyword)
            || (preset.category || "").toLowerCase().includes(keyword)
            || preset.id.toLowerCase().includes(keyword),
        );
    }, [showVoiceSearch, voicePresets, voiceSearch]);
    const isElevenLabs = modelName === "ElevenLabs-V4";

    return (
        <div className={className} style={{ color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()}>
            {showTitle ? <div className="text-lg font-semibold">语音设置</div> : null}
            {spec?.supports_format ? (
                <>
                    <SettingGroup title="输出格式" color={theme.node.muted}>
                        <div className="grid grid-cols-3 gap-2">
                            {formats.map((fmt) => (
                                <OptionPill
                                    key={fmt}
                                    selected={activeFormat === fmt}
                                    theme={theme}
                                    onClick={() => onConfigChange("audioFormat", fmt)}
                                >
                                    {AUDIO_FORMAT_LABELS[fmt] || fmt.toUpperCase()}
                                </OptionPill>
                            ))}
                        </div>
                    </SettingGroup>
                    <SettingGroup title="采样率" color={theme.node.muted}>
                        <div className="grid grid-cols-3 gap-2">
                            {sampleRates.map((rate) => (
                                <OptionPill
                                    key={rate}
                                    selected={activeSampleRate === rate}
                                    theme={theme}
                                    onClick={() => onConfigChange("audioSampleRate", String(rate))}
                                >
                                    {rate / 1000} kHz
                                </OptionPill>
                            ))}
                        </div>
                    </SettingGroup>
                </>
            ) : (
                <p className="text-xs leading-5" style={{ color: theme.node.muted }}>
                    当前模型使用默认音频格式输出，无需设置格式与采样率。
                </p>
            )}
            {spec?.supports_voice !== false ? (
                <SettingGroup title={showVoiceSearch ? `音色选择（${voicePresets.length} 款官方音色，留空使用默认）` : "音色选择（可选，留空使用默认音色）"} color={theme.node.muted}>
                    {showVoiceSearch ? (
                        <input
                            type="search"
                            value={voiceSearch}
                            placeholder="搜索音色（如 粤语 / 台式 / 解说 / 故事）"
                            aria-label="搜索音色"
                            className="h-8 w-full rounded-xl border bg-transparent px-3 text-xs outline-none"
                            style={{ borderColor: theme.node.stroke, color: theme.node.text, WebkitTextFillColor: theme.node.text }}
                            onChange={(event) => setVoiceSearch(event.target.value)}
                            onMouseDown={(event) => event.stopPropagation()}
                        />
                    ) : null}
                    <div className={`thin-scrollbar grid ${showVoiceSearch ? "max-h-56" : "max-h-44"} grid-cols-2 gap-1.5 overflow-y-auto pr-1`}>
                        <OptionPill
                            selected={!voiceValue}
                            theme={theme}
                            onClick={() => onConfigChange("audioVoice", "")}
                        >
                            默认音色
                        </OptionPill>
                        {filteredVoicePresets.map((preset) => (
                            <OptionPill
                                key={preset.id}
                                selected={voiceValue === preset.id}
                                theme={theme}
                                onClick={() => onConfigChange("audioVoice", preset.id)}
                            >
                                <span className="truncate" title={preset.category ? `${preset.label} · ${preset.category}` : preset.label}>{preset.label}</span>
                            </OptionPill>
                        ))}
                    </div>
                    {showVoiceSearch && filteredVoicePresets.length === 0 ? (
                        <p className="text-[11px] leading-4" style={{ color: theme.node.muted }}>
                            未找到匹配的音色，请更换关键词或清空搜索。
                        </p>
                    ) : null}
                    {isElevenLabs ? (
                        <p className="text-[11px] leading-4" style={{ color: theme.node.muted }}>
                            台词内支持情绪与音效标签，例如 [轻笑]、[叹气]、[低语]、[停顿]、[掌声]。
                        </p>
                    ) : null}
                    <input
                        type="text"
                        value={voiceValue}
                        placeholder={voicePresets[0]?.id ? `或输入自定义音色 ID，如 ${voicePresets[0].id}` : "或输入自定义音色 ID"}
                        aria-label="音色 ID"
                        className="h-9 w-full rounded-xl border bg-transparent px-3 text-sm outline-none"
                        style={{ borderColor: theme.node.stroke, color: theme.node.text, WebkitTextFillColor: theme.node.text }}
                        onChange={(event) => onConfigChange("audioVoice", event.target.value)}
                        onMouseDown={(event) => event.stopPropagation()}
                    />
                    {voiceIncompatible ? (
                        <p className="text-[11px] leading-4 text-amber-600 dark:text-amber-300">
                            原音色 ID 不适用于 {modelName}，已自动切回默认音色，请从上方重新选择。
                        </p>
                    ) : null}
                </SettingGroup>
            ) : null}
        </div>
    );
}

function OptionPill({
    selected,
    theme,
    onClick,
    children,
}: {
    selected: boolean;
    theme: CanvasTheme;
    onClick: () => void;
    children: ReactNode;
}) {
    return (
        <button
            type="button"
            className="h-9 cursor-pointer rounded-full border px-2 text-sm transition hover:opacity-80"
            style={{
                background: "transparent",
                borderColor: selected ? theme.node.text : theme.node.stroke,
                color: theme.node.text,
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

function SettingGroup({ title, color, children }: { title: string; color: string; children: ReactNode }) {
    return (
        <div className="space-y-2.5">
            <div className="text-xs font-medium" style={{ color }}>
                {title}
            </div>
            {children}
        </div>
    );
}
