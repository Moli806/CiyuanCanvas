import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { resolveLibraryPrompt } from "@workbench/ciyuan/prompt-library";
import type { Prompt } from "@workbench/services/api/prompts";

export function PromptSourceError({ item, retry }: { item: Prompt; retry: () => void }) {
    const url = item.entryUrl || item.githubUrl;
    return (
        <div role="alert" className="my-3 flex flex-wrap items-center gap-2 text-sm text-stone-500 dark:text-stone-400">
            <span>正文暂时无法获取，请重试或前往来源查看。</span>
            <Button type="button" size="xs" variant="outline" onClick={retry}>重试</Button>
            {url?.startsWith("https://") ? (
                <a href={url} target="_blank" rel="noopener noreferrer" className="underline">原文出处</a>
            ) : null}
        </div>
    );
}

type PromptAction = { item: Prompt; apply: (resolved: Prompt) => void | Promise<void>; failed: boolean };

export function usePromptAction(enabled = true) {
    const [action, setAction] = useState<PromptAction | null>(null);
    const version = useRef(0);
    useEffect(() => {
        if (!enabled) setAction(null);
        return () => { version.current++; };
    }, [enabled]);

    async function run(item: Prompt, apply: PromptAction["apply"]) {
        const current = ++version.current;
        if (item.prompt) {
            setAction(null);
            await apply(item);
            return;
        }
        setAction({ item, apply, failed: false });
        try {
            const resolved = await resolveLibraryPrompt(item);
            if (current !== version.current) return;
            setAction(null);
            await apply(resolved);
        } catch {
            if (current === version.current) setAction({ item, apply, failed: true });
        }
    }

    const feedback = !action ? null : action.failed
        ? <PromptSourceError item={action.item} retry={() => void run(action.item, action.apply)} />
        : <div role="status" className="my-3 flex items-center gap-2 text-sm text-stone-500 dark:text-stone-400"><LoaderCircle className="size-4 animate-spin" />{action.item.title}</div>;

    return { run, feedback };
}
