import { useMemo } from "react";
import { imageSizePresets, inferMediaScale } from "@workbench/lib/media-size";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { getCiyuanModel, getImageOutputsPerRequest, usesSourceVideoDuration } from "./catalog";
import { CIYUAN_PRICE_UNIT_LABELS } from "./model-picker";
import { formatModelUnitPrice, formatMultiplier, formatRmb, resolveModelPrice } from "./pricing";
import { useCiyuanStore } from "./store";
import { normalizeVideoResolutionValue } from "./video-settings-panel";

type CiyuanPriceEstimateProps = {
    model?: string;
    capability: "image" | "video";
    count?: number;
    hasReferenceVideo?: boolean;
    resolution?: string;
    seconds?: number;
    size?: string;
    quality?: string;
    background?: string;
    params?: Record<string, unknown>;
    className?: string;
};

export function CiyuanPriceEstimate({
    model,
    capability,
    count = 1,
    hasReferenceVideo,
    resolution,
    seconds,
    size,
    quality,
    background,
    params,
    className,
}: CiyuanPriceEstimateProps) {
    const pricingMap = useCiyuanStore((state) => state.pricing);
    const groupRatios = useCiyuanStore((state) => state.groupRatios);
    const autoGroups = useCiyuanStore((state) => state.autoGroups);
    const userGroup = useCiyuanStore((state) => state.user?.group);

    const modelName = (model || "").trim();
    const ciyuanModel = modelName ? getCiyuanModel(modelName) : undefined;
    const videoSpec = capability === "video" ? ciyuanModel?.video : undefined;
    const imageSpec = capability === "image" ? ciyuanModel?.image : undefined;
    const imageOutputsPerRequest = capability === "image" ? getImageOutputsPerRequest(modelName, imageSpec) : 1;
    const activeImageScale = useMemo(() => {
        if (capability !== "image") return undefined;
        const scale = inferMediaScale(size || "");
        return scale && scale !== "auto" ? scale : undefined;
    }, [capability, size]);
    const activeResolution = capability === "video" ? normalizeVideoResolutionValue(resolution || "") || videoSpec?.default_resolution || "" : activeImageScale;
    const billedSeconds =
        capability !== "video"
            ? undefined
            : usesSourceVideoDuration(videoSpec) || videoSpec?.prompt_only
              ? undefined
              : seconds && seconds > 0
                ? seconds
                : undefined;

    const imageParams = useMemo(() => {
        if (capability !== "image") return params;
        if (params) return params;
        const rawSize = (size || "").trim();
        const resolvedSize = imageSizePresets["1k"][rawSize] || rawSize;
        const normalizedQuality = (quality || "").trim().toLowerCase();
        const normalizedBg = (background || "").trim().toLowerCase() === "transparent" ? "transparent" : (background || "").trim();
        return {
            ...(resolvedSize ? { size: resolvedSize } : {}),
            ...(normalizedQuality ? { quality: normalizedQuality } : {}),
            ...(normalizedBg ? { background: normalizedBg } : {}),
            n: count,
        };
    }, [capability, params, size, quality, background, count]);

    const activeModelPrice = useMemo(() => {
        if (!modelName) return null;
        return resolveModelPrice(pricingMap[modelName], {
            capability,
            count: capability === "image" ? count : undefined,
            hasReferenceVideo: capability === "video" ? hasReferenceVideo : undefined,
            resolution: activeResolution,
            seconds: billedSeconds,
            userGroup,
            groupRatios,
            autoGroups,
            params: capability === "image" ? imageParams : undefined,
            spec: ciyuanModel,
        });
    }, [modelName, pricingMap, capability, count, hasReferenceVideo, activeResolution, billedSeconds, userGroup, groupRatios, autoGroups, imageParams, ciyuanModel]);

    if (!activeModelPrice) return null;

    return (
        <div
            className={cn(
                "flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg border px-3 py-1.5 text-xs",
                capability === "video" && activeModelPrice.videoInputSurcharge
                    ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : "border-border bg-muted/40 text-muted-foreground",
                className,
            )}
        >
            <span className="font-medium tabular-nums">
                {activeModelPrice.totalPrice !== undefined
                    ? `预估本次费用 ${formatRmb(activeModelPrice.totalPrice)}`
                    : `当前单价 ${formatModelUnitPrice(activeModelPrice, CIYUAN_PRICE_UNIT_LABELS)}`}
            </span>
            <span className="tabular-nums opacity-90">
                {capability === "image"
                    ? imageOutputsPerRequest > 1
                        ? `${activeModelPrice.resolution ? `${activeModelPrice.resolution} · ` : ""}每次固定出 ${imageOutputsPerRequest} 张 · ${formatRmb(activeModelPrice.unitPrice)}/组 × ${count}组（共 ${count * imageOutputsPerRequest} 张）`
                        : `${activeModelPrice.resolution ? `${activeModelPrice.resolution} · ` : ""}${formatModelUnitPrice(activeModelPrice, CIYUAN_PRICE_UNIT_LABELS)} × ${count}张`
                    : activeModelPrice.unit === "second"
                      ? billedSeconds
                          ? activeModelPrice.hasBaseFee || (activeModelPrice.totalPrice !== undefined && Math.abs(activeModelPrice.unitPrice * billedSeconds - activeModelPrice.totalPrice) > 1e-4)
                              ? `含起步价 · ${billedSeconds}秒`
                              : `${formatModelUnitPrice(activeModelPrice, CIYUAN_PRICE_UNIT_LABELS)} × ${billedSeconds}秒`
                          : "按源视频时长计费"
                      : activeModelPrice.resolution
                        ? `${activeModelPrice.resolution} · 按条计费`
                        : "按条计费"}
                {capability === "video" && activeModelPrice.videoInputSurcharge
                    ? ` · 含参考视频${formatMultiplier(activeModelPrice.videoInputMultiplier)}`
                    : ""}
            </span>
        </div>
    );
}
