export type EditableNodeLike = {
    readonly nodeType: number;
    readonly nodeName?: string;
    readonly tagName?: string;
    readonly textContent?: string | null;
    readonly childNodes: ArrayLike<EditableNodeLike>;
    readonly dataset?: Record<string, string | undefined>;
};

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

const BLOCK_TAGS = new Set([
    "ADDRESS",
    "ARTICLE",
    "ASIDE",
    "BLOCKQUOTE",
    "DD",
    "DETAILS",
    "DIV",
    "DL",
    "DT",
    "FIELDSET",
    "FIGCAPTION",
    "FIGURE",
    "FOOTER",
    "FORM",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "HEADER",
    "HR",
    "LI",
    "MAIN",
    "NAV",
    "OL",
    "P",
    "PRE",
    "SECTION",
    "TABLE",
    "TBODY",
    "TFOOT",
    "THEAD",
    "TR",
    "UL",
]);

const STRUCTURAL_CONTAINER_TAGS = new Set([
    "DL",
    "OL",
    "TABLE",
    "TBODY",
    "TFOOT",
    "THEAD",
    "TR",
    "UL",
]);

export function normalizePlainText(text: string): string {
    return text.replace(/\r\n?/g, "\n");
}

function getTagName(node: EditableNodeLike): string {
    return (node.tagName || node.nodeName || "").toUpperCase();
}

function isBlockElement(
    node: EditableNodeLike | undefined,
    getChipLabel?: (node: EditableNodeLike) => string | undefined,
): boolean {
    if (!node || node.nodeType !== ELEMENT_NODE) return false;
    if (getChipLabel?.(node)) return false;
    return BLOCK_TAGS.has(getTagName(node));
}

function findNonEmptySibling(
    nodes: ArrayLike<EditableNodeLike>,
    index: number,
    direction: -1 | 1,
): EditableNodeLike | undefined {
    for (let i = index + direction; i >= 0 && i < nodes.length; i += direction) {
        const candidate = nodes[i];
        if (candidate.nodeType === TEXT_NODE && !(candidate.textContent || "").replace(/\uFEFF/g, "")) continue;
        return candidate;
    }
    return undefined;
}

function serializeChildren(
    container: EditableNodeLike,
    getChipLabel?: (node: EditableNodeLike) => string | undefined,
): string {
    const blocks: string[] = [];
    let inlineBuffer = "";
    let inlineActive = false;
    let inlineEndedWithBr = false;

    const flushInline = (trimTrailingSentinelBr: boolean) => {
        if (!inlineActive) return;
        let text = inlineBuffer;
        if (trimTrailingSentinelBr && inlineEndedWithBr && text.endsWith("\n")) {
            text = text.slice(0, -1);
        }
        blocks.push(text);
        inlineBuffer = "";
        inlineActive = false;
        inlineEndedWithBr = false;
    };

    const visit = (
        node: EditableNodeLike,
        parentTag: string,
        siblings?: ArrayLike<EditableNodeLike>,
        index?: number,
    ) => {
        if (node.nodeType === TEXT_NODE) {
            const raw = normalizePlainText((node.textContent || "").replace(/\uFEFF/g, ""));
            if (!raw) return;
            if (STRUCTURAL_CONTAINER_TAGS.has(parentTag) && !raw.trim()) return;
            if (
                siblings &&
                index !== undefined &&
                siblings.length > 1 &&
                /^[ \t]*\n[ \t\n]*$/.test(raw) &&
                isBlockElement(findNonEmptySibling(siblings, index, -1), getChipLabel) &&
                isBlockElement(findNonEmptySibling(siblings, index, 1), getChipLabel)
            ) {
                return;
            }
            inlineBuffer += raw;
            inlineActive = true;
            inlineEndedWithBr = false;
            return;
        }
        if (node.nodeType !== ELEMENT_NODE) return;

        const chipLabel = getChipLabel?.(node);
        if (chipLabel) {
            inlineBuffer += chipLabel;
            inlineActive = true;
            inlineEndedWithBr = false;
            return;
        }

        const tag = getTagName(node);
        if (tag === "BR") {
            inlineBuffer += "\n";
            inlineActive = true;
            inlineEndedWithBr = true;
            return;
        }
        if (tag === "HR") {
            flushInline(true);
            return;
        }
        if (BLOCK_TAGS.has(tag)) {
            flushInline(true);
            blocks.push(serializeChildren(node, getChipLabel));
            return;
        }

        const count = node.childNodes.length;
        for (let i = 0; i < count; i += 1) {
            visit(node.childNodes[i], tag, node.childNodes, i);
        }
    };

    const containerTag = getTagName(container);
    const count = container.childNodes.length;
    for (let i = 0; i < count; i += 1) {
        visit(container.childNodes[i], containerTag, container.childNodes, i);
    }
    flushInline(true);
    return blocks.join("\n");
}

