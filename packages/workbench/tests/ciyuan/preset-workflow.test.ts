import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after } from "node:test";
import { canvasDocumentSchema } from "@infinite-canvas/shared/canvas/schema/canvas";
import type { StorageAdapter } from "@infinite-canvas/shared/storage";

registerHooks({
    load(url, context, nextLoad) {
        if (/\.(png|jpe?g|webp|svg|css)$/i.test(url)) {
            return { format: "module", source: `export default ${JSON.stringify(url)};`, shortCircuit: true };
        }
        return nextLoad(url, context);
    },
});

const values = new Map<string, string>();
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
    },
});
after(() => {
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
});

function createMemoryCollection() {
    const map = new Map<string, unknown>();
    return {
        async getItem<T>(key: string) {
            return (map.get(key) as T | undefined) ?? null;
        },
        async setItem<T>(key: string, value: T) {
            map.set(key, value);
            return value;
        },
        async removeItem(key: string) {
            map.delete(key);
        },
        async iterate<T, R>(iterator: (value: T, key: string, iterationNumber: number) => R) {
            let idx = 0;
            for (const [key, value] of map.entries()) {
                const res = iterator(value as T, key, idx++);
                if (res !== undefined) return res;
            }
            return undefined;
        },
        async clear() {
            map.clear();
        },
    };
}

const { initializeStorage } = await import("../../src/services/storage/runtime.ts");
initializeStorage({
    kind: "browser",
    state: createMemoryCollection(),
    preferences: createMemoryCollection(),
    projects: createMemoryCollection(),
    works: createMemoryCollection(),
    images: createMemoryCollection(),
    media: createMemoryCollection(),
    chats: createMemoryCollection(),
    imageRecords: createMemoryCollection(),
    videoRecords: createMemoryCollection(),
    audioRecords: createMemoryCollection(),
    agentRecords: createMemoryCollection(),
    previews: createMemoryCollection(),
} as unknown as StorageAdapter);

const preset = await import("../../src/ciyuan/preset-workflow.ts");

test("fresh preset workflow graph validates against canvasDocumentSchema and builds 3 topological stages", () => {
    const project = preset.createPresetWorkflowProject();
    const { viewport: _v, backgroundMode: _b, showImageInfo: _s, ...doc } = project;
    const parsed = canvasDocumentSchema.safeParse(doc);
    assert.equal(parsed.success, true);

    const { nodes, connections } = preset.buildPresetWorkflowGraph();
    assert.equal(nodes.length, 7);
    assert.equal(connections.length, 11);
    assert.equal(preset.isEntireWorkflowUnmodifiedPreset(nodes, connections), true);

    const stages = preset.buildWorkflowStages(nodes, connections);
    assert.equal(stages.length, 3);
    assert.deepEqual(
        stages.map((stage) => stage.map((node) => node.id)),
        [
            [preset.PRESET_NODE_IDS.outThreeView, preset.PRESET_NODE_IDS.outScene, preset.PRESET_NODE_IDS.outScript],
            [preset.PRESET_NODE_IDS.outStoryboard],
            [preset.PRESET_NODE_IDS.outVideo],
        ],
    );
});

test("channel-prefixed model names remain recognized as unmodified preset", () => {
    const { nodes, connections } = preset.buildPresetWorkflowGraph();
    const prefixedNodes = nodes.map((node) =>
        node.id === preset.PRESET_NODE_IDS.outThreeView
            ? { ...node, metadata: { ...node.metadata, model: "ciyuan::gpt-image-2.6-flare" } }
            : node,
    );
    assert.equal(preset.isEntireWorkflowUnmodifiedPreset(prefixedNodes, connections), true);
});

test("replacing character reference marks dependent branches modified while keeping scene branch free", () => {
    const { nodes, connections } = preset.buildPresetWorkflowGraph();
    const editedNodes = nodes.map((node) =>
        node.id === preset.PRESET_NODE_IDS.inputPortrait
            ? { ...node, metadata: { ...node.metadata, content: "/canvas-assets/custom-avatar.png", storageKey: "image:custom" } }
            : node,
    );

    assert.equal(preset.isEntireWorkflowUnmodifiedPreset(editedNodes, connections), false);
    assert.equal(preset.isPresetStepUnmodified(preset.PRESET_NODE_IDS.outScene, editedNodes, connections, false), true);
    assert.equal(preset.isPresetStepUnmodified(preset.PRESET_NODE_IDS.outThreeView, editedNodes, connections, false), false);
    assert.equal(preset.isPresetStepUnmodified(preset.PRESET_NODE_IDS.outScript, editedNodes, connections, false), false);
    assert.equal(preset.isPresetStepUnmodified(preset.PRESET_NODE_IDS.outStoryboard, editedNodes, connections, false), false);
    assert.equal(preset.isPresetStepUnmodified(preset.PRESET_NODE_IDS.outVideo, editedNodes, connections, false), false);
});

test("changing video aspect ratio or duration switches only that step to live mode", () => {
    const { nodes, connections } = preset.buildPresetWorkflowGraph();
    const editedNodes = nodes.map((node) =>
        node.id === preset.PRESET_NODE_IDS.outVideo ? { ...node, metadata: { ...node.metadata, size: "9:16" } } : node,
    );

    assert.equal(preset.isEntireWorkflowUnmodifiedPreset(editedNodes, connections), false);
    assert.equal(preset.isPresetStepUnmodified(preset.PRESET_NODE_IDS.outStoryboard, editedNodes, connections, false), true);
    assert.equal(preset.isPresetStepUnmodified(preset.PRESET_NODE_IDS.outVideo, editedNodes, connections, false), false);
});
