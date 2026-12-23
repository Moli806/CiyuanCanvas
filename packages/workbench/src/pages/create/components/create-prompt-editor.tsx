import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { Maximize2, X } from "lucide-react";
import { Dialog } from "radix-ui";

import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { appendTrailingNewlineSentinel, insertNewlineAtSelection, insertPlainTextAtSelection, serializeContentEditable } from "@workbench/lib/content-editable-prompt";
import { imageReferenceLabel } from "@workbench/lib/image-reference-prompt";
import { isImeComposing, isNewlineShortcutKey, isPlainEnterKey } from "@workbench/lib/keyboard-event";
import { loadImagePreview, previewUrlFor } from "@workbench/services/image-storage";
import type { ReferenceImage } from "@workbench/types/image";

type MentionState = { range: Range; query: string };

export function CreationPromptEditor({ value, references, placeholder, onChange, onSubmit, dialog = false }: {
    value: string;
    references: ReferenceImage[];
    placeholder: string;
    onChange: (value: string) => void;
    onSubmit: () => void;
    dialog?: boolean;
}) {
    const editorRef = useRef<HTMLDivElement>(null);
    const composing = useRef(false);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const lastEmittedRef = useRef<string | null>(null);
    const [mention, setMention] = useState<MentionState | null>(null);
    const [activeIndex, setActiveIndex] = useState(0);
    const [expanded, setExpanded] = useState(false);
    const images = useMemo(() => references.filter((item) => item.type.startsWith("image/")), [references]);
    const options = mention
        ? images.map((item, index) => ({ item, label: imageReferenceLabel(index) }))
            .filter(({ item, label }) => !mention.query || item.name.toLowerCase().includes(mention.query.toLowerCase()) || label.includes(mention.query))
        : [];

    const emitValue = useCallback((next: string) => {
        if (next === lastEmittedRef.current) return;
        lastEmittedRef.current = next;
        onChangeRef.current(next);
    }, []);

    useEffect(() => {
        for (const item of images) if (item.storageKey) void loadImagePreview(item.storageKey);
    }, [images]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        // 弹层打开时由弹层内的编辑器负责显示和同步，避免背景编辑器反向覆盖。
        if (expanded && !dialog) return;
        if (editor.contains(document.activeElement) && value === lastEmittedRef.current) return;
        renderPromptContent(editor, value, images);
        lastEmittedRef.current = value;
    }, [value, expanded, dialog, images]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!dialog || !editor) return;
        editor.focus();
        if (editor.childNodes.length) {
            const range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
        }
    }, [dialog]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor || (expanded && !dialog)) return;
        const labels = new Map(images.map((item, index) => [item.id, `@${imageReferenceLabel(index)}`]));
        let changed = false;
        editor.querySelectorAll<HTMLElement>("[data-reference-id]").forEach((node) => {
            const label = labels.get(node.dataset.referenceId || "");
            if (!label) {
                node.remove();
                changed = true;
            } else if (node.dataset.mention !== label) {
                node.dataset.mention = label;
                changed = true;
            }
        });
        if (changed) emitValue(readPrompt(editor));
    }, [images, expanded, dialog, emitValue]);

    const updateMention = () => {
        const selection = window.getSelection();
        const node = selection?.anchorNode;
        const offset = selection?.anchorOffset || 0;
        if (!selection?.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE || !editorRef.current?.contains(node)) {
            setMention(null);
            return;
        }
        const match = /@([^\s@]*)$/.exec(node.textContent?.slice(0, offset) || "");
        if (!match || !images.length) {
            setMention(null);
            return;
        }
        const range = document.createRange();
        range.setStart(node, offset - match[0].length);
        range.setEnd(node, offset);
        setMention({ range, query: match[1] });
        setActiveIndex(0);
    };

    const selectMention = (item: ReferenceImage, label: string) => {
        if (!mention || !editorRef.current) return;
        const token = createMentionChip(item, `@${label}`);
        const trailingSpace = document.createTextNode("\u00A0");
        mention.range.deleteContents();
        mention.range.insertNode(trailingSpace);
        mention.range.insertNode(token);
        const caret = document.createRange();
        caret.setStartAfter(trailingSpace);
        caret.collapse(true);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(caret);
        setMention(null);
        editorRef.current.focus();
        emitValue(readPrompt(editorRef.current));
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (composing.current || isImeComposing(event)) return;
        if (mention && options.length) {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((value) => (value + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
                return;
            }
            if (event.key === "Enter") {
                event.preventDefault();
                const option = options[activeIndex];
                if (option) selectMention(option.item, option.label);
                return;
            }
            if (event.key === "Escape") {
                event.preventDefault();
                setMention(null);
                return;
            }
        }
        if (isNewlineShortcutKey(event)) {
            event.preventDefault();
            insertNewlineAtSelection(event.currentTarget);
            emitValue(readPrompt(event.currentTarget));
            updateMention();
            return;
        }
        if (isPlainEnterKey(event) && !dialog) {
            event.preventDefault();
            onSubmit();
        }
    };

    return (
        <div className="relative">
            {mention && options.length ? (
                <div className="absolute bottom-full left-0 mb-2 max-h-52 w-72 overflow-y-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg">
                    {options.map(({ item, label }, index) => (
                        <button
                            key={item.id}
                            type="button"
                            className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground data-[active=true]:bg-accent data-[active=true]:text-accent-foreground"
                            data-active={index === activeIndex || undefined}
                            onMouseDown={(event) => {
                                event.preventDefault();
                                selectMention(item, label);
                            }}
                        >
                            {item.dataUrl || previewUrlFor(item.storageKey) ? <img src={item.dataUrl || previewUrlFor(item.storageKey)} alt="" className="size-9 rounded-md bg-muted object-cover" /> : null}
                            <span className="min-w-0">
                                <span className="block font-medium">@{label}</span>
                                <span className="block truncate text-xs text-muted-foreground">{item.name}</span>
                            </span>
                        </button>
                    ))}
                </div>
            ) : null}
            <div
                ref={editorRef}
                role="textbox"
                aria-multiline="true"
                contentEditable
                suppressContentEditableWarning
                data-placeholder={placeholder}
                className={cn(
                    "whitespace-pre-wrap overflow-y-auto text-base leading-6 outline-none empty:before:pointer-events-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]",
                    dialog ? "h-[52dvh] min-h-64 rounded-xl border p-4" : "max-h-48 min-h-24 rounded-lg py-1 pr-10",
                )}
                onInput={(event) => {
                    if (composing.current) return;
                    emitValue(readPrompt(event.currentTarget));
                    updateMention();
                }}
                onCompositionStart={() => { composing.current = true; }}
                onCompositionEnd={(event) => {
                    composing.current = false;
                    emitValue(readPrompt(event.currentTarget));
                    updateMention();
                }}
                onClick={updateMention}
                onKeyUp={updateMention}
                onKeyDown={handleKeyDown}
                onPaste={(event: ClipboardEvent<HTMLDivElement>) => {
                    const data = event.clipboardData;
                    if (!data) return;
                    // 图片交给外层 useReferencePaste，不把 Mac 访达复制图片附带的文件名贴进提示词。
                    if (Array.from(data.files).some((file) => file.type.startsWith("image/"))) {
                        event.preventDefault();
                        return;
                    }
                    event.preventDefault();
                    const text = data.getData("text/plain");
                    if (!text) return;
                    event.stopPropagation();
                    insertPlainTextAtSelection(event.currentTarget, text);
                    emitValue(readPrompt(event.currentTarget));
                    updateMention();
                }}
                onDrop={(event: DragEvent<HTMLDivElement>) => {
                    if (event.dataTransfer.files.length) return;
                    const text = event.dataTransfer.getData("text/plain");
                    if (!text) return;
                    event.preventDefault();
                    event.stopPropagation();
                    insertPlainTextAtSelection(event.currentTarget, text);
                    emitValue(readPrompt(event.currentTarget));
                    updateMention();
                }}
            />
            {dialog ? null : <>
                <Button type="button" variant="ghost" size="icon-xs" className="absolute right-0 top-1 rounded-full text-muted-foreground" onClick={() => setExpanded(true)} aria-label="放大编辑" title="放大编辑">
                    <Maximize2 className="size-4" />
                </Button>
                <Dialog.Root open={expanded} onOpenChange={setExpanded}>
                    <Dialog.Portal>
                        <Dialog.Overlay className="fixed inset-0 z-[1100] bg-black/45 duration-200 ease-out motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0" />
                        <Dialog.Content className="fixed left-1/2 top-1/2 z-[1100] w-[min(760px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border bg-card p-5 shadow-2xl duration-200 ease-out motion-safe:data-[state=open]:animate-in motion-safe:data-[state=open]:fade-in-0 motion-safe:data-[state=open]:zoom-in-95 motion-safe:data-[state=closed]:animate-out motion-safe:data-[state=closed]:fade-out-0 motion-safe:data-[state=closed]:zoom-out-95" onOpenAutoFocus={(event) => event.preventDefault()}>
                            <div className="flex items-center justify-between gap-2">
                                <Dialog.Title className="text-base font-semibold">编辑提示词</Dialog.Title>
                                <Dialog.Close asChild>
                                    <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭"><X className="size-4" /></Button>
                                </Dialog.Close>
                            </div>
                            <Dialog.Description className="sr-only">在更大的输入框中编辑提示词，支持输入 @ 引用参考图。</Dialog.Description>
                            <div className="mt-3">
                                <CreationPromptEditor
                                    dialog
                                    value={value}
                                    references={references}
                                    placeholder={placeholder}
                                    onChange={onChange}
                                    onSubmit={onSubmit}
                                />
                                <p className="mt-2 text-xs text-muted-foreground">
                                    按 Enter 可直接换行分段，编辑完成后关闭弹窗点击发送按钮生成；主输入框支持 Shift+Enter / Ctrl+Enter 换行。
                                </p>
                            </div>
                        </Dialog.Content>
                    </Dialog.Portal>
                </Dialog.Root>
            </>}
        </div>
    );
}

