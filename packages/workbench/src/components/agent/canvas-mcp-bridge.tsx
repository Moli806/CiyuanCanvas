import { useEffect } from "react";

import { isSiteTool, readViewImage, runSiteTool } from "@workbench/lib/agent/agent-site-tools";
import { executeCanvasTool } from "@workbench/lib/agent/canvas-tools";
import { callDiscoveredAgentTool, discoverAgentTools } from "@workbench/lib/agent/plugin-tools";
import { agentCatalogRequest } from "@infinite-canvas/shared/canvas/tools/plugin-tools";
import { isToolName, parseToolInput } from "@infinite-canvas/shared/canvas/tools/tools";
import { canvasToolError } from "@infinite-canvas/shared/canvas/tools/errors";
import { isGenerationToolCall } from "@workbench/ciyuan/mcp";
import { useCiyuanStore } from "@workbench/ciyuan/store";
import { useAgentStore } from "@workbench/stores/use-agent-store";
import { canvasMcpClientId, useCanvasMcpStore } from "@workbench/stores/use-canvas-mcp-store";

const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 15000] as const;
const WS_PING_INTERVAL_MS = 25000;

type HubMessage =
    | { type: "ready"; clientId?: string }
    | { type: "pong" }
    | { type: "cancel"; id: string }
    | { type: "call"; id: string; tool: string; input?: Record<string, unknown> };

