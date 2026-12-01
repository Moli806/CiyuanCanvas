import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { modelCapabilityOf, selectableModelsByCapability, useConfigStore } from "@workbench/stores/use-config-store";
import { clearWorkbenchHandoffSession, matchWorkbenchModelOption, resolveWorkbenchHandoff } from "./workbench-handoff";

export function useWorkbenchModel(capability: "image" | "video" | "audio" | "agent", onPrompt: (prompt: string) => void) {
    const [search, setSearch] = useSearchParams();
    const applied = useRef("");
    const [requested, setRequested] = useState("");
    const config = useConfigStore((state) => state.config);
    const update = useConfigStore((state) => state.updateConfig);
    const handoffCapability = capability === "video" ? "video" : "image";
    const key = capability === "image" ? "imageModel" : capability === "video" ? "videoModel" : capability === "audio" ? "audioModel" : "textModel";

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
        setRequested(handoff.model);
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

    const rawCapability = capability === "agent" ? "text" : capability;
    const current = config[key];
    const matchedCurrent = current && modelCapabilityOf(config, current) === rawCapability ? current : "";
    const model = requested && (capability === "image" || capability === "video")
        ? matchWorkbenchModelOption(requested, selectableModelsByCapability(config, handoffCapability)) || ""
        : matchedCurrent;

    const selectModel = (value: string) => {
        update(key, value);
        setRequested("");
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

    return { model, unavailableModel: model || (capability !== "image" && capability !== "video") ? "" : requested, selectModel };
}
