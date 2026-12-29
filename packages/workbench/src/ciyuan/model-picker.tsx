import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@infinite-canvas/plugin-sdk/ui/popover";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import type { ModelCapability } from "@infinite-canvas/shared/models";
import { modelCapabilityLabels } from "@workbench/constant/labels";
import { imageSizePresets, inferMediaScale } from "@workbench/lib/media-size";
import { modelOptionLabel, modelOptionName, selectableModelsByCapability, type AiConfig } from "@workbench/stores/use-config-store";
import { getCiyuanModel, getImageOutputsPerRequest } from "./catalog";
import { ModelBrandIcon } from "./model-brand-icon";
import { formatModelUnitPrice, formatMultiplier, resolveModelPrice, type ModelPriceUnit, type ResolvedModelPrice } from "./pricing";
import { useCiyuanStore } from "./store";

export type ModelPickerPricingContext = {
    hasReferenceVideo?: boolean;
    resolution?: string;
    charTier?: string;
    quality?: string;
    texture?: string;
    hasImage?: boolean;
    params?: Record<string, unknown>;
    showTriggerPrice?: boolean;
    showDropdownPrice?: boolean;
};

type CiyuanModelPickerProps = {
    id?: string;
    config: AiConfig;
    value?: string;
    onChange: (model: string) => void;
    capability?: ModelCapability;
    filter?: (modelName: string) => boolean;
    className?: string;
    fullWidth?: boolean;
    placeholder?: string;
    onMissingConfig?: () => void;
    pricingContext?: ModelPickerPricingContext;
};

export const CIYUAN_PRICE_UNIT_LABELS: Record<ModelPriceUnit, string> = {
    second: "秒",
    clip: "条",
    image: "张",
    request: "次",
};

// 模型家族保持固定展示顺序；同家族内依次按品牌前缀、版本号、fast 变体、清晰度与后缀排列。
const MODEL_FAMILY_ORDER = [
    "gpt-image",
    "banana",
    "Seedream-",
    "ImageMax-",
    "Anycook-",
    "Qwen-Image",
    "Muse-Image-",
    "Midjourney-",
    "图片超清",
    "Wan-",
    "Kling-",
    "Muse-Video-",
    "Seedance-",
    "HappyHorse-",
    "HappyWan-",
    "Vidu-",
    "PixVerse-",
    "MiniMax-H",
    "Omini-",
    "视频超分",
    "深度动作捕捉",
    "SeedMusic-",
    "Seed-Audio-",
    "Seed-TTS-",
    "MiniMax-Speech-",
    "ElevenLabs-",
    "Qwen-TTS",
    "Seed3D-",
    "Hyper-",
    "Tripo-",
    "gpt-",
    "claude-",
    "gemini-",
    "Deepseek-",
    "qwen",
    "Hy",
    "glm-",
    "MiniMax-",
    "kimi-",
    "Step-",
    "mimo-",
    "Suno-",
];

function modelSortValue(name: string) {
    const lower = name.toLowerCase();
    const familyIndex = MODEL_FAMILY_ORDER.findIndex((prefix) => lower.startsWith(prefix.toLowerCase()));
    const family = familyIndex >= 0 ? familyIndex : MODEL_FAMILY_ORDER.length;
    const brandPrefix = lower.replace(/[\d._-].*$/, "") || lower;
    const versionMatch = name.match(/(\d+(?:\.\d+)?)(.*)$/);
    const version = versionMatch ? Number(versionMatch[1]) : 0;
    const rest = versionMatch ? versionMatch[2] : name;
    const resolution = Number(name.match(/(\d{3,4})p/i)?.[1] || 0);
    const fast = /fast/i.test(name) ? 1 : 0;
    return { family, brandPrefix, version, fast, resolution, rest };
}

export function compareModelNames(left: string, right: string) {
    const a = modelSortValue(left);
    const b = modelSortValue(right);
    if (a.family !== b.family) return a.family - b.family;
    if (a.brandPrefix !== b.brandPrefix) return a.brandPrefix.localeCompare(b.brandPrefix, undefined, { sensitivity: "base" });
    if (a.version !== b.version) return a.version - b.version;
    if (a.fast !== b.fast) return a.fast - b.fast;
    if (a.resolution !== b.resolution) return a.resolution - b.resolution;
    return a.rest.localeCompare(b.rest, undefined, { numeric: true, sensitivity: "base" });
}

