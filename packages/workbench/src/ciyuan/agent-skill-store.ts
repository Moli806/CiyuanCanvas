import { create } from "zustand";
import { isAgentSkillId, type AgentSkillId } from "./agent-skills";

export const CREATE_AGENT_SKILL_STORAGE_KEY = "ciyuan:agent-skill:create";
export const CANVAS_AGENT_SKILL_STORAGE_KEY = "ciyuan:agent-skill:canvas";

function readStoredSkill(key: string): AgentSkillId | null {
    try {
        if (typeof localStorage === "undefined") return null;
        const raw = localStorage.getItem(key);
        return isAgentSkillId(raw) ? raw : null;
    } catch {
        return null;
    }
}

function writeStoredSkill(key: string, value: AgentSkillId | null) {
    try {
        if (typeof localStorage === "undefined") return;
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
    } catch {
        // 忽略无痕模式或存储受限环境下的写入失败
    }
}

type AgentSkillState = {
    createSkillId: AgentSkillId | null;
    canvasSkillId: AgentSkillId | null;
    setCreateSkillId: (skillId: AgentSkillId | null) => void;
    setCanvasSkillId: (skillId: AgentSkillId | null) => void;
};

/** 独立持久化两处 Agent 的所选技能，不修改聊天归档的严格 schema。 */
export const useAgentSkillStore = create<AgentSkillState>((set) => ({
    createSkillId: readStoredSkill(CREATE_AGENT_SKILL_STORAGE_KEY),
    canvasSkillId: readStoredSkill(CANVAS_AGENT_SKILL_STORAGE_KEY),
    setCreateSkillId: (skillId) => {
        const next = isAgentSkillId(skillId) ? skillId : null;
        writeStoredSkill(CREATE_AGENT_SKILL_STORAGE_KEY, next);
        set({ createSkillId: next });
    },
    setCanvasSkillId: (skillId) => {
        const next = isAgentSkillId(skillId) ? skillId : null;
        writeStoredSkill(CANVAS_AGENT_SKILL_STORAGE_KEY, next);
        set({ canvasSkillId: next });
    },
}));
