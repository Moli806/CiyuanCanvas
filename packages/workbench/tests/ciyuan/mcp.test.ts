import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import {
    buildCiyuanMcpConfigs,
    isGenerationToolCall,
    readAllowMcpGeneration,
    writeAllowMcpGeneration,
} from "../../src/ciyuan/mcp";

const originalLocalStorage = globalThis.localStorage;

afterEach(() => {
    if (originalLocalStorage === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
        Object.defineProperty(globalThis, "localStorage", {
            configurable: true,
            writable: true,
            value: originalLocalStorage,
        });
    }
});

function installMockLocalStorage() {
    const map = new Map<string, string>();
    const storage = {
        get length() {
            return map.size;
        },
        clear() {
            map.clear();
        },
        getItem(key: string) {
            return map.get(key) ?? null;
        },
        key(index: number) {
            return [...map.keys()][index] ?? null;
        },
        removeItem(key: string) {
            map.delete(key);
        },
        setItem(key: string, value: string) {
            map.set(key, String(value));
        },
    } satisfies Storage;
    Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        writable: true,
        value: storage,
    });
    return storage;
}

describe("ciyuan cloud mcp helpers", () => {
    it("identifies generation-triggering calls while allowing non-billing tools", () => {
        assert.equal(isGenerationToolCall("canvas_create_generation_flow", { autoRun: true }), true);
        assert.equal(isGenerationToolCall("canvas_create_generation_flow", { autoRun: false }), false);
        assert.equal(isGenerationToolCall("canvas_create_generation_flow", {}), false);

        assert.equal(
            isGenerationToolCall("canvas_apply_ops", {
                ops: [
                    { type: "update_node", id: "n1", metadata: { content: "ok" } },
                    { type: "run_generation", nodeId: "n1" },
                ],
            }),
            true,
        );
        assert.equal(
            isGenerationToolCall("canvas_apply_ops", {
                ops: [{ type: "add_node", nodeType: "text", autoRun: true }],
            }),
            true,
        );
        assert.equal(
            isGenerationToolCall("canvas_apply_ops", {
                ops: [{ type: "move_nodes", ids: ["n1"], dx: 40, dy: 20 }],
            }),
            false,
        );

        assert.equal(isGenerationToolCall("canvas_create_text_nodes", { items: [{ text: "hi" }] }), false);
        assert.equal(isGenerationToolCall("canvas_get_state", {}), false);
        assert.equal(isGenerationToolCall("canvas_view_image", { nodeId: "img-1" }), false);
    });

    it("stores allowGeneration per user and defaults to false", () => {
        installMockLocalStorage();

        assert.equal(readAllowMcpGeneration(101), false);
        assert.equal(readAllowMcpGeneration(202), false);

        writeAllowMcpGeneration(101, true);
        assert.equal(readAllowMcpGeneration(101), true);
        assert.equal(readAllowMcpGeneration(202), false);

        writeAllowMcpGeneration(101, false);
        assert.equal(readAllowMcpGeneration(101), false);
    });

    it("builds ciyuan cloud mcp configs without upstream cli remnants", () => {
        const revealed = buildCiyuanMcpConfigs("https://ciyuanweb.cn/api/canvas/mcp", "cmcp_secret_123");
        const parsed = JSON.parse(revealed.jsonConfig) as {
            mcpServers: Record<string, { type: string; url: string; headers: { Authorization: string } }>;
        };
        assert.equal(parsed.mcpServers["ciyuan-canvas"]?.url, "https://ciyuanweb.cn/api/canvas/mcp");
        assert.equal(parsed.mcpServers["ciyuan-canvas"]?.headers.Authorization, "Bearer cmcp_secret_123");
        assert.match(revealed.claudeCommand, /claude mcp add --transport http ciyuan-canvas https:\/\/ciyuanweb\.cn\/api\/canvas\/mcp/);
        assert.match(revealed.codexToml, /\[mcp_servers\.ciyuan_canvas\]/);
        assert.doesNotMatch(revealed.assistantPrompt, /@basketikun|\bnpx\b/);

        const masked = buildCiyuanMcpConfigs("https://www.ciyuanweb.cn/api/canvas/mcp");
        assert.match(masked.jsonConfig, /<你的词元云端MCP密钥>/);
    });
});
