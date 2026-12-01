import { Check, LoaderCircle, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import type { AiTextMessage } from "@infinite-canvas/shared/model-execution";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@infinite-canvas/plugin-sdk/ui/dialog";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Textarea } from "@infinite-canvas/plugin-sdk/ui/textarea";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { requestImageQuestion } from "@workbench/services/api/image";
import { encodeGroupModel, modelOptionName, selectableModelsByCapability, useEffectiveConfig } from "@workbench/stores/use-config-store";
import { fetchCiyuanTextModels, getCiyuanModel, type CiyuanTextModel } from "./catalog";
import { CiyuanModelPicker } from "./model-picker";
import { buildCiyuanChannel, useCiyuanStore } from "./store";

type PromptOptimizerKind = "image" | "video";

type PromptOptimizerDialogProps = {
    open: boolean;
    kind: PromptOptimizerKind;
    initialPrompt: string;
    onOpenChange: (open: boolean) => void;
    onApply: (prompt: string) => void;
};

type Variant = {
    id: number;
    status: "running" | "done" | "error";
    content: string;
    error?: string;
};

const MAX_VARIANTS = 5;

const INSTRUCTIONS: Record<PromptOptimizerKind, string> = {
    image: "你是一名资深的 AI 生图提示词工程师。请把用户给出的粗略描述扩写成一条可直接用于生图模型的高质量提示词。保留原意和关键主体；补充主体细节、环境、构图、镜头、光线、色调、材质和风格；不要添加与原描述冲突的内容。只输出优化后的提示词本身，不要解释、不要分点、不要引号或代码块。输出语言与用户输入保持一致。",
    video: "你是一名资深的 AI 视频提示词工程师。请把用户给出的粗略描述扩写成一条可直接用于视频生成模型的高质量提示词。保留原意和关键主体；补充主体动作、镜头运动、节奏、场景、光线、色调、材质和风格；不要写秒数、分辨率或模型参数，不要添加与原描述冲突的内容。只输出优化后的提示词本身，不要解释、不要分点、不要引号或代码块。输出语言与用户输入保持一致。",
};

function normalizePrompt(text: string) {
    let value = text.trim();
    const fenced = value.match(/^```[^\n]*\n([\s\S]*?)\n```$/);
    if (fenced) value = fenced[1].trim();
    return value.replace(/^(优化后的提示词|优化提示词|提示词|prompt)\s*[:：]\s*/i, "").trim();
}

export function CiyuanPromptOptimizerDialog({ open, kind, initialPrompt, onOpenChange, onApply }: PromptOptimizerDialogProps) {
    const config = useEffectiveConfig();
    const group = useCiyuanStore((state) => state.user?.group || "default");
    const canvasModels = useCiyuanStore((state) => state.models);
    const [draft, setDraft] = useState(initialPrompt);
    const [model, setModel] = useState("");
    const [count, setCount] = useState(3);
    const [variants, setVariants] = useState<Variant[]>([]);
    const [directory, setDirectory] = useState<{ group: string; models: CiyuanTextModel[] } | null>(null);
    const [running, setRunning] = useState(false);
    const abortRef = useRef<AbortController | null>(null);

    const promptConfig = useMemo(() => {
        const textModels = directory?.group === group ? directory.models : [];
        const filtered = textModels.filter((item) => {
            const capability = getCiyuanModel(item.id)?.capability;
            return !capability || capability === "text";
        });
        const channel = buildCiyuanChannel([], filtered);
        return {
            ...config,
            channels: filtered.length ? [channel] : [],
            models: filtered.map((item) => encodeGroupModel("ciyuan", item.id)),
        };
    }, [config, directory, group]);

    const availableModels = useMemo(() => selectableModelsByCapability(promptConfig, "text"), [promptConfig]);
    const defaultModel = useMemo(() => {
        const currentName = modelOptionName(config.textModel);
        return availableModels.find((item) => modelOptionName(item) === currentName) || availableModels[0] || "";
    }, [availableModels, config.textModel]);

    useEffect(() => {
        if (!open) return;
        setDraft(initialPrompt);
        setVariants([]);
        setRunning(false);
        abortRef.current?.abort();
        abortRef.current = null;
        // 仅在弹窗打开时同步当前输入草稿，目录刷新不覆盖用户编辑中的文本。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, group]);

    useEffect(() => {
        if (!open) {
            setDirectory(null);
            return;
        }
        let cancelled = false;
        fetchCiyuanTextModels(group, true)
            .then((models) => {
                if (!cancelled) setDirectory({ group, models });
            })
            .catch(() => {
                if (!cancelled) {
                    setDirectory(null);
                    toast.warning("读取可用文本模型失败，请稍后重试。", workbenchMessageOptions.warning);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [open, group, canvasModels]);

    useEffect(() => {
        if (!open) return;
        setModel((current) => (current && availableModels.includes(current) ? current : defaultModel));
    }, [open, availableModels, defaultModel]);

    useEffect(() => () => abortRef.current?.abort(), []);

    const start = async () => {
        const text = draft.trim();
        if (!text) {
            toast.warning("请先输入想优化的简单描述。", workbenchMessageOptions.warning);
            return;
        }
        if (!availableModels.includes(model)) {
            toast.warning("当前账号暂无可用的文本模型。", workbenchMessageOptions.warning);
            return;
        }
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        const safeCount = Math.max(1, Math.min(MAX_VARIANTS, Math.round(count) || 1));
        const ids = Array.from({ length: safeCount }, (_, index) => index);
        setRunning(true);
        setVariants(ids.map((id) => ({ id, status: "running", content: "" })));
        const requestConfig = { ...promptConfig, model, systemPrompt: "" };
        const messages: AiTextMessage[] = [
            { role: "system", content: INSTRUCTIONS[kind] },
            { role: "user", content: text },
        ];
        await Promise.all(
            ids.map(async (id) => {
                try {
                    const answer = await requestImageQuestion(
                        requestConfig,
                        messages,
                        (delta) => setVariants((prev) => prev.map((item) => (item.id === id ? { ...item, content: delta } : item))),
                        { signal: controller.signal },
                    );
                    const content = normalizePrompt(answer);
                    setVariants((prev) =>
                        prev.map((item) =>
                            item.id === id ? { ...item, status: content ? "done" : "error", content, error: content ? undefined : "模型未返回有效提示词" } : item,
                        ),
                    );
                } catch (error) {
                    if (controller.signal.aborted) return;
                    setVariants((prev) =>
                        prev.map((item) =>
                            item.id === id
                                ? { ...item, status: "error", error: error instanceof Error ? error.message : "生成提示词失败" }
                                : item,
                        ),
                    );
                }
            }),
        );
        if (abortRef.current === controller) {
            abortRef.current = null;
            setRunning(false);
        }
    };

    const stop = () => {
        abortRef.current?.abort();
        abortRef.current = null;
        setRunning(false);
        setVariants((prev) => prev.map((item) => (item.status === "running" ? { ...item, status: "error", error: "已停止生成" } : item)));
    };

    const close = () => {
        abortRef.current?.abort();
        abortRef.current = null;
        setRunning(false);
        onOpenChange(false);
    };

    const apply = (variant: Variant) => {
        const nextPrompt = normalizePrompt(variant.content);
        if (!nextPrompt) return;
        onApply(nextPrompt);
        toast.success("已填入优化后的提示词", workbenchMessageOptions.success);
        close();
    };

    return (
        <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) close(); else onOpenChange(true); }}>
            <DialogContent className="sm:max-w-[720px]">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-base">
                        <Sparkles className="size-4" />
                        AI 生成提示词
                    </DialogTitle>
                    <DialogDescription>
                        输入简短想法，由词元文本模型扩写成更适合{kind === "image" ? "生图" : "视频生成"}的高质量提示词（按文本模型正常计费）。
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    <div>
                        <label htmlFor="ciyuan-prompt-optimizer-draft" className="mb-1.5 block text-sm font-medium">原始描述</label>
                        <Textarea
                            id="ciyuan-prompt-optimizer-draft"
                            value={draft}
                            onChange={(event) => setDraft(event.target.value)}
                            rows={4}
                            placeholder="描述你想表达的主体、场景或氛围，例如：一只橘猫在雨夜霓虹街头看霓虹灯"
                        />
                    </div>
                    <div className="flex flex-wrap items-end gap-3">
                        <div className="min-w-[220px] flex-1">
                            <span className="mb-1.5 block text-sm font-medium">文本模型</span>
                            <CiyuanModelPicker config={promptConfig} value={model} onChange={setModel} capability="text" fullWidth />
                        </div>
                        <div className="w-24">
                            <label htmlFor="ciyuan-prompt-optimizer-count" className="mb-1.5 block text-sm font-medium">生成条数</label>
                            <Input
                                id="ciyuan-prompt-optimizer-count"
                                type="number"
                                min={1}
                                max={MAX_VARIANTS}
                                step={1}
                                value={count}
                                disabled={running}
                                onChange={(event) => setCount(Math.max(1, Math.min(MAX_VARIANTS, Math.round(Number(event.target.value)) || 1)))}
                            />
                        </div>
                        <Button
                            type="button"
                            variant={running ? "destructive" : "default"}
                            disabled={!running && !availableModels.includes(model)}
                            onClick={running ? stop : () => void start()}
                        >
                            {running ? <LoaderCircle className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                            {running ? "停止" : "生成"}
                        </Button>
                    </div>
                    {variants.length ? (
                        <div className="thin-scrollbar max-h-[42vh] space-y-2 overflow-y-auto pr-1">
                            {variants.map((variant, index) => (
                                <div key={variant.id} className="rounded-lg border p-3">
                                    <div className="mb-1.5 flex items-center justify-between gap-2">
                                        <span className="text-xs font-medium text-muted-foreground">方案 {index + 1}</span>
                                        {variant.status === "running" ? (
                                            <span className="flex items-center gap-1 text-xs text-muted-foreground">
                                                <LoaderCircle className="size-3.5 animate-spin" />
                                                生成中…
                                            </span>
                                        ) : null}
                                        {variant.status === "done" ? (
                                            <Button type="button" size="xs" onClick={() => apply(variant)}>
                                                <Check className="size-3.5" />
                                                采用
                                            </Button>
                                        ) : null}
                                    </div>
                                    {variant.status === "error" ? (
                                        <p className="text-sm text-destructive">{variant.error}</p>
                                    ) : (
                                        <p className="whitespace-pre-wrap break-words text-sm leading-6">{variant.content || "…"}</p>
                                    )}
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                            点击「生成」后将并行生成多版优化提示词供你挑选
                        </p>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
}
