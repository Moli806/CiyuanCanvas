import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Dialog } from "radix-ui";
import { AlertTriangle, LoaderCircle, Play, RotateCcw, Square, X } from "lucide-react";
import { toast } from "sonner";
import { canvasApply, canvasViewport, nodeGenerate, nodeStop } from "@infinite-canvas/plugin-sdk/builtin";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import type { ScopeBinding } from "@infinite-canvas/plugin-sdk/runtime";
import { CanvasNodeType, type CanvasGenerationMode, type CanvasNodeData } from "@infinite-canvas/shared/canvas/schema/canvas";
import { getPluginErrorMessage } from "@infinite-canvas/shared/plugins";
import {
    buildPresetWorkflowGraph,
    buildWorkflowStages,
    DEFAULT_PRESET_VIEWPORT,
    isDefaultPresetProjectId,
    isEntireWorkflowUnmodifiedPreset,
    isPresetStepUnmodified,
    PRESET_STEPS,
} from "@workbench/ciyuan/preset-workflow";
import { UserStatusActions } from "@workbench/components/layout/user-status-actions";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import type { CanvasSession } from "@workbench/lib/canvas/canvas-session";
import { executeCommand } from "@workbench/lib/plugins/commands";
import { modelOptionName } from "@workbench/stores/use-config-store";

function stepMode(node: CanvasNodeData): CanvasGenerationMode {
    if (node.type === CanvasNodeType.Video) return "video";
    if (node.type === CanvasNodeType.Audio) return "audio";
    if (node.type === CanvasNodeType.Text) return "text";
    return "image";
}

function stepPrompt(node: CanvasNodeData) {
    return (node.metadata?.composerContent ?? node.metadata?.prompt ?? "").trim();
}

export function CanvasTopBar({ canvasScope, session }: { canvasScope: ScopeBinding; session?: CanvasSession }) {
    const isPreset = session ? isDefaultPresetProjectId(session.projectId) : false;

    return (
        <div className="pointer-events-none absolute left-0 right-0 top-0 z-50 flex h-16 items-center justify-between pl-1 pr-4">
            <div className="pointer-events-auto flex min-w-0 items-center gap-2">
                <UserStatusActions variant="canvas" region="canvas-leading" canvasScope={canvasScope} />
                {isPreset && session ? <PresetWorkflowControls canvasScope={canvasScope} session={session} /> : null}
            </div>
            <div className="pointer-events-auto flex items-center gap-1.5">
                <UserStatusActions variant="canvas" canvasScope={canvasScope} />
            </div>
        </div>
    );
}