function ModelPriceBadge({ price, unitLabels = CIYUAN_PRICE_UNIT_LABELS }: { price: ResolvedModelPrice; unitLabels?: Record<ModelPriceUnit, string> }) {
    const text = formatModelUnitPrice(price, unitLabels);
    const multiplier = formatMultiplier(price.videoInputMultiplier);
    if (price.videoInputSurcharge) {
        return (
            <span
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium tabular-nums text-amber-600 dark:text-amber-400"
                title={`含参考视频${multiplier}`}
            >
                <span>{text}</span>
                {multiplier ? <span className="text-[10px] leading-none">{multiplier}</span> : null}
            </span>
        );
    }
    return <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">{text}</span>;
}

export function CiyuanModelPicker({
    id,
    config,
    value,
    onChange,
    capability,
    filter,
    className,
    fullWidth = false,
    placeholder,
    pricingContext,
}: CiyuanModelPickerProps) {
    const pickerId = useId();
    const triggerRef = useRef<HTMLButtonElement>(null);
    const searchInput = useRef<HTMLInputElement>(null);
    const list = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [side, setSide] = useState<"top" | "bottom">("bottom");
    const [align, setAlign] = useState<"start" | "end">("start");
    const [search, setSearch] = useState("");
    const [activeIndex, setActiveIndex] = useState(0);

    const pricing = useCiyuanStore((state) => state.pricing);
    const ciyuanModels = useCiyuanStore((state) => state.models);
    const ciyuanTextModels = useCiyuanStore((state) => state.textModels);
    const groupRatios = useCiyuanStore((state) => state.groupRatios);
    const autoGroups = useCiyuanStore((state) => state.autoGroups);
    const pricingLoadedAt = useCiyuanStore((state) => state.pricingLoadedAt);
    const pricingLoading = useCiyuanStore((state) => state.pricingLoading);
    const userGroup = useCiyuanStore((state) => state.user?.group);
    const refreshPricing = useCiyuanStore((state) => state.refreshPricing);
    const refreshCiyuan = useCiyuanStore((state) => state.refresh);

    const iconByModel = useMemo(() => {
        const map = new Map<string, string>();
        for (const item of ciyuanTextModels) {
            if (item.id && item.icon) map.set(item.id, item.icon);
        }
        for (const item of ciyuanModels) {
            if (item.id && item.icon) map.set(item.id, item.icon);
        }
        return map;
    }, [ciyuanModels, ciyuanTextModels]);

    const options = useMemo(() => {
        const models = Array.from(
            new Set(
                [
                    ...(config.channelMode === "local" && !capability && value ? [value] : []),
                    ...selectableModelsByCapability(config, capability),
                ]
                    .filter((model): model is string => Boolean(model))
                    .filter((model) => !filter || filter(modelOptionName(model))),
            ),
        );
        return models.sort((left, right) => compareModelNames(modelOptionName(left), modelOptionName(right)));
    }, [capability, config, filter, value]);

    const keyword = search.trim().toLowerCase();
    const visibleOptions = useMemo(
        () => (keyword ? options.filter((model) => modelOptionName(model).toLowerCase().includes(keyword)) : options),
        [keyword, options],
    );
    const current = value || "";
    const selected = current && options.includes(current) ? current : "";
    const pickerPlaceholder = placeholder || "选择模型";

    const supportsPrice = capability === "image" || capability === "video" || capability === "audio" || capability === "model3d";
    const showDropdownPrice = pricingContext?.showDropdownPrice ?? supportsPrice;
    const showTriggerPrice = pricingContext?.showTriggerPrice ?? supportsPrice;

    const imagePricingParams = useMemo(() => {
        if (pricingContext?.params) return pricingContext.params;
        if (capability !== "image") return undefined;
        const rawSize = (config.size || "").trim();
        const resolvedSize = imageSizePresets["1k"][rawSize] || rawSize;
        const quality = (config.quality || "").trim().toLowerCase();
        const background = (config.background || "").trim().toLowerCase() === "transparent" ? "transparent" : (config.background || "").trim();
        return {
            ...(resolvedSize ? { size: resolvedSize } : {}),
            ...(quality ? { quality } : {}),
            ...(background ? { background } : {}),
        };
    }, [capability, config.background, config.quality, config.size, pricingContext?.params]);

    const resolveOptionPrice = (modelValue: string, allowResolutionRange: boolean): ResolvedModelPrice | null => {
        if (!modelValue) return null;
        const modelName = modelOptionName(modelValue);
        const entry = pricing[modelName];
        if (!entry) return null;
        const imageScale = capability === "image" ? inferMediaScale(config.size || "") : "";
        return resolveModelPrice(entry, {
            capability,
            hasReferenceVideo: pricingContext?.hasReferenceVideo,
            resolution: allowResolutionRange
                ? undefined
                : (pricingContext?.resolution ?? (imageScale && imageScale !== "auto" ? imageScale : undefined)),
            charTier: pricingContext?.charTier,
            quality: pricingContext?.quality,
            texture: pricingContext?.texture,
            hasImage: pricingContext?.hasImage,
            userGroup,
            groupRatios,
            autoGroups,
            params: imagePricingParams,
            spec: getCiyuanModel(modelName),
            allowResolutionRange,
        });
    };

    const imageUnitLabels = (modelName: string) => {
        if (capability !== "image") return CIYUAN_PRICE_UNIT_LABELS;
        const outputs = getImageOutputsPerRequest(modelName, getCiyuanModel(modelName)?.image);
        return outputs > 1 ? { ...CIYUAN_PRICE_UNIT_LABELS, image: `组(${outputs}张)` } : CIYUAN_PRICE_UNIT_LABELS;
    };

    const triggerPrice = showTriggerPrice && selected ? resolveOptionPrice(selected, false) : null;

    useEffect(() => {
        const closeOtherPicker = (event: Event) => {
            if ((event as CustomEvent<string>).detail !== pickerId) setOpen(false);
        };
        window.addEventListener("model-picker-open", closeOtherPicker);
        return () => window.removeEventListener("model-picker-open", closeOtherPicker);
    }, [pickerId]);

    const choose = (model: string) => {
        onChange(model);
        setOpen(false);
    };

    const moveActive = (delta: number) => {
        if (!visibleOptions.length) return;
        const next = Math.min(Math.max(activeIndex + delta, 0), visibleOptions.length - 1);
        setActiveIndex(next);
        (list.current?.children[next] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest" });
    };

    const selectedName = modelOptionName(selected);
    const selectedIcon = selected ? iconByModel.get(selectedName) || getCiyuanModel(selectedName)?.icon : undefined;

    return (
        <Popover
            open={open}
            onOpenChange={(nextOpen) => {
                if (nextOpen && !options.length) void refreshCiyuan(true);
                if (nextOpen) {
                    void refreshPricing();
                    window.dispatchEvent(new CustomEvent("model-picker-open", { detail: pickerId }));
                    setSearch("");
                    setActiveIndex(Math.max(options.indexOf(current), 0));
                    const rect = triggerRef.current?.getBoundingClientRect();
                    if (rect) {
                        const spaceBelow = window.innerHeight - rect.bottom;
                        const width = Math.max(320, rect.width);
                        setSide(spaceBelow >= 360 || spaceBelow >= rect.top ? "bottom" : "top");
                        setAlign(rect.left + width > window.innerWidth - 12 && rect.right - width >= 12 ? "end" : "start");
                    }
                }
                setOpen(nextOpen);
            }}
        >
            <PopoverTrigger asChild>
                <button
                    id={id}
                    ref={triggerRef}
                    type="button"
                    className={cn(
                        "flex h-8 max-w-full items-center justify-between gap-2 rounded-md border border-input bg-transparent px-2.5 text-sm font-normal transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 data-[state=open]:border-ring data-[state=open]:ring-2 data-[state=open]:ring-ring/20 dark:bg-input/30 dark:hover:bg-input/50 [&_svg]:shrink-0",
                        fullWidth ? "w-full min-w-0" : "w-fit min-w-[9rem]",
                        className,
                    )}
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                    title={selected ? modelOptionLabel(config, selected) : pickerPlaceholder}
                >
                    <ModelBrandIcon icon={selectedIcon} size={16} />
                    <span className="min-w-0 flex-1 truncate text-left">
                        {selected ? selectedName : current ? "请先选择模型" : pickerPlaceholder}
                    </span>
                    {triggerPrice ? <ModelPriceBadge price={triggerPrice} unitLabels={selectedName ? imageUnitLabels(selectedName) : CIYUAN_PRICE_UNIT_LABELS} /> : null}
                    <ChevronDownIcon className="pointer-events-none size-4 text-muted-foreground" />
                </button>
            </PopoverTrigger>
            <PopoverContent
                data-canvas-no-zoom
                className="z-[1200] max-w-[calc(100vw-24px)] overflow-hidden rounded-md border bg-popover p-0 shadow-md"
                style={{ width: "max(22rem, var(--radix-popover-trigger-width))" }}
                align={align}
                side={side}
                sideOffset={6}
                avoidCollisions={false}
                onOpenAutoFocus={(event) => {
                    event.preventDefault();
                    searchInput.current?.focus();
                }}
                onPointerDown={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
            >
                <div className="border-b border-border/60 p-1.5">
                    <Input
                        ref={searchInput}
                        value={search}
                        onChange={(event) => {
                            setSearch(event.target.value);
                            setActiveIndex(0);
                            if (list.current) list.current.scrollTop = 0;
                        }}
                        onKeyDown={(event) => {
                            if (event.key === "ArrowDown") {
                                event.preventDefault();
                                moveActive(1);
                            } else if (event.key === "ArrowUp") {
                                event.preventDefault();
                                moveActive(-1);
                            } else if (event.key === "Enter" && visibleOptions[activeIndex]) {
                                event.preventDefault();
                                choose(visibleOptions[activeIndex]);
                            }
                        }}
                        aria-label="搜索模型"
                        placeholder="搜索模型名称"
                        className="h-8 border-0 bg-transparent px-2 shadow-none focus-visible:ring-0 dark:bg-transparent"
                    />
                </div>
                <div ref={list} role="listbox" aria-label="模型列表" className="thin-scrollbar max-h-[min(18rem,calc(var(--radix-popover-content-available-height)_-_3rem))] overflow-y-auto overscroll-contain p-1">
                    {visibleOptions.map((model, index) => {
                        const modelName = modelOptionName(model);
                        const meta = getCiyuanModel(modelName);
                        const itemIcon = iconByModel.get(modelName) || meta?.icon;
                        const itemPrice = showDropdownPrice ? resolveOptionPrice(model, model !== current) : null;
                        return (
                            <button
                                key={model}
                                type="button"
                                role="option"
                                aria-selected={model === current}
                                className={cn(
                                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none",
                                    index === activeIndex ? "bg-accent text-accent-foreground" : "hover:bg-accent hover:text-accent-foreground",
                                )}
                                onMouseEnter={() => setActiveIndex(index)}
                                onClick={() => choose(model)}
                            >
                                <ModelBrandIcon icon={itemIcon} size={16} />
                                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                    <span className="truncate">{modelName}</span>
                                    {meta?.video?.spec_required ? (
                                        <span className="shrink-0 text-xs text-muted-foreground">待补充画布规格</span>
                                    ) : null}
                                </span>
                                {itemPrice ? (
                                    <ModelPriceBadge price={itemPrice} unitLabels={imageUnitLabels(modelName)} />
                                ) : showDropdownPrice && pricingLoading && !pricingLoadedAt ? (
                                    <span className="shrink-0 text-xs text-muted-foreground">…</span>
                                ) : null}
                                {model === current ? <CheckIcon className="size-4 shrink-0" /> : null}
                            </button>
                        );
                    })}
                    {visibleOptions.length ? null : (
                        <div className="px-2 py-3 text-sm text-muted-foreground">
                            {options.length ? "没有匹配的模型" : emptyModelLabel(capability)}
                        </div>
                    )}
                </div>
            </PopoverContent>
        </Popover>
    );
}

function emptyModelLabel(capability?: ModelCapability) {
    const label = capability ? modelCapabilityLabels[capability] : "";
    return label ? `当前账号暂无可用${label}模型` : "当前账号暂无可用模型";
}
