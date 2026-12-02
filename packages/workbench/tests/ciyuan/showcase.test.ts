import assert from "node:assert/strict";
import test from "node:test";
import {
    buildCanvasProjectFromShowcaseTemplate,
    buildShowcaseCreateUrl,
    extractShowcasePrompt,
    filterAndSortShowcaseItems,
    type CiyuanShowcaseItem,
} from "../../src/ciyuan/showcase.ts";

const SAMPLE_ITEMS: CiyuanShowcaseItem[] = [
    {
        id: 1,
        title: "普通图片",
        category: "image",
        model_name: "gpt-image-2.5-flare",
        description: "提示词：赛博朋克雨夜街景",
        asset_url: "/showcase-assets/1.png",
        file_bytes: 1024,
        featured: false,
        has_html: false,
        created_at: 100,
    },
    {
        id: 2,
        title: "精选视频",
        category: "video",
        model_name: "Seedance-2.5-720p",
        description: "提示词: 冬季学院打雪仗镜头",
        asset_url: "/showcase-assets/2.mp4",
        cover_url: "/showcase-assets/2.jpg",
        file_bytes: 2048,
        featured: true,
        has_html: false,
        created_at: 90,
    },
    {
        id: 3,
        title: "精选图片",
        category: "image",
        model_name: "banana-2.1",
        description: "黄金时刻街头肖像",
        asset_url: "/showcase-assets/3.png",
        file_bytes: 3072,
        featured: true,
        has_html: false,
        created_at: 120,
    },
    {
        id: 4,
        title: "音频作品（应过滤）",
        category: "audio",
        model_name: "SeedMusic-1.0",
        description: "钢琴曲",
        asset_url: "/showcase-assets/4.mp3",
        file_bytes: 512,
        featured: true,
        has_html: false,
        created_at: 200,
    },
];

test("extractShowcasePrompt strips leading 提示词 prefix", () => {
    assert.equal(extractShowcasePrompt("提示词：冬日雪景"), "冬日雪景");
    assert.equal(extractShowcasePrompt("  提示词: Neon night  "), "Neon night");
    assert.equal(extractShowcasePrompt("直接描述画面"), "直接描述画面");
});

test("filterAndSortShowcaseItems filters non-visual categories and sorts featured videos first", () => {
    const featured = filterAndSortShowcaseItems(SAMPLE_ITEMS, { tab: "featured" });
    assert.deepEqual(featured.map((item) => item.id), [2, 3, 1]);

    const videos = filterAndSortShowcaseItems(SAMPLE_ITEMS, { tab: "video" });
    assert.deepEqual(videos.map((item) => item.id), [2]);

    const searched = filterAndSortShowcaseItems(SAMPLE_ITEMS, { tab: "featured", query: "肖像" });
    assert.deepEqual(searched.map((item) => item.id), [3]);

    const byModel = filterAndSortShowcaseItems(SAMPLE_ITEMS, { tab: "featured", model: "gpt-image-2.5-flare" });
    assert.deepEqual(byModel.map((item) => item.id), [1]);
});

test("filterAndSortShowcaseItems always pins canvas-template items first and respects sort_order", () => {
    const items: CiyuanShowcaseItem[] = [
        ...SAMPLE_ITEMS,
        {
            id: 101,
            title: "置顶模板A",
            category: "video",
            model_name: "Seedance-2.5-720p",
            description: "模板A",
            asset_url: "/showcase-assets/101.mp4",
            file_bytes: 1024,
            featured: true,
            sort_order: 1005,
            has_html: false,
            has_canvas_template: true,
            created_at: 50,
        },
        {
            id: 102,
            title: "置顶模板B",
            category: "video",
            model_name: "Seedance-2.5-720p",
            description: "模板B",
            asset_url: "/showcase-assets/102.mp4",
            file_bytes: 1024,
            featured: true,
            sort_order: 1008,
            has_html: false,
            has_canvas_template: true,
            created_at: 40,
        },
    ];
    const featured = filterAndSortShowcaseItems(items, { tab: "featured" });
    assert.deepEqual(featured.map((item) => item.id), [102, 101, 2, 3, 1]);

    const videos = filterAndSortShowcaseItems(items, { tab: "video" });
    assert.deepEqual(videos.map((item) => item.id), [102, 101, 2]);
});

test("buildShowcaseCreateUrl writes handoff ticket readable by resolveWorkbenchHandoff", () => {
    const store = new Map<string, string>();
    const storage = {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
            store.set(key, value);
        },
    };
    const url = buildShowcaseCreateUrl(SAMPLE_ITEMS[1], storage, 1_700_000_000_000);
    const parsed = new URL(url, "https://ciyuanweb.cn");
    assert.equal(parsed.pathname, "/create");
    assert.equal(parsed.searchParams.get("mode"), "video");
    assert.equal(parsed.searchParams.get("model"), "Seedance-2.5-720p");
    const handoffId = parsed.searchParams.get("handoff");
    assert.ok(handoffId);

    const saved = JSON.parse(store.get("ciyuan-canvas-handoff") || "{}") as Record<
        string,
        { capability?: string; model?: string; prompt?: string }
    >;
    assert.equal(saved[handoffId]?.capability, "video");
    assert.equal(saved[handoffId]?.model, "Seedance-2.5-720p");
    assert.equal(saved[handoffId]?.prompt, "冬季学院打雪仗镜头");
});

test("buildCanvasProjectFromShowcaseTemplate validates schema, strips old tasks, and sets viewport", () => {
    const template = {
        schemaVersion: 1,
        id: "template-chouhu-ep5",
        title: "《丑狐》第五集",
        nodes: [
            {
                id: "n1",
                type: "video",
                title: "山洞片段",
                position: { x: 100, y: 100 },
                width: 569,
                height: 320,
                metadata: {
                    status: "success",
                    model: "ciyuan::Seedance-2.5-720p",
                    prompt: "山洞",
                    content: "/api/showcase/canvas-assets/chouhu-ep5/sample.mp4",
                    tasks: [{ taskId: "old-task", projectId: "old", nodeId: "n1", sourceId: "s1" }],
                },
            },
        ],
        connections: [],
    };
    const project = buildCanvasProjectFromShowcaseTemplate(template, {
        id: "showcase-test-1",
        title: "《丑狐》第五集（复刻）",
        nowIso: "2026-12-02T06:30:00.000Z",
    });
    assert.equal(project.id, "showcase-test-1");
    assert.equal(project.title, "《丑狐》第五集（复刻）");
    assert.equal(project.nodes.length, 1);
    assert.equal(project.nodes[0]?.metadata?.tasks, undefined);
    assert.equal(project.viewport.k, 0.65);
});
