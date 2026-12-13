import { ArrowLeftRight } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { generationLevelLabels } from "@workbench/constant/labels";
import { type CanvasTheme } from "@workbench/lib/canvas-theme";
import { computeMediaSize, imageSizePresets, inferMediaRatio, inferMediaScale, mediaRatioOptions, mediaScaleOptions, parseAspectRatio, readMediaDimensions } from "@workbench/lib/media-size";
import { modelOptionName, type AiConfig } from "@workbench/stores/use-config-store";
import { getCiyuanModel, getImageOutputsPerRequest } from "./catalog";

const qualityOptions = [
    { value: "auto", label: "自动" },
    { value: "low", label: "低" },
    { value: "medium", label: "中" },
    { value: "high", label: "高" },
    { value: "xhigh", label: "极高" },
    { value: "max", label: "最高" },
];
const DIMENSION_STEP = 16;
const presetSizes = new Set(Object.values(imageSizePresets).flatMap((row) => Object.values(row)));

export const imageQualityOptions = qualityOptions;
export const imageAspectOptions = mediaRatioOptions.map((item) => ({ value: item.value, label: item.value === "auto" ? "自动" : item.value }));
export const imageScaleOptions = mediaScaleOptions.map((value) => ({ value, label: value === "auto" ? "自动" : value }));