function createMentionChip(item: ReferenceImage, mentionLabel: string): HTMLSpanElement {
    const label = mentionLabel.replace(/^@/, "");
    const token = document.createElement("span");
    token.contentEditable = "false";
    token.dataset.referenceId = item.id;
    token.dataset.mention = mentionLabel;
    token.className = "mx-1 inline-flex size-5 items-center overflow-hidden rounded-sm border bg-muted align-[-0.2em] text-[10px]";
    token.title = `${mentionLabel} · ${item.name}`;
    const source = item.dataUrl || previewUrlFor(item.storageKey);
    if (source) {
        const image = document.createElement("img");
        image.src = source;
        image.alt = label;
        image.className = "size-full object-cover";
        token.appendChild(image);
    } else token.textContent = label;
    return token;
}

function renderPromptContent(editor: HTMLElement, value: string, images: ReferenceImage[]) {
    editor.replaceChildren();
    if (!value) return;
    const byLabel = new Map<string, ReferenceImage>();
    images.forEach((item, index) => {
        byLabel.set(`@${imageReferenceLabel(index)}`, item);
    });
    const labels = Array.from(byLabel.keys()).sort((a, b) => b.length - a.length);
    if (!labels.length) {
        editor.appendChild(document.createTextNode(value));
        appendTrailingNewlineSentinel(editor, value);
        return;
    }
    const pattern = new RegExp(`(${labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
    let lastIndex = 0;
    for (const match of value.matchAll(pattern)) {
        if (match.index === undefined) continue;
        if (match.index > lastIndex) {
            editor.appendChild(document.createTextNode(value.slice(lastIndex, match.index)));
        }
        const matched = match[0];
        const image = byLabel.get(matched);
        editor.appendChild(image ? createMentionChip(image, matched) : document.createTextNode(matched));
        lastIndex = match.index + matched.length;
    }
    if (lastIndex < value.length) {
        editor.appendChild(document.createTextNode(value.slice(lastIndex)));
    }
    appendTrailingNewlineSentinel(editor, value);
}

function readPrompt(editor: HTMLElement): string {
    return serializeContentEditable(editor, (node) => node.dataset?.mention);
}
