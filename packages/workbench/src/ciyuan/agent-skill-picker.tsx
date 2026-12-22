import { useState } from "react";
import { Check, ChevronDown, Clapperboard, Film, ShoppingBag, Sparkles, Stethoscope } from "lucide-react";
import { Badge } from "@infinite-canvas/plugin-sdk/ui/badge";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@infinite-canvas/plugin-sdk/ui/popover";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import {
    CIYUAN_AGENT_SKILLS,
    getAgentSkill,
    type AgentSkillId,
    type AgentSkillSurface,
} from "./agent-skills";

function SkillIcon({ id, className }: { id: AgentSkillId | null; className?: string }) {
    if (id === "drama-director") return <Clapperboard className={className} />;
    if (id === "ecommerce-drama") return <ShoppingBag className={className} />;
    if (id === "script-doctor") return <Stethoscope className={className} />;
    if (id === "storyboard-video-expert") return <Film className={className} />;
    return <Sparkles className={className} />;
}

export function CiyuanAgentSkillPicker({
    surface,
    value,
    onChange,
    disabled,
    className,
}: {
    surface: AgentSkillSurface;
    value: AgentSkillId | null;
    onChange: (skillId: AgentSkillId | null) => void;
    disabled?: boolean;
    className?: string;
}) {
    const [open, setOpen] = useState(false);
    const activeSkill = getAgentSkill(value);
    const isCanvas = surface === "canvas";

    const selectSkill = (next: AgentSkillId | null) => {
        onChange(next);
        setOpen(false);
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                {isCanvas ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled}
                        aria-label={activeSkill ? `当前技能：${activeSkill.name}` : "选择 Agent 技能"}
                        title={activeSkill ? `${activeSkill.name}：${activeSkill.description}` : "选择专业创作技能"}
                        className={cn(
                            "agent-panel-action h-7 shrink-0 gap-1 rounded-lg px-2 text-xs font-normal",
                            activeSkill && "border border-primary/35 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary",
                            className,
                        )}
                    >
                        <SkillIcon id={activeSkill?.id ?? null} className="size-3.5 shrink-0" />
                        <span className="max-w-[84px] truncate">{activeSkill ? activeSkill.shortLabel : "技能"}</span>
                        <ChevronDown className="size-3 shrink-0 opacity-60" />
                    </Button>
                ) : (
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={disabled}
                        aria-label={activeSkill ? `当前技能：${activeSkill.name}` : "选择 Agent 技能"}
                        title={activeSkill ? `${activeSkill.name}：${activeSkill.description}` : "选择专业创作技能"}
                        className={cn(
                            "h-8 shrink-0 gap-1.5 rounded-lg px-2.5 text-xs font-normal sm:text-sm",
                            activeSkill && "border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary",
                            className,
                        )}
                    >
                        <SkillIcon id={activeSkill?.id ?? null} className="size-3.5 shrink-0" />
                        <span className="max-w-[88px] truncate">{activeSkill ? activeSkill.shortLabel : "技能"}</span>
                        <ChevronDown className="size-3.5 shrink-0 opacity-60" />
                    </Button>
                )}
            </PopoverTrigger>
            <PopoverContent
                side="top"
                align="start"
                sideOffset={6}
                collisionPadding={12}
                data-canvas-shortcuts-ignore
                aria-label="Agent 技能"
                className={cn(
                    "w-[min(320px,calc(100vw-24px))] space-y-2 p-2.5",
                    isCanvas && "agent-settings-card workbench-dialog",
                )}
            >
                <div className="px-1.5 pt-0.5">
                    <div className="text-xs font-semibold text-foreground">Agent 技能</div>
                    <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                        切换后仅注入所选技能的方法论，按需使用更省 Token
                    </p>
                </div>
                <div className="space-y-1">
                    <button
                        type="button"
                        onClick={() => selectSkill(null)}
                        className={cn(
                            "flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent/70",
                            !activeSkill && "bg-accent/80",
                        )}
                    >
                        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                            <Sparkles className="size-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                                通用助手（默认）
                            </span>
                            <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                                不附加专项流程，自由对话与调用生图、视频、音频和画布工具
                            </span>
                        </span>
                        {!activeSkill ? <Check className="mt-1 size-3.5 shrink-0 text-primary" /> : null}
                    </button>

                    {CIYUAN_AGENT_SKILLS.map((skill) => {
                        const selected = activeSkill?.id === skill.id;
                        return (
                            <button
                                key={skill.id}
                                type="button"
                                onClick={() => selectSkill(skill.id)}
                                className={cn(
                                    "flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent/70",
                                    selected && "bg-primary/10",
                                )}
                            >
                                <span
                                    className={cn(
                                        "mt-0.5 grid size-7 shrink-0 place-items-center rounded-md",
                                        selected ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                                    )}
                                >
                                    <SkillIcon id={skill.id} className="size-3.5" />
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="flex items-center gap-1.5">
                                        <span className="truncate text-xs font-medium text-foreground">{skill.name}</span>
                                        <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                                            {skill.badge}
                                        </Badge>
                                    </span>
                                    <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                                        {skill.description}
                                    </span>
                                </span>
                                {selected ? <Check className="mt-1 size-3.5 shrink-0 text-primary" /> : null}
                            </button>
                        );
                    })}
                </div>
            </PopoverContent>
        </Popover>
    );
}