type CiyuanImageSettingsPanelProps = {
    config: AiConfig;
    model?: string;
    onConfigChange: (key: "quality" | "size" | "count" | "background", value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
    fixedRatio?: string;
    maxCount?: number;
    quickCount?: number;
};

export function CiyuanImageSettingsPanel({
    config,
    model: modelOverride,
    onConfigChange,
    theme,
    showTitle = true,
    fixedRatio,
    className = "w-[320px] space-y-4 rounded-2xl px-1 py-0.5",
    maxCount = 15,
    quickCount = 10,
}: CiyuanImageSettingsPanelProps) {
    const [snapDimensionToStep, setSnapDimensionToStep] = useState(true);
    const modelName = modelOptionName(modelOverride || config.imageModel || config.model);
    const spec = getCiyuanModel(modelName)?.image;

    const qualityItems = spec ? (spec.qualities?.length ? qualityOptions.filter((item) => spec.qualities!.includes(item.value)) : []) : qualityOptions;
    const scaleItems = spec ? (spec.resolutions?.length ? mediaScaleOptions.filter((value) => spec.resolutions!.includes(value)) : []) : mediaScaleOptions;
    const ratioItems = spec ? (spec.ratios?.length ? mediaRatioOptions.filter((item) => spec.ratios!.includes(item.value)) : []) : mediaRatioOptions;
    const showDimensions = !spec;
    const showBackground = !spec || Boolean(spec.supports_background);
    const rawCount = Math.max(1, Math.floor(Math.abs(Number(config.count)) || 1));
    const effectiveMaxCount = spec?.max_count !== undefined ? Math.max(1, Math.min(maxCount, spec.max_count)) : maxCount;
    const showCount = spec?.max_count !== 0;
    const outputsPerRequest = getImageOutputsPerRequest(modelName, spec);

    const quality = config.quality || "auto";
    const count = Math.min(effectiveMaxCount, rawCount);
    const activeSize = config.size || "auto";
    const transparentBackground = config.background === "transparent";
    const selectedScale = inferMediaScale(activeSize);
    const selectedRatio = inferMediaRatio(activeSize);
    const dimensions = readMediaDimensions(activeSize, selectedScale, selectedRatio);

    const applySize = (scale: string, ratio: string) => onConfigChange("size", computeMediaSize(scale, ratio));
    const selectScale = (scale: string) => applySize(scale, fixedRatio ?? (selectedRatio === "auto" ? "1:1" : selectedRatio));
    const selectRatio = (ratio: string) => applySize(selectedScale, ratio);
    const updateDimension = (key: "width" | "height", value: number | null) => {
        const next = Math.max(1, Math.floor(value || dimensions[key] || 1024));
        const width = key === "width" ? next : dimensions.width;
        const height = key === "height" ? next : dimensions.height;
        onConfigChange("size", `${alignDimension(width, snapDimensionToStep)}x${alignDimension(height, snapDimensionToStep)}`);
    };

    useEffect(() => {
        if (!spec) return;
        if (spec.qualities?.length && !spec.qualities.includes(quality)) {
            onConfigChange("quality", spec.qualities[0]);
        }
        let nextScale = selectedScale;
        let nextRatio = selectedRatio;
        if (spec.resolutions?.length && !spec.resolutions.includes(nextScale)) {
            nextScale = spec.resolutions.includes("auto") ? "auto" : spec.resolutions[0];
        }
        if (spec.ratios?.length && !spec.ratios.includes(nextRatio)) {
            nextRatio = spec.ratios.find((value) => value !== "auto") || "1:1";
        }
        if (nextScale !== selectedScale || nextRatio !== selectedRatio) {
            onConfigChange("size", computeMediaSize(nextScale, nextRatio));
        } else if (/^\d+x\d+$/.test(activeSize) && !presetSizes.has(activeSize)) {
            onConfigChange("size", computeMediaSize(selectedScale, selectedRatio));
        }
        if (rawCount > effectiveMaxCount) onConfigChange("count", String(effectiveMaxCount));
        if (!showBackground && transparentBackground) onConfigChange("background", "");
    }, [spec, quality, selectedScale, selectedRatio, activeSize, rawCount, effectiveMaxCount, showBackground, transparentBackground, onConfigChange]);

    return (
        <div
            className={`@container ${className}`}
            style={{ color: theme.node.text }}
            onMouseDown={(event) => {
                event.stopPropagation();
                if (event.target instanceof HTMLInputElement) return;
                if (document.activeElement instanceof HTMLInputElement && event.currentTarget.contains(document.activeElement)) document.activeElement.blur();
            }}
        >
            {showTitle ? <div className="text-lg font-semibold">图像设置</div> : null}
            {qualityItems.length ? (
                <div className="space-y-2.5">
                    <SettingTitle color={theme.node.muted}>质量</SettingTitle>
                    <div className="grid grid-cols-3 gap-2.5 @min-[22rem]:grid-cols-6">
                        {qualityItems.map((item) => (
                            <OptionPill key={item.value} selected={quality === item.value} theme={theme} onClick={() => onConfigChange("quality", item.value)}>
                                {item.label}
                            </OptionPill>
                        ))}
                    </div>
                </div>
            ) : null}
            {showDimensions && !fixedRatio ? (
                <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                        <SettingTitle color={theme.node.muted}>尺寸</SettingTitle>
                        <div className="flex items-center gap-2">
                            <span className="text-xs font-medium" style={{ color: theme.node.muted }}>
                                16 倍数对齐
                            </span>
                            <span title="输入完成后自动向上补成 16 的倍数" onMouseDown={(event) => event.stopPropagation()}>
                                <ParameterSwitch label="16 倍数对齐" checked={snapDimensionToStep} onChange={setSnapDimensionToStep} />
                            </span>
                        </div>
                    </div>
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2.5">
                        <DimensionInput prefix="W" value={dimensions.width} disabled={selectedRatio === "auto"} theme={theme} alignToStep={snapDimensionToStep} onChange={(value) => updateDimension("width", value)} />
                        <ArrowLeftRight className="size-4 opacity-45" aria-hidden="true" />
                        <DimensionInput prefix="H" value={dimensions.height} disabled={selectedRatio === "auto"} theme={theme} alignToStep={snapDimensionToStep} onChange={(value) => updateDimension("height", value)} />
                    </div>
                </div>
            ) : null}
            {scaleItems.length ? (
                <div className="space-y-2.5">
                    <SettingTitle color={theme.node.muted}>分辨率</SettingTitle>
                    <div className="grid grid-cols-4 gap-2.5">
                        {scaleItems.map((value) => (
                            <OptionPill key={value} selected={selectedScale === value} theme={theme} onClick={() => selectScale(value)}>
                                {value === "auto" ? "自动" : value}
                            </OptionPill>
                        ))}
                    </div>
                </div>
            ) : null}
            {ratioItems.length && !fixedRatio ? (
                <div className="space-y-2.5">
                    <SettingTitle color={theme.node.muted}>宽高比</SettingTitle>
                    <div className="grid grid-cols-4 gap-2.5 @min-[22rem]:grid-cols-5">
                        {ratioItems.map((item) => {
                            const parsed = parseAspectRatio(item.value) ?? { width: 0, height: 0 };
                            return (
                                <button
                                    key={item.value}
                                    type="button"
                                    className="flex h-[72px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border bg-transparent text-sm transition hover:opacity-80"
                                    style={{ borderColor: selectedRatio === item.value ? theme.node.text : theme.node.stroke, background: "transparent", color: theme.node.text }}
                                    onMouseDown={(event) => event.stopPropagation()}
                                    onClick={() => selectRatio(item.value)}
                                >
                                    <AspectIcon width={parsed.width} height={parsed.height} color={theme.node.text} />
                                    <span>{item.value === "auto" ? "自动" : item.value}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            ) : null}
            {showBackground ? (
                <div className="flex items-center gap-3">
                    <div className="shrink-0"><SettingTitle color={theme.node.muted}>透明背景</SettingTitle></div>
                    <span className="min-w-0 flex-1 text-xs @min-[22rem]:truncate" style={{ color: theme.node.muted, opacity: 0.75 }}>
                        开启后生成无背景的透明图像（仅部分模型可用）
                    </span>
                    <span className="shrink-0" onMouseDown={(event) => event.stopPropagation()}>
                        <ParameterSwitch label="透明背景" checked={transparentBackground} onChange={(checked) => onConfigChange("background", checked ? "transparent" : "")} />
                    </span>
                </div>
            ) : null}
            {showCount && !fixedRatio ? (
                <div className="space-y-2.5">
                    <SettingTitle color={theme.node.muted}>
                        {outputsPerRequest > 1 ? `生成组数（每次固定出 ${outputsPerRequest} 张）` : "生成张数"}
                    </SettingTitle>
                    <div className="grid grid-cols-4 gap-2.5 @min-[22rem]:grid-cols-6">
                        {Array.from({ length: Math.min(quickCount, effectiveMaxCount) }, (_, index) => index + 1).map((value) => (
                            <OptionPill key={value} selected={count === value} theme={theme} onClick={() => onConfigChange("count", String(value))}>
                                {outputsPerRequest > 1 ? `${value} 组(${value * outputsPerRequest}张)` : `${value} 张`}
                            </OptionPill>
                        ))}
                        {effectiveMaxCount > quickCount || effectiveMaxCount > 1 ? (
                            <CountInput value={count} max={effectiveMaxCount} theme={theme} onChange={(value) => onConfigChange("count", String(Math.min(effectiveMaxCount, Math.max(1, value || 1))))} />
                        ) : null}
                    </div>
                </div>
            ) : null}
        </div>
    );
}

function ParameterSwitch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
    return (
        <Switch
            size="sm"
            className="image-parameter-switch"
            aria-label={label}
            checked={checked}
            onCheckedChange={onChange}
            onKeyDown={(event) => {
                if (event.key === "ArrowLeft" && checked) onChange(false);
                if (event.key === "ArrowRight" && !checked) onChange(true);
            }}
        />
    );
}

export function imageQualityLabel(value: string) {
    return qualityOptions.some((item) => item.value === value) ? generationLevelLabels[value] : value;
}

export function imageSizeLabel(size: string) {
    const scale = inferMediaScale(size);
    const ratio = inferMediaRatio(size);
    if (ratio === "auto" || size === "auto") return "自动";
    if (scale === "auto") return ratio;
    return `${scale} · ${ratio}`;
}

function OptionPill({ selected, theme, onClick, children }: { selected: boolean; theme: CanvasTheme; onClick: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            className="h-9 cursor-pointer whitespace-nowrap rounded-full border px-2 text-sm transition hover:opacity-80"
            style={{ background: "transparent", borderColor: selected ? theme.node.text : theme.node.stroke, color: theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

function DimensionInput({ prefix, value, disabled, theme, alignToStep, onChange }: { prefix: string; value: number; disabled: boolean; theme: CanvasTheme; alignToStep: boolean; onChange: (value: number | null) => void }) {
    const commit = (input: HTMLInputElement) => {
        const next = alignDimension(Math.max(1, Math.floor(Number(input.value) || value || 1024)), alignToStep);
        input.value = String(next);
        onChange(next);
    };

    return (
        <label className="flex h-9 overflow-hidden rounded-xl text-sm" style={{ background: theme.node.fill, color: theme.node.text, opacity: disabled ? 0.55 : 1 }}>
            <span className="grid w-9 place-items-center" style={{ color: theme.node.muted }}>
                {prefix}
            </span>
            <input
                type="number"
                min={1}
                disabled={disabled}
                className="min-w-0 flex-1 bg-transparent px-2 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                defaultValue={value || ""}
                key={`${prefix}-${value}`}
                onBlur={(event) => commit(event.currentTarget)}
                onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                }}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function CountInput({ value, max, theme, onChange }: { value: number; max: number; theme: CanvasTheme; onChange: (value: number | null) => void }) {
    return (
        <label className="col-span-2 flex h-9 overflow-hidden rounded-full border text-sm" style={{ borderColor: theme.node.stroke, color: theme.node.text }}>
            <input
                type="number"
                min={1}
                max={max}
                aria-label="自定义张数"
                className="min-w-0 flex-1 bg-transparent px-3 text-center outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                value={value || ""}
                onChange={(event) => onChange(Number(event.target.value) || null)}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function AspectIcon({ width, height, color }: { width: number; height: number; color: string }) {
    if (!width || !height) return null;
    const ratio = width / height;
    const boxWidth = ratio >= 1 ? 24 : Math.max(10, 24 * ratio);
    const boxHeight = ratio >= 1 ? Math.max(10, 24 / ratio) : 24;
    return (
        <span className="grid h-7 w-9 place-items-center">
            <span className="border-2" style={{ width: boxWidth, height: boxHeight, borderColor: color }} />
        </span>
    );
}

function SettingTitle({ children, color }: { children: string; color: string }) {
    return (
        <div className="text-xs font-medium" style={{ color }}>
            {children}
        </div>
    );
}

function alignDimension(value: number, enabled: boolean) {
    return enabled ? Math.ceil(value / DIMENSION_STEP) * DIMENSION_STEP : value;
}