export function CanvasMcpBridge() {
    const userId = useCiyuanStore((state) => state.user?.id ?? null);
    const hydrated = useCanvasMcpStore((state) => state.hydrated);
    const storeUserId = useCanvasMcpStore((state) => state.userId);
    const hasToken = useCanvasMcpStore((state) => state.hasToken);
    const enabled = useCanvasMcpStore((state) => state.enabled);

    useEffect(() => {
        if (userId === null) return;
        if (!hydrated || storeUserId !== userId) {
            void useCanvasMcpStore.getState().hydrateFromServer(userId);
        }
    }, [hydrated, storeUserId, userId]);

    useEffect(() => {
        if (!hydrated || !hasToken || !enabled || userId === null) {
            useCanvasMcpStore.getState().setState({ connected: false });
            return;
        }

        const lifecycle = new AbortController();
        const activeCalls = new Map<string, AbortController>();
        let socket: WebSocket | null = null;
        let ready = false;
        let pingTimer: ReturnType<typeof setInterval> | undefined;
        let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
        let publishTimer: ReturnType<typeof setTimeout> | undefined;
        let attempt = 0;

        const sendJson = (payload: unknown) => {
            if (socket?.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify(payload));
            }
        };

        const abortAllCalls = () => {
            for (const op of activeCalls.values()) {
                op.abort();
            }
            activeCalls.clear();
        };

        const publishState = async () => {
            if (!ready || lifecycle.signal.aborted) return;
            const context = useAgentStore.getState().canvasContext;
            const projectId = context?.snapshot.projectId ?? "";
            const pluginTools = await discoverAgentTools(projectId || undefined, lifecycle.signal)
                .then((rows) => rows.map((row) => row.descriptor))
                .catch(() => []);
            if (!ready || lifecycle.signal.aborted) return;
            sendJson({
                type: "state",
                projectId,
                pluginTools,
            });
        };

        const runToolCall = (msg: Extract<HubMessage, { type: "call" }>) => {
            const operation = new AbortController();
            activeCalls.set(msg.id, operation);
            const signal = AbortSignal.any([lifecycle.signal, operation.signal]);
            const rawInput = msg.input && typeof msg.input === "object" ? msg.input : {};

            void (async () => {
                let result: unknown;
                try {
                    const allowGeneration = useCanvasMcpStore.getState().allowGeneration;
                    if (!allowGeneration && isGenerationToolCall(msg.tool, rawInput)) {
                        sendJson({
                            type: "result",
                            id: msg.id,
                            error: {
                                code: "GENERATION_BLOCKED",
                                message: "当前画布已开启防误触保护：禁止外部 AI 自动发起生成扣费。请先在画布右侧「MCP」面板开启“允许外部 AI 自动触发生成（消耗额度）”后再试。",
                            },
                        });
                        return;
                    }

                    const context = useAgentStore.getState().canvasContext;
                    const requestedProjectId = typeof rawInput.projectId === "string" ? rawInput.projectId : "";
                    if (requestedProjectId && context?.snapshot.projectId !== requestedProjectId) {
                        throw new Error("CANVAS_CHANGED");
                    }

                    if (msg.tool === agentCatalogRequest) {
                        result = (await discoverAgentTools(context?.snapshot.projectId, signal)).map((row) => row.descriptor);
                    } else if (msg.tool.startsWith("plugin_")) {
                        result = await callDiscoveredAgentTool(msg.tool, rawInput, context?.snapshot.projectId, signal);
                    } else if (!isToolName(msg.tool)) {
                        throw new Error("UNKNOWN_TOOL");
                    } else if (isSiteTool(msg.tool)) {
                        const parsed = parseToolInput(msg.tool, rawInput);
                        result = await runSiteTool(msg.tool, parsed as Record<string, unknown>, {
                            canvasSnapshot: context?.snapshot,
                            signal,
                        });
                        if (msg.tool === "canvas_view_image") {
                            const storageKey = (result as { storageKey: string }).storageKey;
                            result = {
                                ...(result as Record<string, unknown>),
                                image: await readViewImage(storageKey, signal),
                            };
                        }
                    } else {
                        if (!context) throw new Error("CANVAS_NOT_OPEN");
                        result = await executeCanvasTool(msg.tool, rawInput, context.snapshot.projectId, signal);
                    }

                    if (!signal.aborted) {
                        sendJson({ type: "result", id: msg.id, result });
                    }
                } catch (err) {
                    if (!signal.aborted) {
                        sendJson({
                            type: "result",
                            id: msg.id,
                            error: canvasToolError(err),
                        });
                    }
                } finally {
                    activeCalls.delete(msg.id);
                }
            })();
        };

        const scheduleReconnect = () => {
            if (lifecycle.signal.aborted) return;
            const delay = RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)];
            attempt += 1;
            clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(() => {
                void connect();
            }, delay);
        };

        const connect = async () => {
            if (lifecycle.signal.aborted) return;
            try {
                const ticket = await useCanvasMcpStore.getState().createWsTicket(lifecycle.signal);
                if (lifecycle.signal.aborted) return;
                const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
                const currentProjectId = useAgentStore.getState().canvasContext?.snapshot.projectId ?? "";
                const wsUrl = `${proto}//${window.location.host}/api/canvas/mcp/ws?ticket=${encodeURIComponent(ticket)}&clientId=${encodeURIComponent(canvasMcpClientId)}&projectId=${encodeURIComponent(currentProjectId)}`;
                const ws = new WebSocket(wsUrl);
                socket = ws;

                ws.onmessage = (event) => {
                    if (typeof event.data !== "string") return;
                    let msg: HubMessage;
                    try {
                        msg = JSON.parse(event.data) as HubMessage;
                    } catch {
                        return;
                    }
                    if (msg.type === "ready") {
                        ready = true;
                        attempt = 0;
                        useCanvasMcpStore.getState().setState({ connected: true, error: "" });
                        clearInterval(pingTimer);
                        pingTimer = setInterval(() => {
                            sendJson({ type: "ping" });
                        }, WS_PING_INTERVAL_MS);
                        void publishState();
                    } else if (msg.type === "cancel") {
                        activeCalls.get(msg.id)?.abort();
                    } else if (msg.type === "call") {
                        runToolCall(msg);
                    }
                };

                ws.onclose = () => {
                    ready = false;
                    clearInterval(pingTimer);
                    abortAllCalls();
                    if (!lifecycle.signal.aborted) {
                        useCanvasMcpStore.getState().setState({ connected: false });
                        scheduleReconnect();
                    }
                };

                ws.onerror = () => {
                    // Close handler manages state and backoff reconnect cleanly.
                };
            } catch (err) {
                if (!lifecycle.signal.aborted) {
                    useCanvasMcpStore.getState().setState({
                        connected: false,
                        error: err instanceof Error ? err.message : "词元云端 MCP 连接失败，正在重试…",
                    });
                    scheduleReconnect();
                }
            }
        };

        const unsubscribeAgent = useAgentStore.subscribe((state, previous) => {
            if (
                state.canvasContext?.snapshot.projectId !== previous.canvasContext?.snapshot.projectId ||
                state.canvasContext?.snapshot.title !== previous.canvasContext?.snapshot.title
            ) {
                clearTimeout(publishTimer);
                publishTimer = setTimeout(() => {
                    void publishState();
                }, 300);
            }
        });

        void connect();

        return () => {
            ready = false;
            clearTimeout(publishTimer);
            clearTimeout(reconnectTimer);
            clearInterval(pingTimer);
            abortAllCalls();
            unsubscribeAgent();
            lifecycle.abort();
            socket?.close();
            useCanvasMcpStore.getState().setState({ connected: false });
        };
    }, [enabled, hasToken, hydrated, userId]);

    return null;
}
