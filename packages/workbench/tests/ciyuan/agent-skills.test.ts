import assert from "node:assert/strict";
import test, { after } from "node:test";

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

const {
    CIYUAN_AGENT_SKILLS,
    composeAgentSystemPrompt,
    getAgentSkill,
    isAgentSkillId,
} = await import("../../src/ciyuan/agent-skills.ts");

const {
    CANVAS_AGENT_SKILL_STORAGE_KEY,
    CREATE_AGENT_SKILL_STORAGE_KEY,
    useAgentSkillStore,
} = await import("../../src/ciyuan/agent-skill-store.ts");

const FORBIDDEN_TERMS = [
    "即梦",
    "jimeng",
    "dreamina",
    "豆包",
    "DreamScript",
    "project.py",
    "count_chars.py",
    "canvas_layout.py",
    "node run",
    "credit estimate",
];

test("CIYUAN_AGENT_SKILLS exposes 4 complete native skills without upstream CLI references", () => {
    assert.deepEqual(
        CIYUAN_AGENT_SKILLS.map((item) => item.id),
        ["drama-director", "ecommerce-drama", "script-doctor", "storyboard-video-expert"],
    );

    for (const skill of CIYUAN_AGENT_SKILLS) {
        assert.ok(isAgentSkillId(skill.id));
        assert.equal(getAgentSkill(skill.id)?.id, skill.id);
        assert.ok(skill.name.trim().length > 0);
        assert.ok(skill.shortLabel.trim().length > 0);
        assert.ok(skill.badge.trim().length > 0);
        assert.ok(skill.description.trim().length > 0);
        assert.ok(skill.starterPrompts.length >= 3);

        const createPrompt = skill.buildInstructions("create");
        const canvasPrompt = skill.buildInstructions("canvas");
        assert.ok(createPrompt.length > 100);
        assert.ok(canvasPrompt.length > 100);

        const combined = [
            skill.name,
            skill.shortLabel,
            skill.badge,
            skill.description,
            ...skill.starterPrompts,
            createPrompt,
            canvasPrompt,
        ].join("\n").toLowerCase();

        for (const term of FORBIDDEN_TERMS) {
            assert.equal(
                combined.includes(term.toLowerCase()),
                false,
                `skill ${skill.id} should not contain forbidden term: ${term}`,
            );
        }
    }

    assert.equal(isAgentSkillId("unknown-skill"), false);
    assert.equal(isAgentSkillId(null), false);
    assert.equal(getAgentSkill(null), undefined);
});

test("composeAgentSystemPrompt returns base prompt for empty/invalid IDs and appends surface-specific instructions", () => {
    const base = "你是词元助手。";
    assert.equal(composeAgentSystemPrompt(base, null, "create"), base);
    assert.equal(composeAgentSystemPrompt(base, undefined, "canvas"), base);
    assert.equal(composeAgentSystemPrompt(base, "invalid" as never, "create"), base);

    const createDrama = composeAgentSystemPrompt(base, "drama-director", "create");
    assert.ok(createDrama.startsWith(base));
    assert.ok(createDrama.includes("已启用技能：短剧/漫剧导演"));
    assert.ok(createDrama.includes("update_plan"));
    assert.ok(createDrama.includes("generate_image"));

    const canvasDrama = composeAgentSystemPrompt(base, "drama-director", "canvas");
    assert.ok(canvasDrama.startsWith(base));
    assert.ok(canvasDrama.includes("canvas_create_text_nodes"));
    assert.ok(canvasDrama.includes("autoRun=false"));

    const doctor = composeAgentSystemPrompt(base, "script-doctor", "create");
    assert.ok(doctor.includes("只诊断"));
    assert.ok(doctor.includes("S+"));
});

test("useAgentSkillStore persists create and canvas selections independently and ignores invalid storage", () => {
    values.clear();
    useAgentSkillStore.getState().setCreateSkillId("drama-director");
    useAgentSkillStore.getState().setCanvasSkillId("script-doctor");

    assert.equal(useAgentSkillStore.getState().createSkillId, "drama-director");
    assert.equal(useAgentSkillStore.getState().canvasSkillId, "script-doctor");
    assert.equal(values.get(CREATE_AGENT_SKILL_STORAGE_KEY), "drama-director");
    assert.equal(values.get(CANVAS_AGENT_SKILL_STORAGE_KEY), "script-doctor");

    // 传入非法值时自动清空
    useAgentSkillStore.getState().setCreateSkillId("bad-value" as never);
    assert.equal(useAgentSkillStore.getState().createSkillId, null);
    assert.equal(values.has(CREATE_AGENT_SKILL_STORAGE_KEY), false);
    assert.equal(useAgentSkillStore.getState().canvasSkillId, "script-doctor");

    useAgentSkillStore.getState().setCanvasSkillId(null);
    assert.equal(useAgentSkillStore.getState().canvasSkillId, null);
    assert.equal(values.has(CANVAS_AGENT_SKILL_STORAGE_KEY), false);
});
