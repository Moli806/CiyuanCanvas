import { create } from "zustand";

import type { TaskProgressPhase, TaskProgressUpdate } from "@workbench/services/api/models/types";

export type GenerationProgressEntry = {
    progress?: number;
    phase: TaskProgressPhase;
    updatedAt: number;
};

type TaskProgressStore = {
    entries: Record<string, GenerationProgressEntry>;
    setProgress: (key: string, update: TaskProgressUpdate) => void;
    clearProgress: (key: string) => void;
};

/** 从任务状态接口解析 0-100 整数进度；兼容数字与 "42%" 文本。 */
export function parseTaskProgress(raw: unknown): number | undefined {
    const num =
        typeof raw === "number"
            ? raw
            : typeof raw === "string"
              ? Number(raw.trim().replace(/%$/, ""))
              : Number.NaN;
    if (!Number.isFinite(num)) return undefined;
    return Math.max(0, Math.min(100, Math.round(num)));
}

/** 根据内存进度状态生成统一的中文展示文案与百分比。 */
export function formatTaskProgressLabel(
    entry?: GenerationProgressEntry,
    options?: { compact?: boolean },
): { text: string; percent?: number; indeterminate: boolean } {
    const compact = Boolean(options?.compact);
    if (!entry) {
        return { text: compact ? "生成中" : "正在生成…", percent: undefined, indeterminate: true };
    }
    if (entry.phase === "downloading") {
        return { text: compact ? "保存中 100%" : "正在保存结果…", percent: 100, indeterminate: false };
    }
    if (typeof entry.progress === "number" && entry.progress > 0) {
        const prefix = entry.phase === "queued" ? "排队中" : compact ? "生成中" : "正在生成";
        return { text: `${prefix} ${entry.progress}%`, percent: entry.progress, indeterminate: false };
    }
    if (entry.phase === "queued") {
        return { text: compact ? "排队中" : "任务排队中…", percent: 0, indeterminate: true };
    }
    return { text: compact ? "生成中" : "正在生成…", percent: undefined, indeterminate: true };
}

export const useTaskProgressStore = create<TaskProgressStore>((set) => ({
    entries: {},
    setProgress(key, update) {
        if (!key) return;
        const parsed = parseTaskProgress(update.progress);
        set((state) => {
            const prev = state.entries[key];
            const nextPhase: TaskProgressPhase = update.phase ?? prev?.phase ?? "running";
            let nextProgress: number | undefined;
            if (nextPhase === "downloading") {
                nextProgress = 100;
            } else if (parsed !== undefined) {
                nextProgress = prev?.progress !== undefined ? Math.max(prev.progress, parsed) : parsed;
            } else {
                nextProgress = prev?.progress;
            }
            if (prev && prev.phase === nextPhase && prev.progress === nextProgress) {
                return state;
            }
            return {
                entries: {
                    ...state.entries,
                    [key]: { progress: nextProgress, phase: nextPhase, updatedAt: Date.now() },
                },
            };
        });
    },
    clearProgress(key) {
        if (!key) return;
        set((state) => {
            if (!(key in state.entries)) return state;
            const next = { ...state.entries };
            delete next[key];
            return { entries: next };
        });
    },
}));
