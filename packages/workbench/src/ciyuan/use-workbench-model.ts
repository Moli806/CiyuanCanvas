import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { modelCapabilityOf, modelOptionName, selectableModelsByCapability, useConfigStore } from "@workbench/stores/use-config-store";
import { getCiyuanAudioMode } from "./catalog";
import { clearWorkbenchHandoffSession, matchWorkbenchModelOption, resolveWorkbenchHandoff } from "./workbench-handoff";

export type WorkbenchModelCapability = "image" | "video" | "music" | "speech" | "audio" | "model3d" | "agent";

export function useWorkbenchModel(capability: WorkbenchModelCapability, onPrompt: (prompt: string) => void) {
    const [search, setSearch] = useSearchParams();
    const applied = useRef("");
    const [requested, setRequested] = useState<{ capability: "image" | "video"; model: string } | null>(null);
    const [audioSubSelections, setAudioSubSelections] = useState<{ music?: string; tts?: string }>({});
    const config = useConfigStore((state) => state.config);
    const update = useConfigStore((state) => state.updateConfig);
    const handoffCapability = capability === "video" ? "video" : "image";
    const isSubAudio = capability === "music" || capability === "speech";
    const key = capability === "image"
        ? "imageModel"
        : capability === "video"
          ? "videoModel"
          : isSubAudio || capability === "audio"
            ? "audioModel"
            : capability === "model3d"
              ? "model3dModel"
              : "textModel";

    useEffect(() => {
        setRequested((current) => (current && current.capability !== capability ? null : current));
    }, [capability]);

    useEffect(() => {
        if (capability !== "image" && capability !== "video") return;
        const raw = search.toString();
        if (!raw) {
            applied.current = "";
            return;
        }
        if (raw === applied.current) return;
        const tabSessionStorage = typeof sessionStorage !== "undefined" ? sessionStorage : undefined;
        const handoff = resolveWorkbenchHandoff({
            search: raw,
            capability: handoffCapability,
            storage: typeof localStorage !== "undefined" ? localStorage : undefined,
            sessionStorage: tabSessionStorage,
        });
        if (!handoff) {
            applied.current = "";
            return;
        }
        applied.current = raw;
        if (handoff.prompt) onPrompt(handoff.prompt);
        setRequested(handoff.model ? { capability: handoffCapability, model: handoff.model } : null);
        if (handoff.model) {
            const matched = matchWorkbenchModelOption(handoff.model, selectableModelsByCapability(config, handoffCapability));
            if (!matched) return;
            update(key, matched);
        }
        if (handoff.handoffId) {
            clearWorkbenchHandoffSession(tabSessionStorage, handoff.handoffId);
        }
        setSearch(new URLSearchParams(handoff.cleanedSearch), { replace: true });
    }, [search, capability, handoffCapability, config, key, onPrompt, setSearch, update]);

    const rawCapability = capability === "agent" ? "text" : isSubAudio ? "audio" : capability;
    const targetAudioMode = capability === "music" ? "music" : capability === "speech" ? "tts" : undefined;
    const current = config[key];
    const matchedCurrent = current && modelCapabilityOf(config, current) === rawCapability ? current : "";
    const activeRequested = requested && requested.capability === capability ? requested.model : "";
    let model = activeRequested && (capability === "image" || capability === "video")
        ? matchWorkbenchModelOption(activeRequested, selectableModelsByCapability(config, handoffCapability)) || ""
        : matchedCurrent;

    if (targetAudioMode) {
        const subOptions = selectableModelsByCapability(config, "audio").filter(
            (id) => getCiyuanAudioMode(modelOptionName(id)) === targetAudioMode,
        );
        const preferred = audioSubSelections[targetAudioMode];
        if (preferred && subOptions.includes(preferred)) {
            model = preferred;
        } else if (model && getCiyuanAudioMode(modelOptionName(model)) === targetAudioMode && subOptions.includes(model)) {
            // keep matchedCurrent when it already belongs to this audio sub-mode
        } else {
            model = subOptions[0] || "";
        }
    }

    const selectModel = (value: string) => {
        if (targetAudioMode) {
            setAudioSubSelections((prev) => ({ ...prev, [targetAudioMode]: value }));
        }
        update(key, value);
        setRequested(null);
        const tabSessionStorage = typeof sessionStorage !== "undefined" ? sessionStorage : undefined;
        const handoffId = search.get("handoff")?.trim() || undefined;
        clearWorkbenchHandoffSession(tabSessionStorage, handoffId);
        if (applied.current || search.has("model") || search.has("prompt") || search.has("handoff")) {
            const cleaned = new URLSearchParams(search);
            for (const param of ["model", "prompt", "handoff"]) cleaned.delete(param);
            setSearch(cleaned, { replace: true });
            applied.current = "";
        }
    };

    return { model, unavailableModel: model || (capability !== "image" && capability !== "video") ? "" : activeRequested, selectModel };
}
