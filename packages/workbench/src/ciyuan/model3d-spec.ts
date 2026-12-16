import type { CiyuanModel3DSpec } from "./catalog";

export const DEFAULT_MODEL3D_QUALITIES = ["low", "medium", "high"] as const;
export const DEFAULT_MODEL3D_SMOOTHNESS = ["smooth", "micro"] as const;
export const DEFAULT_MODEL3D_TEXTURES = ["none", "standard", "detailed"] as const;
export const DEFAULT_MODEL3D_VIEWS = ["front", "back", "left", "right", "top", "bottom"] as const;
export const DEFAULT_MODEL3D_FORMATS = ["glb"] as const;

export const MODEL3D_QUALITY_LABELS: Record<string, string> = {
    low: "低质量",
    medium: "中等",
    high: "高质量",
};

export const MODEL3D_SMOOTHNESS_LABELS: Record<string, string> = {
    smooth: "平滑",
    micro: "精细微表面",
};

export const MODEL3D_TEXTURE_LABELS: Record<string, string> = {
    none: "无贴图(白模)",
    standard: "标准贴图",
    detailed: "精细贴图",
};

export const MODEL3D_VIEW_LABELS: Record<string, string> = {
    front: "正面",
    back: "背面",
    left: "左侧",
    right: "右侧",
    top: "顶视",
    bottom: "底视",
};

export const MODEL3D_FORMAT_LABELS: Record<string, string> = {
    glb: "GLB",
};

export function normalizeModel3DQuality(raw: unknown, spec?: Pick<CiyuanModel3DSpec, "qualities" | "default_quality">): string {
    const allowed = spec?.qualities?.length ? spec.qualities : [...DEFAULT_MODEL3D_QUALITIES];
    const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (value && allowed.includes(value)) return value;
    if (spec?.default_quality && allowed.includes(spec.default_quality)) return spec.default_quality;
    return allowed.includes("medium") ? "medium" : allowed[0] || "medium";
}

export function normalizeModel3DSmoothness(raw: unknown, spec?: Pick<CiyuanModel3DSpec, "smoothness" | "default_smoothness">): string {
    if (spec && Array.isArray(spec.smoothness) && spec.smoothness.length === 0) return "";
    const allowed = spec?.smoothness?.length ? spec.smoothness : [...DEFAULT_MODEL3D_SMOOTHNESS];
    const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (value && allowed.includes(value)) return value;
    if (spec?.default_smoothness && allowed.includes(spec.default_smoothness)) return spec.default_smoothness;
    return allowed.includes("smooth") ? "smooth" : allowed[0] || "smooth";
}

export function normalizeModel3DTexture(raw: unknown, spec?: Pick<CiyuanModel3DSpec, "textures" | "default_texture">): string {
    const allowed = spec?.textures?.length ? spec.textures : [...DEFAULT_MODEL3D_TEXTURES];
    const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (value && allowed.includes(value)) return value;
    if (spec?.default_texture && allowed.includes(spec.default_texture)) return spec.default_texture;
    return allowed.includes("standard") ? "standard" : allowed[0] || "standard";
}

export function normalizeModel3DFormat(raw: unknown, spec?: Pick<CiyuanModel3DSpec, "formats">): string {
    const allowed = spec?.formats?.length ? spec.formats : [...DEFAULT_MODEL3D_FORMATS];
    const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (value && allowed.includes(value)) return value;
    return allowed[0] || "glb";
}

export function model3DQualityLabel(value?: string): string {
    const clean = (value || "medium").trim().toLowerCase();
    return MODEL3D_QUALITY_LABELS[clean] || clean || "中等";
}

export function model3DSmoothnessLabel(value?: string): string {
    const clean = (value || "smooth").trim().toLowerCase();
    return MODEL3D_SMOOTHNESS_LABELS[clean] || clean || "平滑";
}

export function model3DTextureLabel(value?: string): string {
    const clean = (value || "standard").trim().toLowerCase();
    return MODEL3D_TEXTURE_LABELS[clean] || clean || "标准贴图";
}

export function model3DFormatLabel(value?: string): string {
    const clean = (value || "glb").trim().toLowerCase();
    return MODEL3D_FORMAT_LABELS[clean] || clean.toUpperCase() || "GLB";
}

/**
 * 校验多视角标注：全部留空（自动）时不传 views 字段；若为任意图片指定了视角，则每张图都必须选择不重复的有效视角，且须包含「正面（front）」。
 */
export function validateModel3DViews(
    views: readonly string[] | undefined,
    imageCount: number,
    allowedViews: readonly string[] = DEFAULT_MODEL3D_VIEWS,
): { normalized?: string[]; error?: string } {
    if (!allowedViews.length || !views?.length || imageCount <= 0) return {};
    const sliced = views.slice(0, imageCount).map((item) => item.trim().toLowerCase());
    if (sliced.every((item) => !item || item === "auto")) {
        return {};
    }
    if (sliced.length !== imageCount || sliced.some((item) => !item || item === "auto")) {
        return { error: "多视角模式下，请为每张图片都指定对应视角（或全部保持「自动」）。" };
    }
    const allowedSet = new Set(allowedViews.map((item) => item.trim().toLowerCase()));
    if (sliced.some((item) => !allowedSet.has(item))) {
        return { error: `存在不支持的视角标记，仅支持：${allowedViews.map((v) => MODEL3D_VIEW_LABELS[v] || v).join("、")}。` };
    }
    if (new Set(sliced).size !== sliced.length) {
        return { error: "多视角图片不能包含重复的视角（例如两张正面图）。" };
    }
    if (!sliced.includes("front")) {
        return { error: "手动指定多视角时，必须包含至少一张「正面（front）」参考图。" };
    }
    return { normalized: sliced };
}
