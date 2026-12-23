import assert from "node:assert/strict";
import test from "node:test";

import { normalizePlainText, serializeContentEditable, type EditableNodeLike } from "../../src/lib/content-editable-prompt.ts";
import { isNewlineShortcutKey, isPlainEnterKey } from "../../src/lib/keyboard-event.ts";

function text(value: string): EditableNodeLike {
    return {
        nodeType: 3,
        textContent: value,
        childNodes: [],
    };
}

function el(
    tagName: string,
    children: EditableNodeLike[] = [],
    dataset?: Record<string, string | undefined>,
): EditableNodeLike {
    return {
        nodeType: 1,
        tagName: tagName.toUpperCase(),
        nodeName: tagName.toUpperCase(),
        childNodes: children,
        dataset,
    };
}

test("用户截图场景：标题与段落块级标签保留换行不再粘连", () => {
    const root = el("div", [
        el("h3", [text("角色设定板布局")]),
        el("p", [text("正面全身、侧面全身、背面全身和表情特写为主视觉大区域。")]),
        el("h3", [text("高质量建模提示词")]),
        el("p", [text("25 岁东方女性，柔和鹅蛋脸。")]),
        el("h3", [text("负面提示词")]),
        el("p", [text("三视图比例不一致，人物大小不一。")]),
    ]);
    assert.equal(
        serializeContentEditable(root),
        [
            "角色设定板布局",
            "正面全身、侧面全身、背面全身和表情特写为主视觉大区域。",
            "高质量建模提示词",
            "25 岁东方女性，柔和鹅蛋脸。",
            "负面提示词",
            "三视图比例不一致，人物大小不一。",
        ].join("\n"),
    );
});

test("Chrome/Safari 按回车新建行与空行", () => {
    assert.equal(
        serializeContentEditable(el("div", [text("第一段"), el("div", [el("br")])])),
        "第一段\n",
    );
    assert.equal(
        serializeContentEditable(el("div", [text("第一段"), el("div", [el("br")]), el("div", [text("第二段")])])),
        "第一段\n\n第二段",
    );
    assert.equal(
        serializeContentEditable(el("div", [el("div", [text("第一段")]), el("div", [text("第二段")])])),
        "第一段\n第二段",
    );
});

test("全删清空后的哨兵 <br>", () => {
    assert.equal(serializeContentEditable(el("div", [el("br")])), "");
    assert.equal(serializeContentEditable(el("div", [el("div", [el("br")])])), "");
    assert.equal(serializeContentEditable(el("div", [el("div", [el("br")]), el("div", [el("br")])])), "\n");
});

test("Shift+Enter 与混排 <br> 场景", () => {
    assert.equal(serializeContentEditable(el("div", [text("a"), el("br"), el("br")])), "a\n");
    assert.equal(serializeContentEditable(el("div", [text("a"), el("br"), text("b")])), "a\nb");
    assert.equal(serializeContentEditable(el("div", [text("a"), el("br"), el("br"), text("b")])), "a\n\nb");
    assert.equal(
        serializeContentEditable(el("div", [el("div", [text("a"), el("br")]), el("div", [text("b"), el("br")])])),
        "a\nb",
    );
    assert.equal(serializeContentEditable(el("div", [text("a"), el("br"), el("div", [text("b")])])), "a\nb");
});

test("嵌套列表与多层块级容器", () => {
    const listRoot = el("div", [
        el("ul", [
            text("\n  "),
            el("li", [text("一")]),
            text("\n  "),
            el("li", [text("二")]),
            text("\n"),
        ]),
    ]);
    assert.equal(serializeContentEditable(listRoot), "一\n二");

    const nestedDivs = el("div", [
        el("div", [el("div", [text("A")]), el("div", [text("B")])]),
        el("div", [text("C")]),
    ]);
    assert.equal(serializeContentEditable(nestedDivs), "A\nB\nC");
});

test("行内 @ 引用芯片与段落混排（画布与创作页）", () => {
    const canvasRoot = el("div", [
        text("第一段 "),
        el("button", [text("预览")], { refLabel: "@图1" }),
        el("div", [
            text("第二段 "),
            el("button", [text("预览")], { refLabel: "@图2" }),
        ]),
    ]);
    assert.equal(
        serializeContentEditable(canvasRoot, (node) => node.dataset?.refLabel),
        "第一段 @图1\n第二段 @图2",
    );

    const createRoot = el("div", [
        text("参考 "),
        el("span", [text("图1")], { mention: "@图1" }),
        el("p", [text("保持服装不变")]),
    ]);
    assert.equal(
        serializeContentEditable(createRoot, (node) => node.dataset?.mention),
        "参考 @图1\n保持服装不变",
    );
});

test("纯文本重建保留换行并清理 CRLF 与 BOM", () => {
    assert.equal(normalizePlainText("a\r\nb\rc\n"), "a\nb\nc\n");
    assert.equal(
        serializeContentEditable(el("div", [text("\uFEFF第一行\r\n第二行\r第三行\n")])),
        "第一行\n第二行\n第三行\n",
    );
});

test("跨块间 HTML 缩进空白不产生多余空行", () => {
    const htmlDivs = el("div", [
        el("p", [text("第一段")]),
        text("\n  "),
        el("p", [text("第二段")]),
    ]);
    assert.equal(serializeContentEditable(htmlDivs), "第一段\n第二段");
});

test("末尾换行带哨兵 <br> 往返不吞换行", () => {
    assert.equal(
        serializeContentEditable(el("div", [text("第一段\n"), el("br")])),
        "第一段\n",
    );
    assert.equal(
        serializeContentEditable(el("div", [text("第一段\n"), el("br"), el("br")])),
        "第一段\n\n",
    );
});

test("快捷键判断：Enter 发送、Shift/Ctrl/Meta+Enter 换行、Alt+Enter 与 IME 不误提交", () => {
    assert.equal(isPlainEnterKey({ key: "Enter" }), true);
    assert.equal(isPlainEnterKey({ key: "Enter", shiftKey: true }), false);
    assert.equal(isPlainEnterKey({ key: "Enter", ctrlKey: true }), false);
    assert.equal(isPlainEnterKey({ key: "Enter", metaKey: true }), false);
    assert.equal(isPlainEnterKey({ key: "Enter", altKey: true }), false);
    assert.equal(isPlainEnterKey({ key: "Enter", isComposing: true }), false);

    assert.equal(isNewlineShortcutKey({ key: "Enter" }), false);
    assert.equal(isNewlineShortcutKey({ key: "Enter", ctrlKey: true }), true);
    assert.equal(isNewlineShortcutKey({ key: "Enter", metaKey: true }), true);
    assert.equal(isNewlineShortcutKey({ key: "Enter", ctrlKey: true, isComposing: true }), false);
});