function PresetWorkflowControls({ canvasScope, session }: { canvasScope: ScopeBinding; session: CanvasSession }) {
    const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
    const { nodes, connections } = snapshot;
    const isFreeDemo = isEntireWorkflowUnmodifiedPreset(nodes, connections);
    const [progress, setProgress] = useState<{ current: number; total: number; label: string } | null>(null);
    const [chargeConfirmSteps, setChargeConfirmSteps] = useState<Array<{ id: string; title: string; model: string }> | null>(null);
    const runControllerRef = useRef<AbortController | null>(null);
    const activeNodeIdsRef = useRef<string[]>([]);

    useEffect(() => {
        return () => {
            runControllerRef.current?.abort();
        };
    }, [session]);

    const executeStages = async (stages: CanvasNodeData[][]) => {
        if (!stages.length || runControllerRef.current) return;
        const controller = new AbortController();
        const signal = AbortSignal.any([canvasScope.signal, session.signal, controller.signal]);
        runControllerRef.current = controller;
        try {
            for (let i = 0; i < stages.length; i += 1) {
                signal.throwIfAborted();
                const stage = stages[i];
                activeNodeIdsRef.current = stage.map((step) => step.id);
                setProgress({
                    current: i + 1,
                    total: stages.length,
                    label: stage.map((step) => PRESET_STEPS[step.id]?.label || step.title).join(" / "),
                });
                await Promise.all(
                    stage.map((step) =>
                        executeCommand(
                            nodeGenerate,
                            { nodeId: step.id, mode: stepMode(step), prompt: stepPrompt(step) },
                            { scope: canvasScope, session, signal, source: { kind: "ui" } },
                        ),
                    ),
                );
            }
            if (!signal.aborted) {
                toast.success("工作流全部步骤执行完成", workbenchMessageOptions.success);
            }
        } catch (error) {
            if (!signal.aborted) {
                toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error);
            }
        } finally {
            activeNodeIdsRef.current = [];
            if (runControllerRef.current === controller) {
                runControllerRef.current = null;
                setProgress(null);
            }
        }
    };

    const stopWorkflow = () => {
        const controller = runControllerRef.current;
        if (!controller) return;
        const runningIds = [...activeNodeIdsRef.current];
        controller.abort();
        for (const nodeId of runningIds) {
            void executeCommand(nodeStop, { nodeId, confirm: false }, { scope: canvasScope, session, source: { kind: "ui" } }).catch(() => undefined);
        }
    };

    const startWorkflow = () => {
        const stages = buildWorkflowStages(nodes, connections);
        if (!stages.length) {
            toast.info("当前画布没有可运行的预设步骤", workbenchMessageOptions.info);
            return;
        }
        const liveSteps = stages
            .flat()
            .filter((step) => !isPresetStepUnmodified(step.id, nodes, connections, true))
            .map((step) => ({
                id: step.id,
                title: step.title || PRESET_STEPS[step.id]?.label || step.id,
                model: modelOptionName(step.metadata?.model || PRESET_STEPS[step.id]?.model || "") || "默认模型",
            }));
        if (liveSteps.length > 0) {
            setChargeConfirmSteps(liveSteps);
            return;
        }
        void executeStages(stages);
    };

    const resetPreset = async () => {
        if (runControllerRef.current) stopWorkflow();
        const graph = buildPresetWorkflowGraph();
        try {
            await executeCommand(canvasApply, { ops: [{ type: "replace_graph", graph }] }, { scope: canvasScope, session, source: { kind: "ui" } });
            await executeCommand(canvasViewport, { ...DEFAULT_PRESET_VIEWPORT }, { scope: canvasScope, session, source: { kind: "ui" } });
            toast.success("已恢复官方预设默认演示素材", workbenchMessageOptions.success);
        } catch (error) {
            if (!canvasScope.signal.aborted) {
                toast.error(getPluginErrorMessage(error), workbenchMessageOptions.error);
            }
        }
    };

    return (
        <>
            <div className="flex items-center gap-1.5 rounded-full border border-border/80 bg-background/85 px-2 py-1 shadow-sm backdrop-blur">
                {progress ? (
                    <button
                        type="button"
                        onClick={stopWorkflow}
                        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold text-destructive transition hover:bg-destructive/10"
                        title="停止一键运行"
                    >
                        <LoaderCircle className="size-3.5 animate-spin" />
                        <span className="max-w-[200px] truncate">
                            {`阶段 ${progress.current}/${progress.total} · ${progress.label}`}
                        </span>
                        <Square className="size-3 fill-current" />
                    </button>
                ) : (
                    <>
                        {!isFreeDemo ? (
                            <button
                                type="button"
                                onClick={() => void resetPreset()}
                                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
                                title="恢复默认演示素材"
                            >
                                <RotateCcw className="size-3.5" />
                                <span className="hidden sm:inline">恢复默认演示素材</span>
                            </button>
                        ) : null}
                        <button
                            type="button"
                            onClick={startWorkflow}
                            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold text-primary transition hover:bg-primary/10"
                        >
                            <Play className="size-3.5 fill-current" />
                            <span>{isFreeDemo ? "一键运行（免费演示）" : "一键运行"}</span>
                        </button>
                    </>
                )}
            </div>

            <Dialog.Root open={Boolean(chargeConfirmSteps)} onOpenChange={(open) => !open && setChargeConfirmSteps(null)}>
                <Dialog.Portal>
                    <Dialog.Overlay className="fixed inset-0 z-[1000] bg-black/45" />
                    <Dialog.Content
                        aria-describedby={undefined}
                        className="workbench-dialog fixed left-1/2 top-1/2 z-[1000] w-[calc(100%-16px)] max-w-[440px] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-(--workbench-elevated-panel) p-6 text-(--workbench-elevated-text) shadow-xl outline-none"
                    >
                        <Dialog.Title className="flex items-center gap-2 text-base font-semibold">
                            <AlertTriangle className="size-4 text-amber-500" />
                            改动过的步骤会按真实模型计费
                        </Dialog.Title>
                        <Dialog.Close
                            aria-label="关闭"
                            className="absolute right-3 top-3 grid size-8 cursor-pointer place-items-center rounded text-current/50 transition hover:bg-muted hover:text-current"
                        >
                            <X className="size-4" />
                        </Dialog.Close>
                        <p className="mt-3 text-sm text-muted-foreground">
                            检测到以下预设步骤的输入素材、提示词或参数已被修改，继续运行将按账户余额实际扣费；未改动的步骤仍走免费演示：
                        </p>
                        <ul className="mt-3 max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-border/80 bg-muted/40 p-3 text-xs">
                            {chargeConfirmSteps?.map((step) => (
                                <li key={step.id} className="flex items-center justify-between gap-2">
                                    <span className="truncate font-medium">{step.title}</span>
                                    <span className="shrink-0 text-muted-foreground">{step.model}</span>
                                </li>
                            ))}
                        </ul>
                        <div className="mt-5 flex justify-end gap-2">
                            <Button type="button" variant="outline" onClick={() => setChargeConfirmSteps(null)}>
                                取消
                            </Button>
                            <Button
                                type="button"
                                onClick={() => {
                                    setChargeConfirmSteps(null);
                                    void executeStages(buildWorkflowStages(nodes, connections));
                                }}
                            >
                                确认并运行
                            </Button>
                        </div>
                    </Dialog.Content>
                </Dialog.Portal>
            </Dialog.Root>
        </>
    );
}
