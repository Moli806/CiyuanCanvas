import { readApiMessage, sessionRequest } from "./session";

export type CanvasMcpOnlineClient = {
    clientId: string;
    activeProjectId?: string;
    updatedAt: string;
    connectedAt: string;
};

export type CanvasMcpStatus = {
    has_token: boolean;
    token_prefix: string;
    enabled: boolean;
    last_used_at: string | null;
    created_at: string | null;
    updated_at: string | null;
    endpoint: string;
    online_clients: CanvasMcpOnlineClient[];
    token?: string;
};

export type CanvasMcpConfigs = {
    endpoint: string;
    jsonConfig: string;
    claudeCommand: string;
    codexToml: string;
    assistantPrompt: string;
};

type ApiEnvelope<T> = {
    success?: boolean;
    message?: string;
    data?: T;
};

async function parseMcpApiResponse<T>(response: Response): Promise<T> {
    if (!response.ok) {
        throw new Error(await readApiMessage(response));
    }
    const payload = (await response.json().catch(() => ({}))) as ApiEnvelope<T>;
    if (payload.success === false || payload.data === undefined) {
        throw new Error(payload.message?.trim() || "请求词元云端 MCP 接口失败");
    }
    return payload.data;
}

export async function fetchCanvasMcpTokenStatus(signal?: AbortSignal): Promise<CanvasMcpStatus> {
    const response = await sessionRequest("/api/canvas/mcp/token", { method: "GET", signal });
    return parseMcpApiResponse<CanvasMcpStatus>(response);
}

export async function rotateCanvasMcpToken(signal?: AbortSignal): Promise<CanvasMcpStatus> {
    const response = await sessionRequest("/api/canvas/mcp/token", { method: "POST", signal });
    return parseMcpApiResponse<CanvasMcpStatus>(response);
}

export async function updateCanvasMcpTokenEnabled(enabled: boolean, signal?: AbortSignal): Promise<CanvasMcpStatus> {
    const response = await sessionRequest("/api/canvas/mcp/token", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
        signal,
    });
    return parseMcpApiResponse<CanvasMcpStatus>(response);
}

export async function deleteCanvasMcpToken(signal?: AbortSignal): Promise<CanvasMcpStatus> {
    const response = await sessionRequest("/api/canvas/mcp/token", { method: "DELETE", signal });
    return parseMcpApiResponse<CanvasMcpStatus>(response);
}

export async function createCanvasMcpWsTicket(signal?: AbortSignal): Promise<{ ticket: string; expires_in: number }> {
    const response = await sessionRequest("/api/canvas/mcp/ws-ticket", { method: "POST", signal });
    return parseMcpApiResponse<{ ticket: string; expires_in: number }>(response);
}

export function isGenerationToolCall(toolName: string, input: unknown): boolean {
    if (!input || typeof input !== "object") return false;
    const args = input as Record<string, unknown>;
    if (toolName === "canvas_create_generation_flow") {
        return args.autoRun === true;
    }
    if (toolName === "canvas_apply_ops" && Array.isArray(args.ops)) {
        return args.ops.some((op) => {
            if (!op || typeof op !== "object") return false;
            const entry = op as Record<string, unknown>;
            return entry.type === "run_generation" || entry.autoRun === true;
        });
    }
    return false;
}

function allowGenerationStorageKey(userId: number | string | null | undefined): string {
    return userId !== undefined && userId !== null && String(userId) !== ""
        ? `ciyuan-canvas:mcp-allow-gen:${String(userId)}`
        : "";
}

export function readAllowMcpGeneration(userId: number | string | null | undefined): boolean {
    const key = allowGenerationStorageKey(userId);
    if (!key) return false;
    try {
        return globalThis.localStorage?.getItem(key) === "1";
    } catch {
        return false;
    }
}

export function writeAllowMcpGeneration(userId: number | string | null | undefined, allow: boolean): void {
    const key = allowGenerationStorageKey(userId);
    if (!key) return;
    try {
        if (allow) {
            globalThis.localStorage?.setItem(key, "1");
        } else {
            globalThis.localStorage?.removeItem(key);
        }
    } catch {
        // Ignore storage write errors in restricted browser contexts.
    }
}

export function buildCiyuanMcpConfigs(endpoint: string, token?: string): CanvasMcpConfigs {
    const cleanEndpoint = endpoint.trim() || "https://ciyuanweb.cn/api/canvas/mcp";
    const authToken = token?.trim() || "<你的词元云端MCP密钥>";
    const bearer = `Bearer ${authToken}`;

    const jsonConfig = JSON.stringify(
        {
            mcpServers: {
                "ciyuan-canvas": {
                    type: "http",
                    url: cleanEndpoint,
                    headers: {
                        Authorization: bearer,
                    },
                },
            },
        },
        null,
        2,
    );

    const claudeCommand = `claude mcp add --transport http ciyuan-canvas ${cleanEndpoint} --header "Authorization: ${bearer}"`;

    const codexToml = [
        "[mcp_servers.ciyuan_canvas]",
        `url = "${cleanEndpoint}"`,
        `http_headers = { "Authorization" = "${bearer}" }`,
    ].join("\n");

    const assistantPrompt = [
        "请帮我连接词元创作云端 MCP（ciyuan-canvas），保留你现有的其他 MCP 配置，不要删除原有配置。",
        `如果工具支持 JSON 格式的 mcpServers，请添加：\n${jsonConfig}`,
        `如果是 Codex CLI 的 config.toml，请添加：\n${codexToml}`,
        "配置完成后请保持我浏览器中的词元创作打开，并先调用 canvas_get_state 确认已成功读取当前画布。",
    ].join("\n\n");

    return {
        endpoint: cleanEndpoint,
        jsonConfig,
        claudeCommand,
        codexToml,
        assistantPrompt,
    };
}
