import type { ReactNode } from "react";

import { getCiyuanModel } from "@workbench/ciyuan/catalog";
import {
    DEFAULT_MODEL3D_FORMATS,
    DEFAULT_MODEL3D_QUALITIES,
    DEFAULT_MODEL3D_SMOOTHNESS,
    DEFAULT_MODEL3D_TEXTURES,
    MODEL3D_FORMAT_LABELS,
    MODEL3D_QUALITY_LABELS,
    MODEL3D_SMOOTHNESS_LABELS,
    MODEL3D_TEXTURE_LABELS,
    model3DFormatLabel,
    model3DQualityLabel,
    model3DSmoothnessLabel,
    model3DTextureLabel,
    normalizeModel3DFormat,
    normalizeModel3DQuality,
    normalizeModel3DSmoothness,
    normalizeModel3DTexture,
} from "@workbench/ciyuan/model3d-spec";
import type { CanvasTheme } from "@workbench/lib/canvas-theme";
import { modelOptionName, type AiConfig } from "@workbench/stores/use-config-store";

export type CiyuanModel3DSettingKey =
    | "model3dQuality"
    | "model3dSmoothness"
    | "model3dTexture"
    | "model3dFormat";

export function formatCiyuanModel3DSummary(config: Partial<AiConfig>, modelId?: string): string {
    const modelName = modelOptionName(modelId || config.model3dModel || config.model || "");
    const spec = getCiyuanModel(modelName)?.model3d;
    const quality = normalizeModel3DQuality(config.model3dQuality, spec);
    const smoothness = normalizeModel3DSmoothness(config.model3dSmoothness, spec);
    const texture = normalizeModel3DTexture(config.model3dTexture, spec);
    const format = normalizeModel3DFormat(config.model3dFormat, spec);
    return [
        model3DQualityLabel(quality),
        smoothness ? model3DSmoothnessLabel(smoothness) : "",
        model3DTextureLabel(texture),
        model3DFormatLabel(format),
    ]
        .filter(Boolean)
        .join(" · ");
}

export function CiyuanModel3DSettingsPanel({
    config,
    model,
    onConfigChange,
    theme,
    showTitle = true,
    className = "w-[320px] space-y-4 rounded-2xl px-1 py-0.5",
}: {
    config: AiConfig;
    model?: string;
    onConfigChange: (key: CiyuanModel3DSettingKey, value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
}) {
    const modelName = modelOptionName(model || config.model3dModel || config.model || "");
    const spec = getCiyuanModel(modelName)?.model3d;
    const qualities = spec?.qualities?.length ? spec.qualities : [...DEFAULT_MODEL3D_QUALITIES];
    const hasSmoothness = !(spec && Array.isArray(spec.smoothness) && spec.smoothness.length === 0);
    const smoothnessOptions = hasSmoothness ? (spec?.smoothness?.length ? spec.smoothness : [...DEFAULT_MODEL3D_SMOOTHNESS]) : [];
    const textures = spec?.textures?.length ? spec.textures : [...DEFAULT_MODEL3D_TEXTURES];
    const formats = spec?.formats?.length ? spec.formats : [...DEFAULT_MODEL3D_FORMATS];

    const activeQuality = normalizeModel3DQuality(config.model3dQuality, spec);
    const activeSmoothness = normalizeModel3DSmoothness(config.model3dSmoothness, spec);
    const activeTexture = normalizeModel3DTexture(config.model3dTexture, spec);
    const activeFormat = normalizeModel3DFormat(config.model3dFormat, spec);

    return (
        <div className={className} style={{ color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()}>
            {showTitle ? <div className="text-lg font-semibold">3D 模型设置</div> : null}
            <SettingGroup title="模型质量" color={theme.node.muted}>
                <div className="grid grid-cols-3 gap-2">
                    {qualities.map((q) => (
                        <OptionPill
                            key={q}
                            selected={activeQuality === q}
                            theme={theme}
                            onClick={() => onConfigChange("model3dQuality", q)}
                        >
                            {MODEL3D_QUALITY_LABELS[q] || q}
                        </OptionPill>
                    ))}
                </div>
            </SettingGroup>
            {hasSmoothness ? (
                <SettingGroup title="表面光滑度" color={theme.node.muted}>
                    <div className="grid grid-cols-2 gap-2">
                        {smoothnessOptions.map((s) => (
                            <OptionPill
                                key={s}
                                selected={activeSmoothness === s}
                                theme={theme}
                                onClick={() => onConfigChange("model3dSmoothness", s)}
                            >
                                {MODEL3D_SMOOTHNESS_LABELS[s] || s}
                            </OptionPill>
                        ))}
                    </div>
                </SettingGroup>
            ) : null}
            <SettingGroup title="贴图精度" color={theme.node.muted}>
                <div className="grid grid-cols-3 gap-2">
                    {textures.map((tex) => (
                        <OptionPill
                            key={tex}
                            selected={activeTexture === tex}
                            theme={theme}
                            onClick={() => onConfigChange("model3dTexture", tex)}
                        >
                            {MODEL3D_TEXTURE_LABELS[tex] || tex}
                        </OptionPill>
                    ))}
                </div>
            </SettingGroup>
            <SettingGroup title="输出格式" color={theme.node.muted}>
                <div className="grid grid-cols-3 gap-2">
                    {formats.map((fmt) => (
                        <OptionPill
                            key={fmt}
                            selected={activeFormat === fmt}
                            theme={theme}
                            onClick={() => onConfigChange("model3dFormat", fmt)}
                        >
                            {MODEL3D_FORMAT_LABELS[fmt] || fmt.toUpperCase()}
                        </OptionPill>
                    ))}
                </div>
            </SettingGroup>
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
            onClick={onClick}
            className="flex h-9 w-full min-w-0 items-center justify-center rounded-xl border px-2 text-xs font-medium transition-colors"
            style={{
                borderColor: selected ? theme.node.text : theme.node.stroke,
                backgroundColor: selected ? theme.node.text : "transparent",
                color: selected ? theme.toolbar.panel : theme.node.text,
            }}
        >
            {children}
        </button>
    );
}

function SettingGroup({ title, color, children }: { title: string; color: string; children: ReactNode }) {
    return (
        <div className="space-y-2">
            <div className="text-xs font-medium" style={{ color }}>
                {title}
            </div>
            {children}
        </div>
    );
}