export function serializeContentEditable(
    root: EditableNodeLike,
    getChipLabel?: (node: EditableNodeLike) => string | undefined,
): string {
    return serializeChildren(root, getChipLabel);
}

function ensureSelectionInside(editor: HTMLDivElement): Selection | null {
    editor.focus();
    const selection = window.getSelection();
    if (
        !selection ||
        !selection.rangeCount ||
        !selection.anchorNode ||
        !editor.contains(selection.anchorNode) ||
        (selection.focusNode && !editor.contains(selection.focusNode))
    ) {
        const range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        selection?.removeAllRanges();
        selection?.addRange(range);
    }
    return selection;
}

/** 粘贴只保留纯文本，避免带入来源网页的字号、颜色、段落标签和链接。 */
export function insertPlainTextAtSelection(editor: HTMLDivElement, text: string): void {
    const normalized = normalizePlainText(text);
    if (!normalized) return;
    ensureSelectionInside(editor);
    if (document.execCommand("insertText", false, normalized)) return;
    const active = window.getSelection();
    if (!active?.rangeCount) return;
    const range = active.getRangeAt(0);
    range.deleteContents();
    const textNode = document.createTextNode(normalized);
    range.insertNode(textNode);
    const caret = document.createRange();
    caret.setStartAfter(textNode);
    caret.collapse(true);
    active.removeAllRanges();
    active.addRange(caret);
}

/** 在 contentEditable 光标处插入换行，优先走原生 insertText 保留撤销栈。 */
export function insertNewlineAtSelection(editor: HTMLDivElement): void {
    ensureSelectionInside(editor);
    if (document.execCommand("insertText", false, "\n")) return;
    const active = window.getSelection();
    if (!active?.rangeCount) return;
    const range = active.getRangeAt(0);
    range.deleteContents();
    const br = document.createElement("br");
    range.insertNode(br);
    const hasFollowingVisible = (() => {
        let next = br.nextSibling;
        while (next) {
            if (next.nodeType !== TEXT_NODE || (next.textContent || "").length > 0) return true;
            next = next.nextSibling;
        }
        return false;
    })();
    if (!hasFollowingVisible) {
        const sentinel = document.createElement("br");
        br.after(sentinel);
    }
    const caret = document.createRange();
    caret.setStartAfter(br);
    caret.collapse(true);
    active.removeAllRanges();
    active.addRange(caret);
}

/** 在原生 textarea 光标处插入换行并保持光标位置。 */
export function insertNewlineInTextarea(
    textarea: HTMLTextAreaElement,
    onValueChange: (next: string, caret: number) => void,
): void {
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? start;
    const next = `${textarea.value.slice(0, start)}\n${textarea.value.slice(end)}`;
    const caret = start + 1;
    onValueChange(next, caret);
    requestAnimationFrame(() => {
        textarea.focus();
        textarea.setSelectionRange(caret, caret);
    });
}

/** 末尾以换行结尾时补一个哨兵 <br>，防止 Chrome/Safari 塌陷最后一个空行。 */
export function appendTrailingNewlineSentinel(editor: HTMLElement, value: string): void {
    if (value.endsWith("\n")) {
        editor.appendChild(document.createElement("br"));
    }
}
