const state = {
  currentId: null,
  searchTimer: null,
  titleCheckTimer: null,
  records: [],
  categories: [],
  activeEditor: null,
  editorSelections: new WeakMap(),
  editorHistories: new WeakMap(),
  isComposing: false,
  recordsRequestId: 0,
  openRequestId: 0,
  titleRequestId: 0,
  saveInProgress: false,
  deleteInProgress: false,
  isDirty: false,
};

const $ = (selector) => document.querySelector(selector);

const elements = {
  searchInput: $("#searchInput"),
  categoryFilter: $("#categoryFilter"),
  tagFilter: $("#tagFilter"),
  recordList: $("#recordList"),
  newButton: $("#newButton"),
  saveButton: $("#saveButton"),
  deleteButton: $("#deleteButton"),
  editorTitle: $("#editorTitle"),
  titleInput: $("#titleInput"),
  titleHint: $("#titleHint"),
  categoryInput: $("#categoryInput"),
  categoryDatalist: $("#categorySuggestions"),
  tagsInput: $("#tagsInput"),
  questionEditor: $("#questionEditor"),
  answerEditor: $("#answerEditor"),
  focusToolbar: $("#focusToolbar"),
  toast: $("#toast"),
};

const ALLOWED_TAGS = new Set([
  "a", "blockquote", "br", "code", "em", "h2", "h3", "li", "ol", "p", "pre", "strong", "u", "ul",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td",
]);
const BLOCK_TAGS = new Set(["blockquote", "h2", "h3", "li", "ol", "p", "pre", "ul", "table", "thead", "tbody", "tfoot", "tr"]);
const TABLE_CELL_TAGS = new Set(["td", "th"]);
const INDENTABLE_TAGS = new Set(["p", "h2", "h3", "li", "pre", "table"]);
const DANGEROUS_TAGS = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "meta", "link"]);
const MAX_HISTORY_STEPS = 200;
const MAX_INDENT_LEVEL = 6;

const FOCUS_TOOLBAR_BUTTONS = [
  { command: "bold", html: "<b>B</b>", label: "加粗" },
  { command: "insertUnorderedList", text: "列表" },
  { command: "insertOrderedList", text: "编号" },
  { command: "indent", text: "缩进+" },
  { command: "outdent", text: "缩进-" },
  { block: "h2", text: "标题" },
  { command: "inlineCode", text: "行内代码" },
  { command: "codeBlock", text: "代码块" },
  { command: "createLink", text: "链接" },
  { command: "insertTable", text: "表格" },
  { command: "clearFormat", text: "清格式" },
];

const TAG_MAP = new Map([
  ["b", "strong"],
  ["i", "em"],
  ["h1", "h2"],
  ["h4", "h3"],
  ["h5", "h3"],
  ["h6", "h3"],
  ["div", "p"],
  ["section", "p"],
  ["article", "p"],
  ["main", "p"],
  ["header", "p"],
  ["footer", "p"],
]);

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => elements.toast.classList.remove("show"), 1900);
}

function markDirty() {
  state.isDirty = true;
}

function markClean() {
  state.isDirty = false;
}

function confirmDiscardChanges() {
  if (state.saveInProgress) {
    showToast("正在保存，请等待本次保存完成");
    return false;
  }
  if (!state.isDirty) return true;
  return window.confirm("当前内容尚未保存，继续操作会丢失这些修改。是否继续？");
}

function setSaveBusy(busy) {
  state.saveInProgress = Boolean(busy);
  elements.saveButton.disabled = state.saveInProgress;
}

function setDeleteBusy(busy) {
  state.deleteInProgress = Boolean(busy);
  elements.deleteButton.disabled = state.deleteInProgress || !state.currentId;
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttribute(text) {
  return escapeHtml(text).replace(/`/g, "&#96;");
}

function normalizeTagsInput(value) {
  return String(value || "").split(/[，,\s]+/).map(item => item.trim()).filter(Boolean);
}

function normalizeTitleKey(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("zh-CN");
}

function isSafeUrl(url) {
  const value = String(url || "").trim();
  if (!value) return false;
  return /^(https?:|mailto:|\/|#)/i.test(value) && !/^\s*javascript:/i.test(value);
}

function normalizeNewlines(text) {
  return String(text || "").replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n");
}

function trimOuterBlankLines(text) {
  return normalizeNewlines(text).replace(/^\n+/, "").replace(/\n+$/, "");
}

function htmlFromPlainText(text) {
  const normalized = normalizeNewlines(text).trim();
  if (!normalized) return "";
  return normalized
    .split(/\n+/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => `<p>${escapeHtml(line)}</p>`)
    .join("");
}

function isEditorUi(node) {
  return Boolean(node?.nodeType === Node.ELEMENT_NODE && node.getAttribute("data-editor-ui") === "true");
}

function appendTextWithBreaks(node, parts) {
  if (isEditorUi(node)) return;
  if (node.nodeType === Node.TEXT_NODE) {
    parts.push(node.textContent || "");
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;

  const tag = node.tagName.toLowerCase();
  if (tag === "br") {
    parts.push("\n");
    return;
  }
  if (tag === "tr") {
    const cells = Array.from(node.children).filter(child => ["td", "th"].includes(child.tagName.toLowerCase()));
    cells.forEach((cell, index) => {
      if (index) parts.push("\t");
      appendTextWithBreaks(cell, parts);
    });
    parts.push("\n");
    return;
  }

  Array.from(node.childNodes).forEach(child => appendTextWithBreaks(child, parts));

  if (["p", "h2", "h3", "li", "blockquote", "pre", "table", "ul", "ol"].includes(tag)) {
    const last = parts[parts.length - 1] || "";
    if (!last.endsWith("\n")) parts.push("\n");
  }
}

function extractPlainText(node) {
  const parts = [];
  appendTextWithBreaks(node, parts);
  return normalizeNewlines(parts.join(""))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractCodeText(node, options = {}) {
  const parts = [];
  appendTextWithBreaks(node, parts);
  const text = trimOuterBlankLines(parts.join("")).replace(/\n{3,}/g, "\n\n");
  return text || (options.placeholder ? "// 在这里输入代码" : "");
}

function appendCleanChildren(source, target) {
  source.childNodes.forEach((child) => {
    const cleaned = cleanNode(child);
    if (cleaned) target.appendChild(cleaned);
  });
}

function copyPositiveIntAttribute(source, target, name, max) {
  const raw = source.getAttribute(name);
  if (!raw) return;
  const value = Number.parseInt(raw, 10);
  if (Number.isInteger(value) && value > 1 && value <= max) {
    target.setAttribute(name, String(value));
  }
}

function copyIndentAttribute(source, target) {
  const indent = Number.parseInt(source.getAttribute("data-indent") || "0", 10);
  if (Number.isInteger(indent) && indent > 0) {
    target.setAttribute("data-indent", String(Math.min(indent, MAX_INDENT_LEVEL)));
  }
}

function cleanNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    return document.createTextNode(node.textContent.replace(/\u00a0/g, " "));
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  if (isEditorUi(node)) return document.createDocumentFragment();

  const rawTag = node.tagName.toLowerCase();
  if (DANGEROUS_TAGS.has(rawTag)) return document.createDocumentFragment();

  const tag = TAG_MAP.get(rawTag) || rawTag;

  if (rawTag === "span" || rawTag === "font" || rawTag === "center") {
    const fragment = document.createDocumentFragment();
    appendCleanChildren(node, fragment);
    return fragment;
  }

  if (!ALLOWED_TAGS.has(tag)) {
    const fragment = document.createDocumentFragment();
    appendCleanChildren(node, fragment);
    return fragment;
  }

  if (tag === "pre") {
    const text = extractCodeText(node);
    if (!text.trim()) return document.createDocumentFragment();
    const pre = document.createElement("pre");
    copyIndentAttribute(node, pre);
    const code = document.createElement("code");
    code.textContent = text;
    pre.appendChild(code);
    return pre;
  }

  if (tag === "code") {
    const code = document.createElement("code");
    code.textContent = normalizeNewlines(node.textContent || "").replace(/\n+/g, " ").trim() || "代码";
    return code;
  }

  const element = document.createElement(tag);

  if (tag === "a") {
    const href = node.getAttribute("href") || "";
    if (isSafeUrl(href)) {
      element.setAttribute("href", href.trim());
      element.setAttribute("target", "_blank");
      element.setAttribute("rel", "noopener noreferrer");
    }
  }

  if (TABLE_CELL_TAGS.has(tag)) {
    copyPositiveIntAttribute(node, element, "colspan", 20);
    copyPositiveIntAttribute(node, element, "rowspan", 50);
  }

  if (INDENTABLE_TAGS.has(tag)) copyIndentAttribute(node, element);

  appendCleanChildren(node, element);

  if (tag === "table" && !element.querySelector("td,th")) return document.createDocumentFragment();
  if (tag === "tr" && !element.querySelector("td,th")) return document.createDocumentFragment();
  if (BLOCK_TAGS.has(tag) && !TABLE_CELL_TAGS.has(tag) && !element.textContent.trim() && !element.querySelector("br,td,th")) {
    return document.createDocumentFragment();
  }

  return element;
}

function sanitizeRichHtml(inputHtml) {
  const raw = String(inputHtml || "").trim();
  if (!raw || raw === "<br>" || raw === "<p><br></p>") return "";

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<body>${raw}</body>`, "text/html");
  const output = document.createElement("div");
  appendCleanChildren(doc.body, output);

  repairContainer(output);

  let html = output.innerHTML
    .replace(/<p>\s*<\/p>/gi, "")
    .replace(/(?:<br>\s*){3,}/gi, "<br><br>")
    .trim();

  if (!html || html === "<br>") return "";
  return html;
}

function removeEditorUi(editor) {
  editor.querySelectorAll('[data-editor-ui="true"]').forEach(node => node.remove());
}


function isCodeExitLine(node) {
  return Boolean(node?.nodeType === Node.ELEMENT_NODE && node.matches('p[data-code-exit="true"]'));
}

function markCodeExitLine(p) {
  p.setAttribute("data-code-exit", "true");
  return p;
}

function makeCodeExitLine() {
  const p = document.createElement("p");
  markCodeExitLine(p);
  p.appendChild(document.createElement("br"));
  return p;
}

function isMeaningfulRootNode(node) {
  if (!node || isEditorUi(node)) return false;
  if (node.nodeType === Node.TEXT_NODE) return Boolean(node.textContent.trim());
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  if (node.tagName === "BR") return false;
  if (isCodeExitLine(node)) return false;
  return Boolean(node.textContent.trim() || node.querySelector?.("br,td,th,table,pre,ul,ol"));
}

function nextMeaningfulSibling(node) {
  let cursor = node?.nextSibling || null;
  while (cursor) {
    if (isMeaningfulRootNode(cursor)) return cursor;
    cursor = cursor.nextSibling;
  }
  return null;
}

function ensureCodeExitLineAfterPre(editor, pre) {
  if (!editor || !pre || !editor.contains(pre) || pre.tagName !== "PRE") return null;
  let next = pre.nextSibling;
  while (next && isEditorUi(next)) next = next.nextSibling;
  if (isCodeExitLine(next)) return next;
  if (nextMeaningfulSibling(pre)) return null;
  const exitLine = makeCodeExitLine();
  pre.after(exitLine);
  return exitLine;
}

function ensureCodeExitLines(editor) {
  if (!editor) return;
  editor.querySelectorAll("pre").forEach(pre => ensureCodeExitLineAfterPre(editor, pre));
}

function wrapLooseRootContent(editor) {
  if (!editor) return;
  const children = Array.from(editor.childNodes);
  let buffer = [];
  const flush = (beforeNode = null) => {
    const meaningful = buffer.some(node => node.nodeType !== Node.TEXT_NODE || node.textContent.trim());
    if (!meaningful) {
      buffer.forEach(node => node.remove());
      buffer = [];
      return;
    }
    const p = document.createElement("p");
    buffer.forEach(node => p.appendChild(node));
    while (p.firstChild && p.firstChild.nodeType === Node.TEXT_NODE && !p.firstChild.textContent.trim()) p.firstChild.remove();
    while (p.lastChild && p.lastChild.nodeType === Node.TEXT_NODE && !p.lastChild.textContent.trim()) p.lastChild.remove();
    if (p.textContent.trim() || p.querySelector("br")) editor.insertBefore(p, beforeNode);
    buffer = [];
  };

  children.forEach((node) => {
    if (isEditorUi(node)) return;
    if (node.nodeType === Node.TEXT_NODE || (node.nodeType === Node.ELEMENT_NODE && node.tagName === "BR")) {
      buffer.push(node);
      return;
    }
    flush(node);
  });
  flush(null);
}

function unwrapElementPreservingChildren(element) {
  if (!element || !element.parentNode) return [];
  const parent = element.parentNode;
  const moved = [];
  while (element.firstChild) {
    const child = element.firstChild;
    parent.insertBefore(child, element);
    moved.push(child);
  }
  element.remove();
  return moved;
}

function getInlineCodeInRange(editor, range) {
  if (!range) return [];
  const codes = new Set();
  const startCode = range.startContainer?.parentElement?.closest("code");
  const endCode = range.endContainer?.parentElement?.closest("code");
  [startCode, endCode].forEach(code => {
    if (code && editor.contains(code) && !code.closest("pre")) codes.add(code);
  });
  editor.querySelectorAll("code").forEach((code) => {
    if (!code.closest("pre") && rangeIntersectsNode(range, code)) codes.add(code);
  });
  return Array.from(codes);
}

function getEditorSnapshot(editor) {
  const clone = editor.cloneNode(true);
  clone.querySelectorAll('[data-editor-ui="true"], p[data-code-exit="true"]').forEach(node => node.remove());
  return sanitizeRichHtml(clone.innerHTML).trim();
}

function repairContainer(container) {
  container.querySelectorAll('[data-editor-ui="true"]').forEach(node => node.remove());

  container.querySelectorAll("pre").forEach((pre) => {
    const text = extractCodeText(pre);
    if (!text.trim()) {
      pre.remove();
      return;
    }
    const code = document.createElement("code");
    code.textContent = text;
    pre.replaceChildren(code);
  });

  container.querySelectorAll("table").forEach((table) => {
    if (!table.querySelector("td,th")) table.remove();
  });

  container.querySelectorAll("p,h2,h3,li").forEach((block) => {
    if (isCodeExitLine(block)) return;
    if (!block.textContent.trim() && !block.querySelector("br,table")) block.remove();
  });

  if (container.classList?.contains("rich-editor")) ensureCodeExitLines(container);
  container.normalize();
}

function refreshTableHandles(editor) {
  if (!editor) return;
  editor.querySelectorAll('[data-editor-ui="true"]').forEach(node => node.remove());
  editor.querySelectorAll("table").forEach((table, index) => {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "table-select-handle";
    handle.contentEditable = "false";
    handle.setAttribute("data-editor-ui", "true");
    handle.setAttribute("aria-label", `选中第 ${index + 1} 个表格`);
    handle.title = "选中这个表格";
    handle.textContent = "↕ 选中表格";
    table.before(handle);
    positionTableHandle(handle, table);
  });
}

function refreshEditorUi(editor) {
  ensureCodeExitLines(editor);
  refreshTableHandles(editor);
}

function setCaretToEnd(element) {
  element.focus();
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  saveSelection(element);
}

function isHistoryIgnoredNode(node) {
  return Boolean(
    node?.nodeType === Node.ELEMENT_NODE &&
    (isEditorUi(node) || isCodeExitLine(node))
  );
}

function historyChildren(node) {
  return Array.from(node?.childNodes || []).filter(child => !isHistoryIgnoredNode(child));
}

function historyPathForNode(editor, node) {
  if (!editor || !node || !editor.contains(node)) return null;
  if (node === editor) return [];

  const path = [];
  let cursor = node;
  while (cursor && cursor !== editor) {
    if (isHistoryIgnoredNode(cursor)) return null;
    const parent = cursor.parentNode;
    if (!parent) return null;
    const index = historyChildren(parent).indexOf(cursor);
    if (index < 0) return null;
    path.unshift(index);
    cursor = parent;
  }
  return cursor === editor ? path : null;
}

function historyNodeFromPath(editor, path) {
  if (!editor || !Array.isArray(path)) return null;
  let cursor = editor;
  for (const index of path) {
    const children = historyChildren(cursor);
    cursor = children[index];
    if (!cursor) return null;
  }
  return cursor;
}

function logicalBoundaryOffset(container, rawOffset) {
  if (container?.nodeType === Node.TEXT_NODE) {
    return Math.min(Math.max(rawOffset, 0), container.textContent?.length || 0);
  }
  const children = Array.from(container?.childNodes || []);
  return children.slice(0, Math.max(rawOffset, 0)).filter(child => !isHistoryIgnoredNode(child)).length;
}

function rawBoundaryOffset(container, logicalOffset) {
  if (container?.nodeType === Node.TEXT_NODE) {
    return Math.min(Math.max(logicalOffset, 0), container.textContent?.length || 0);
  }
  const children = Array.from(container?.childNodes || []);
  let visibleCount = 0;
  for (let index = 0; index < children.length; index += 1) {
    if (isHistoryIgnoredNode(children[index])) continue;
    if (visibleCount === logicalOffset) return index;
    visibleCount += 1;
  }
  return children.length;
}

function captureSelectionBookmark(editor) {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!isRangeInsideEditor(range, editor)) return null;

  const startPath = historyPathForNode(editor, range.startContainer);
  const endPath = historyPathForNode(editor, range.endContainer);
  if (!startPath || !endPath) return null;

  return {
    startPath,
    startOffset: logicalBoundaryOffset(range.startContainer, range.startOffset),
    endPath,
    endOffset: logicalBoundaryOffset(range.endContainer, range.endOffset),
  };
}

function restoreSelectionBookmark(editor, bookmark) {
  if (!bookmark) return false;
  const startNode = historyNodeFromPath(editor, bookmark.startPath);
  const endNode = historyNodeFromPath(editor, bookmark.endPath);
  if (!startNode || !endNode) return false;

  try {
    const range = document.createRange();
    range.setStart(startNode, rawBoundaryOffset(startNode, bookmark.startOffset));
    range.setEnd(endNode, rawBoundaryOffset(endNode, bookmark.endOffset));
    const selection = window.getSelection();
    editor.focus();
    selection.removeAllRanges();
    selection.addRange(range);
    saveSelection(editor);
    return true;
  } catch (error) {
    return false;
  }
}

function makeHistoryEntry(editor) {
  return {
    html: getEditorSnapshot(editor),
    selection: captureSelectionBookmark(editor),
  };
}

function initEditorHistory(editor) {
  if (!editor) return;
  state.editorHistories.set(editor, {
    undo: [makeHistoryEntry(editor)],
    redo: [],
    restoring: false,
    lastPushAt: 0,
    lastInputType: "",
    coalesceStartedAt: 0,
  });
}

function getEditorHistory(editor) {
  if (!state.editorHistories.has(editor)) initEditorHistory(editor);
  return state.editorHistories.get(editor);
}

function pushEditorHistory(editor, options = {}) {
  const history = getEditorHistory(editor);
  if (!history || history.restoring) return;

  const entry = makeHistoryEntry(editor);
  const last = history.undo[history.undo.length - 1];
  if (last?.html === entry.html) {
    last.selection = entry.selection;
    return;
  }

  const now = Date.now();
  const shouldCoalesce = Boolean(
    options.coalesce &&
    history.undo.length > 1 &&
    now - history.lastPushAt < 700 &&
    now - history.coalesceStartedAt < 2500 &&
    history.lastInputType === (options.inputType || "")
  );

  if (shouldCoalesce) {
    history.undo[history.undo.length - 1] = entry;
  } else {
    history.undo.push(entry);
    history.coalesceStartedAt = now;
  }

  if (history.undo.length > MAX_HISTORY_STEPS) history.undo.shift();
  history.redo = [];
  history.lastPushAt = now;
  history.lastInputType = options.inputType || "";
}

function flushEditorHistory(editor) {
  pushEditorHistory(editor);
}

function restoreEditorHtml(editor, entry) {
  const history = getEditorHistory(editor);
  history.restoring = true;
  editor.innerHTML = sanitizeRichHtml(entry?.html || "");
  refreshEditorUi(editor);
  if (!restoreSelectionBookmark(editor, entry?.selection)) setCaretToEnd(editor);
  history.restoring = false;
}

function undoEditor(editor) {
  const history = getEditorHistory(editor);
  if (!history) return;

  const current = makeHistoryEntry(editor);
  const last = history.undo[history.undo.length - 1];
  if (last?.html !== current.html) {
    history.undo.push(current);
    if (history.undo.length > MAX_HISTORY_STEPS) history.undo.shift();
  } else if (last) {
    last.selection = current.selection;
  }

  if (history.undo.length <= 1) {
    showToast("没有可撤销的编辑");
    return;
  }

  history.redo.push(history.undo.pop());
  history.lastPushAt = 0;
  history.lastInputType = "";
  history.coalesceStartedAt = 0;
  restoreEditorHtml(editor, history.undo[history.undo.length - 1]);
  markDirty();
}

function redoEditor(editor) {
  const history = getEditorHistory(editor);
  if (!history) return;

  if (!history.redo.length) {
    showToast("没有可恢复的编辑");
    return;
  }

  const next = history.redo.pop();
  history.undo.push(next);
  if (history.undo.length > MAX_HISTORY_STEPS) history.undo.shift();
  history.lastPushAt = 0;
  history.lastInputType = "";
  history.coalesceStartedAt = 0;
  restoreEditorHtml(editor, next);
  markDirty();
}

function isRangeInsideEditor(range, editor) {
  return Boolean(range && editor && editor.contains(range.startContainer) && editor.contains(range.endContainer));
}

function saveSelection(editor) {
  const target = editor || state.activeEditor;
  if (!target) return;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return;
  const range = selection.getRangeAt(0);
  if (!isRangeInsideEditor(range, target)) return;
  state.activeEditor = target;
  state.editorSelections.set(target, range.cloneRange());
}

function restoreSelection(editor) {
  const selection = window.getSelection();
  if (!selection || !editor) return false;
  const range = state.editorSelections.get(editor);
  if (!isRangeInsideEditor(range, editor)) return false;
  editor.focus();
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}

function rememberActiveEditor(editor) {
  state.activeEditor = editor;
  saveSelection(editor);
  showFocusToolbar(editor);
}


function clampNumber(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function editorDisplayName(editor) {
  if (editor === elements.questionEditor) return "题目工具";
  if (editor === elements.answerEditor) return "答案工具";
  return "正文工具";
}

function renderFocusToolbar() {
  if (!elements.focusToolbar) return;
  const buttons = FOCUS_TOOLBAR_BUTTONS.map((item) => {
    const attrs = ["type=\"button\""];
    if (item.command) attrs.push(`data-command=\"${escapeAttribute(item.command)}\"`);
    if (item.block) attrs.push(`data-block=\"${escapeAttribute(item.block)}\"`);
    const label = item.html || escapeHtml(item.text || item.label || "按钮");
    const title = escapeAttribute(item.label || item.text || item.command || item.block || "工具");
    return `<button ${attrs.join(" ")} title="${title}" aria-label="${title}">${label}</button>`;
  }).join("");

  elements.focusToolbar.innerHTML = `
    <div class="focus-toolbar-title" data-editor-ui="true">正文工具</div>
    <div class="focus-toolbar-buttons" data-editor-ui="true">${buttons}</div>
  `;
}

function focusToolbarTitleElement() {
  return elements.focusToolbar?.querySelector(".focus-toolbar-title") || null;
}

function hideFocusToolbar() {
  if (!elements.focusToolbar) return;
  elements.focusToolbar.classList.remove("is-visible");
  elements.focusToolbar.setAttribute("aria-hidden", "true");
}

function scheduleFocusToolbarPosition() {
  cancelAnimationFrame(scheduleFocusToolbarPosition.frame);
  scheduleFocusToolbarPosition.frame = requestAnimationFrame(() => positionFocusToolbar());
}

function showFocusToolbar(editor = state.activeEditor) {
  if (!elements.focusToolbar || !editor || !editor.classList?.contains("rich-editor")) return;
  state.activeEditor = editor;
  elements.focusToolbar.dataset.target = editor.id;
  const title = focusToolbarTitleElement();
  if (title) title.textContent = editorDisplayName(editor);
  elements.focusToolbar.classList.add("is-visible");
  elements.focusToolbar.setAttribute("aria-hidden", "false");
  scheduleFocusToolbarPosition();
}

function positionFocusToolbar(editor = state.activeEditor) {
  const panel = elements.focusToolbar;
  if (!panel || !editor || !panel.classList.contains("is-visible")) return;

  const rect = editor.getBoundingClientRect();
  const panelWidth = panel.offsetWidth || 96;
  const panelHeight = panel.offsetHeight || 360;
  const gap = 12;
  const margin = 12;

  // 编辑器完全离开视口时，暂时降低存在感，避免遮挡其他区域；滚回编辑器时自动恢复。
  panel.classList.toggle("is-dim", rect.bottom < 0 || rect.top > window.innerHeight);

  let left = rect.right + gap;
  if (left + panelWidth > window.innerWidth - margin) {
    left = rect.left - panelWidth - gap;
  }
  if (left < margin) {
    left = window.innerWidth - panelWidth - margin;
  }

  const preferredTop = clampNumber(rect.top + 20, 72, window.innerHeight - panelHeight - margin);
  const top = Number.isFinite(preferredTop) ? preferredTop : 72;

  panel.style.left = `${Math.max(margin, left)}px`;
  panel.style.top = `${Math.max(margin, top)}px`;
}

function setTitleHint(message = "", tone = "") {
  if (!elements.titleHint) return;
  elements.titleHint.textContent = message;
  elements.titleHint.className = `field-hint ${tone}`.trim();
  elements.titleInput.classList.toggle("warning", tone === "warning");
}

function setEditor(record) {
  state.currentId = record?.id || null;
  elements.editorTitle.textContent = state.currentId ? "编辑记录" : "新建记录";
  elements.titleInput.value = record?.title || "";
  elements.categoryInput.value = record?.category || "";
  elements.tagsInput.value = (record?.tags || []).join(", ");
  elements.questionEditor.innerHTML = sanitizeRichHtml(record?.questionHtml || "");
  elements.answerEditor.innerHTML = sanitizeRichHtml(record?.answerHtml || "");
  refreshEditorUi(elements.questionEditor);
  refreshEditorUi(elements.answerEditor);
  elements.deleteButton.disabled = !state.currentId;
  state.editorSelections = new WeakMap();
  state.editorHistories = new WeakMap();
  state.activeEditor = null;
  hideFocusToolbar();
  initEditorHistory(elements.questionEditor);
  initEditorHistory(elements.answerEditor);
  setTitleHint("");
  scheduleTitleCheck(0);
  markClean();
}

function restoreSelectValue(select, value) {
  select.value = value;
  if (select.value !== value) select.value = "";
}

function renderCategorySuggestions(categories) {
  state.categories = Array.isArray(categories) ? categories : [];
  if (!elements.categoryDatalist) return;
  elements.categoryDatalist.innerHTML = state.categories
    .map(item => `<option value="${escapeAttribute(item)}"></option>`)
    .join("");
}

function renderFilters(categories, tags) {
  const currentCategory = elements.categoryFilter.value;
  const currentTag = elements.tagFilter.value;
  elements.categoryFilter.innerHTML = '<option value="">全部分类</option>' + categories.map(item => `<option value="${escapeAttribute(item)}">${escapeHtml(item)}</option>`).join("");
  elements.tagFilter.innerHTML = '<option value="">全部标签</option>' + tags.map(item => `<option value="${escapeAttribute(item)}">${escapeHtml(item)}</option>`).join("");
  restoreSelectValue(elements.categoryFilter, currentCategory);
  restoreSelectValue(elements.tagFilter, currentTag);
  renderCategorySuggestions(categories);
}

function renderRecordList(records, total) {
  if (!records.length) {
    elements.recordList.innerHTML = '<p class="empty-state">暂无记录。点击“新建记录”开始录入。</p>';
    return;
  }

  elements.recordList.innerHTML = `
    <p class="result-count">共 ${total} 条</p>
    ${records.map(record => `
      <button class="record-card ${record.id === state.currentId ? "active" : ""}" data-id="${escapeAttribute(record.id)}" type="button">
        <strong>${escapeHtml(record.title)}</strong>
        <span>${escapeHtml(record.category || "未分类")}</span>
        <small>${escapeHtml((record.tags || []).join(" / "))}</small>
      </button>
    `).join("")}
  `;
}

async function loadRecords() {
  const requestId = ++state.recordsRequestId;
  const params = new URLSearchParams({
    q: elements.searchInput.value.trim(),
    category: elements.categoryFilter.value,
    tag: elements.tagFilter.value,
    limit: "200",
    offset: "0",
  });

  try {
    const response = await fetch(`/api/knowledge?${params.toString()}`);
    if (requestId !== state.recordsRequestId) return;
    if (!response.ok) {
      showToast("记录列表读取失败");
      return;
    }

    const data = await response.json();
    if (requestId !== state.recordsRequestId) return;
    state.records = Array.isArray(data.items) ? data.items : [];
    renderFilters(data.categories || [], data.tags || []);
    renderRecordList(state.records, Number(data.total) || 0);
  } catch (error) {
    if (requestId !== state.recordsRequestId) return;
    console.error(error);
    showToast("记录列表读取失败，请检查服务是否仍在运行");
  }
}

async function openRecord(id, options = {}) {
  if (!options.force && !confirmDiscardChanges()) return;
  const requestId = ++state.openRequestId;

  try {
    const response = await fetch(`/api/knowledge/${encodeURIComponent(id)}`);
    if (requestId !== state.openRequestId) return;
    if (!response.ok) { showToast("读取失败"); return; }
    const record = await response.json();
    if (requestId !== state.openRequestId) return;
    setEditor(record);
    await loadRecords();
  } catch (error) {
    if (requestId !== state.openRequestId) return;
    console.error(error);
    showToast("读取失败，请检查服务是否仍在运行");
  }
}

async function checkDuplicateTitle(title = elements.titleInput.value) {
  const value = title.trim();
  if (!value) return { duplicate: false };

  const params = new URLSearchParams({ title: value });
  if (state.currentId) params.set("excludeId", state.currentId);

  const response = await fetch(`/api/knowledge/title-check?${params.toString()}`);
  if (!response.ok) return { duplicate: false, error: true };
  return response.json();
}

async function refreshTitleHint() {
  const requestId = ++state.titleRequestId;
  const title = elements.titleInput.value.trim();
  const currentId = state.currentId;
  if (!title) {
    setTitleHint("");
    return;
  }

  const localDuplicate = state.records.find(record => record.id !== currentId && normalizeTitleKey(record.title) === normalizeTitleKey(title));
  if (localDuplicate) setTitleHint(`标题可能重复：${localDuplicate.title}`, "warning");

  try {
    const result = await checkDuplicateTitle(title);
    if (requestId !== state.titleRequestId) return;
    if (elements.titleInput.value.trim() !== title || state.currentId !== currentId) return;
    if (result.duplicate) setTitleHint(`标题已存在：${result.record.title}`, "warning");
    else if (!result.error) setTitleHint("标题可用", "ok");
  } catch (error) {
    if (requestId !== state.titleRequestId) return;
    console.error(error);
    setTitleHint("暂时无法检查重名", "warning");
  }
}

function scheduleTitleCheck(delay = 260) {
  clearTimeout(state.titleCheckTimer);
  state.titleCheckTimer = setTimeout(refreshTitleHint, delay);
}

function buildPayload(allowDuplicateTitle = false) {
  return {
    title: elements.titleInput.value.trim(),
    category: elements.categoryInput.value.trim(),
    tags: normalizeTagsInput(elements.tagsInput.value),
    questionHtml: getEditorSnapshot(elements.questionEditor),
    answerHtml: getEditorSnapshot(elements.answerEditor),
    allowDuplicateTitle,
  };
}

function payloadFingerprint(payload) {
  return JSON.stringify({
    title: payload.title,
    category: payload.category,
    tags: payload.tags,
    questionHtml: payload.questionHtml,
    answerHtml: payload.answerHtml,
  });
}

async function requestSave(payload) {
  const url = state.currentId ? `/api/knowledge/${encodeURIComponent(state.currentId)}` : "/api/knowledge";
  const method = state.currentId ? "PUT" : "POST";
  return fetch(url, {
    method,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
  });
}

async function saveRecord(options = {}) {
  if (state.saveInProgress) return;
  setSaveBusy(true);

  try {
    let payload = buildPayload(Boolean(options.allowDuplicateTitle));

    if (!payload.questionHtml && !payload.answerHtml && !payload.title) {
      showToast("请先输入内容");
      return;
    }

    if (payload.title && !payload.allowDuplicateTitle) {
      const result = await checkDuplicateTitle(payload.title);
      if (result.duplicate) {
        setTitleHint(`标题已存在：${result.record.title}`, "warning");
        const confirmed = window.confirm(`已经存在同名标题：${result.record.title}\n\n继续保存会产生同名记录。是否仍然保存？`);
        if (!confirmed) return;
        payload = buildPayload(true);
      }
    }

    let submittedFingerprint = payloadFingerprint(payload);
    let response = await requestSave(payload);
    if (response.status === 409) {
      const data = await response.json().catch(() => ({}));
      const confirmed = window.confirm(`${data.message || "标题已重复。"}\n\n是否仍然保存？`);
      if (!confirmed) return;
      payload = buildPayload(true);
      submittedFingerprint = payloadFingerprint(payload);
      response = await requestSave(payload);
    }

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      showToast(data.message || "保存失败");
      return;
    }

    const result = await response.json();
    state.currentId = result.id;
    elements.editorTitle.textContent = "编辑记录";
    elements.deleteButton.disabled = false;

    const changedDuringSave = payloadFingerprint(buildPayload(false)) !== submittedFingerprint;
    if (changedDuringSave) {
      state.isDirty = true;
      showToast("已保存；保存期间的新修改尚未保存");
      await loadRecords();
    } else {
      markClean();
      showToast("已保存到本地 HTML 文件");
      await openRecord(result.id, { force: true });
    }
  } catch (error) {
    console.error(error);
    showToast("保存失败，请检查服务是否仍在运行");
  } finally {
    setSaveBusy(false);
  }
}

async function deleteRecord() {
  if (!state.currentId || state.deleteInProgress || state.saveInProgress) return;
  const confirmed = confirm("确定删除这条记录吗？对应的 question.html 和 answer.html 也会删除。");
  if (!confirmed) return;

  const deletingId = state.currentId;
  setDeleteBusy(true);
  try {
    const response = await fetch(`/api/knowledge/${encodeURIComponent(deletingId)}`, { method: "DELETE" });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      showToast(data.message || "删除失败");
      return;
    }
    showToast("已删除");
    setEditor(null);
    await loadRecords();
  } catch (error) {
    console.error(error);
    showToast("删除失败，请检查服务是否仍在运行");
  } finally {
    setDeleteBusy(false);
  }
}

function getSelectionRangeInEditor(editor, options = {}) {
  const shouldRestore = options.restore !== false;
  const selection = window.getSelection();
  if (selection && selection.rangeCount > 0) {
    const currentRange = selection.getRangeAt(0);
    if (isRangeInsideEditor(currentRange, editor)) {
      saveSelection(editor);
      return currentRange;
    }
  }

  if (!shouldRestore || !restoreSelection(editor)) return null;

  const restoredSelection = window.getSelection();
  if (!restoredSelection || restoredSelection.rangeCount === 0) return null;
  const range = restoredSelection.getRangeAt(0);
  if (!isRangeInsideEditor(range, editor)) return null;
  return range;
}

function nodesFromHtml(html) {
  const template = document.createElement("template");
  template.innerHTML = sanitizeRichHtml(html);
  return Array.from(template.content.childNodes);
}

function nodesFromPlainText(text) {
  const normalized = normalizeNewlines(text);
  const nodes = [];
  const lines = normalized.split("\n");
  lines.forEach((line, index) => {
    if (line) nodes.push(document.createTextNode(line));
    if (index < lines.length - 1) nodes.push(document.createElement("br"));
  });
  if (!nodes.length) nodes.push(document.createTextNode(""));
  return nodes;
}

function setSelectionAfterNode(editor, node) {
  const selection = window.getSelection();
  if (!selection || !node) return;
  const range = document.createRange();
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  saveSelection(editor);
}

function setCaretInsideNodeEnd(editor, node) {
  if (!node) return;
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  let target = node;

  if (target.nodeType === Node.ELEMENT_NODE) {
    const editable = target.querySelector?.("li:last-child, code, td:last-child, th:last-child") || target;
    target = editable;
  }

  range.selectNodeContents(target);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
  saveSelection(editor);
}

function setSelectionAroundNodes(editor, nodes) {
  const validNodes = nodes.filter(node => node && editor.contains(node));
  if (!validNodes.length) return;
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.setStartBefore(validNodes[0]);
  range.setEndAfter(validNodes[validNodes.length - 1]);
  selection.removeAllRanges();
  selection.addRange(range);
  saveSelection(editor);
}

function afterMutation(editor, inserted = [], options = {}) {
  wrapLooseRootContent(editor);
  repairContainer(editor);
  refreshEditorUi(editor);
  if (options.selectInserted) setSelectionAroundNodes(editor, inserted);
  else if (options.caretInsideLast) setCaretInsideNodeEnd(editor, inserted[inserted.length - 1]);
  else if (options.caretAfterPre && inserted[inserted.length - 1]?.tagName === "PRE") {
    const exitLine = ensureCodeExitLineAfterPre(editor, inserted[inserted.length - 1]);
    setCaretInsideNodeEnd(editor, exitLine || inserted[inserted.length - 1]);
  }
  else if (inserted.length) setSelectionAfterNode(editor, inserted[inserted.length - 1]);
  markDirty();
  pushEditorHistory(editor);
}

function replaceSelectionWithNodes(target, nodes, options = {}) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);
  if (!range) {
    showToast("请先把光标放到编辑框内");
    return [];
  }

  if (range.collapsed && options.requireSelection) {
    showToast(options.emptySelectionMessage || "请先选中要处理的内容");
    return [];
  }

  const usableNodes = nodes.filter(Boolean);
  if (!usableNodes.length) return [];

  flushEditorHistory(target);
  range.deleteContents();

  const inserted = [];
  for (const node of usableNodes) {
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    inserted.push(node);
  }

  afterMutation(target, inserted, options);
  return inserted;
}

function replaceSelectionWithHtml(target, html, options = {}) {
  const nodes = nodesFromHtml(html);
  if (!nodes.length) return [];
  return replaceSelectionWithNodes(target, nodes, options);
}

function rangeFullyContainsNode(range, node) {
  if (!range || !node) return false;
  try {
    const nodeRange = document.createRange();
    nodeRange.selectNode(node);
    return range.compareBoundaryPoints(Range.START_TO_START, nodeRange) <= 0 &&
      range.compareBoundaryPoints(Range.END_TO_END, nodeRange) >= 0;
  } catch (error) {
    return false;
  }
}

function rangeCoversWholeRootBlocks(range, blocks) {
  return Boolean(range && !range.collapsed && blocks.length && blocks.every(block => rangeFullyContainsNode(range, block)));
}

function replaceSelectionPreciselyWithHtml(target, html, options = {}) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);
  if (!range) {
    showToast("请先把光标放到编辑框内");
    return [];
  }
  if (range.collapsed && options.requireSelection) {
    showToast(options.emptySelectionMessage || "请先选中要处理的内容");
    return [];
  }

  const cleaned = sanitizeRichHtml(html);
  if (!cleaned) return [];

  flushEditorHistory(target);
  const markerId = `caret-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const markerHtml = `<span data-caret-marker="${markerId}"></span>`;
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);

  const ok = document.execCommand("insertHTML", false, `${cleaned}${markerHtml}`);
  if (!ok) {
    return replaceSelectionWithHtml(target, cleaned, options);
  }

  const marker = target.querySelector(`[data-caret-marker="${markerId}"]`);
  const inserted = [];
  if (marker) {
    let cursor = marker.previousSibling;
    while (cursor && isEditorUi(cursor)) cursor = cursor.previousSibling;
    if (cursor) inserted.push(cursor);
    marker.remove();
  }

  wrapLooseRootContent(target);
  repairContainer(target);
  refreshEditorUi(target);

  if (inserted.length && target.contains(inserted[inserted.length - 1])) {
    if (options.caretInsideLast) setCaretInsideNodeEnd(target, inserted[inserted.length - 1]);
    else setSelectionAfterNode(target, inserted[inserted.length - 1]);
  } else {
    saveSelection(target);
  }

  markDirty();
  pushEditorHistory(target);
  return inserted;
}

function getRootBlock(node, editor) {
  let element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  if (!element || element === editor) return null;
  while (element.parentElement && element.parentElement !== editor) element = element.parentElement;
  if (!element || element === editor || isEditorUi(element)) return null;
  return element;
}

function rangeIntersectsNode(range, node) {
  try { return range.intersectsNode(node); }
  catch (error) { return false; }
}

function getSelectedRootBlocks(editor, range) {
  if (!range) return [];
  if (range.collapsed) {
    const root = getRootBlock(range.startContainer, editor);
    return root ? [root] : [];
  }
  return Array.from(editor.childNodes)
    .filter(node => node.nodeType === Node.ELEMENT_NODE && !isEditorUi(node))
    .filter(node => rangeIntersectsNode(range, node));
}

function replaceRootBlocksWithHtml(editor, blocks, html, options = {}) {
  const validBlocks = blocks.filter(block => block && editor.contains(block) && !isEditorUi(block));
  if (!validBlocks.length) return [];
  const nodes = nodesFromHtml(html);
  if (!nodes.length) return [];

  flushEditorHistory(editor);
  const first = validBlocks[0];
  const inserted = [];
  nodes.forEach(node => {
    editor.insertBefore(node, first);
    inserted.push(node);
  });
  validBlocks.forEach(block => block.remove());
  afterMutation(editor, inserted, options);
  return inserted;
}

function getSelectedText(target) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);
  if (!range || range.collapsed) return "";
  return window.getSelection().toString();
}

function selectedLinesFromText(text) {
  return normalizeNewlines(text)
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean);
}

function linesFromBlocks(blocks) {
  const lines = [];
  blocks.forEach((block) => {
    if (["UL", "OL"].includes(block.tagName)) {
      block.querySelectorAll(":scope > li").forEach(li => {
        const text = extractPlainText(li).trim();
        if (text) lines.push(text);
      });
      return;
    }
    if (block.tagName === "TABLE") {
      block.querySelectorAll("tr").forEach(tr => {
        const row = Array.from(tr.children).map(cell => extractPlainText(cell).trim()).filter(Boolean).join("\t");
        if (row) lines.push(row);
      });
      return;
    }
    const text = extractPlainText(block);
    selectedLinesFromText(text).forEach(line => lines.push(line));
  });
  return lines;
}

function clearSelectedFormat(target) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);

  if (!range || range.collapsed) {
    showToast("请先选中要清格式的内容");
    return;
  }

  const selectedText = window.getSelection().toString();
  if (!selectedText) {
    showToast("选中内容为空");
    return;
  }

  const inserted = replaceSelectionWithNodes(target, nodesFromPlainText(selectedText), {
    requireSelection: true,
    emptySelectionMessage: "请先选中要清格式的内容",
  });
  if (inserted.length) showToast("已清除选中内容格式");
}

function parseTableSize(raw) {
  const value = String(raw || "").trim();
  const match = value.match(/^(\d+)\s*[,，xX*×]\s*(\d+)$/) || value.match(/^(\d+)$/);
  if (!match) return null;
  const rows = Number.parseInt(match[1], 10);
  const cols = Number.parseInt(match[2] || "3", 10);
  if (!Number.isInteger(rows) || !Number.isInteger(cols)) return null;
  return { rows: Math.min(Math.max(rows, 1), 20), cols: Math.min(Math.max(cols, 1), 10) };
}

function buildTableHtml(rows, cols) {
  const head = `<tr>${Array.from({ length: cols }, (_, index) => `<th>表头 ${index + 1}</th>`).join("")}</tr>`;
  const bodyRows = Array.from({ length: Math.max(rows - 1, 1) }, () =>
    `<tr>${Array.from({ length: cols }, () => "<td>内容</td>").join("")}</tr>`,
  ).join("");
  return `<table><thead>${head}</thead><tbody>${bodyRows}</tbody></table>`;
}

function insertTable(target) {
  saveSelection(target);
  const raw = prompt("请输入表格尺寸：行数,列数", "3,3");
  if (raw === null) return;
  const size = parseTableSize(raw);
  if (!size) { showToast("表格尺寸格式应类似：3,3"); return; }
  if (replaceSelectionWithHtml(target, buildTableHtml(size.rows, size.cols), { selectInserted: true }).length) {
    showToast("已插入表格，可点表格左上方按钮快速选中");
  }
}

function buildListHtml(lines, ordered) {
  const tag = ordered ? "ol" : "ul";
  const safeLines = lines.length ? lines : [""];
  return `<${tag}>${safeLines.map(line => `<li>${line ? escapeHtml(line) : "<br>"}</li>`).join("")}</${tag}>`;
}

function applyListToSelection(target, ordered) {
  restoreSelection(target) || target.focus();
  let range = getSelectionRangeInEditor(target);
  if (!range) return;

  if (!range.collapsed) {
    const selectedText = window.getSelection().toString();
    const lines = selectedLinesFromText(selectedText);
    if (!lines.length) { showToast("选中内容为空"); return; }

    // 非折叠选区一律只替换真实选中的文字范围，避免把前后未选中的段落卷入列表/编号。
    replaceSelectionPreciselyWithHtml(target, buildListHtml(lines, ordered), {
      requireSelection: true,
      caretInsideLast: true,
    });
    return;
  }

  const currentBlock = closestEditableBlock(range.startContainer, target);
  if (currentBlock && ["UL", "OL"].includes(currentBlock.tagName)) {
    const lines = linesFromBlocks([currentBlock]);
    replaceRootBlocksWithHtml(target, [currentBlock], buildListHtml(lines, ordered), { caretInsideLast: true });
    return;
  }

  // 光标处没有选中文字时，插入一个单项列表，这是用户明确点击“列表/编号”的可预期行为。
  replaceSelectionPreciselyWithHtml(target, buildListHtml([""], ordered), { caretInsideLast: true });
}

function insertInlineCode(target) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);
  if (!range) return;

  if (range.startContainer.parentElement?.closest("pre")) {
    showToast("代码块内不再套行内代码");
    return;
  }

  const existingCodes = getInlineCodeInRange(target, range);
  if (existingCodes.length) {
    flushEditorHistory(target);
    const last = existingCodes[existingCodes.length - 1];
    let caretTarget = last;
    existingCodes.forEach(code => {
      const moved = unwrapElementPreservingChildren(code);
      if (code === last && moved.length) caretTarget = moved[moved.length - 1];
    });
    repairContainer(target);
    refreshEditorUi(target);
    setSelectionAfterNode(target, caretTarget);
    markDirty();
    pushEditorHistory(target);
    showToast("已取消行内代码");
    return;
  }

  const selectedText = range.collapsed ? "代码" : window.getSelection().toString();
  const inlineText = normalizeNewlines(selectedText).replace(/\s*\n\s*/g, " ").trim() || "代码";
  replaceSelectionWithHtml(target, `<code>${escapeHtml(inlineText)}</code>`, { caretInsideLast: true });
}

function buildCodeBlockHtml(text) {
  const code = trimOuterBlankLines(text).replace(/\n{3,}/g, "\n\n");
  if (!code.trim()) return "";
  return `<pre><code>${escapeHtml(code)}</code></pre>`;
}

function selectionContainsOnlyCodeBlocks(blocks) {
  return blocks.length > 0 && blocks.every(block => block.tagName === "PRE");
}

function closestPreFromNode(node) {
  const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  return element?.closest?.("pre") || null;
}

function closestPreFromRange(range, target) {
  if (!range) return null;
  const startPre = closestPreFromNode(range.startContainer);
  const endPre = closestPreFromNode(range.endContainer);
  if (startPre && startPre === endPre && target.contains(startPre)) return startPre;
  if (startPre && range.collapsed && target.contains(startPre)) return startPre;
  return null;
}

function preBlocksInRange(target, range) {
  if (!range) return [];
  return Array.from(target.querySelectorAll("pre")).filter(pre => rangeIntersectsNode(range, pre));
}

function exitCodeBlock(target, pre) {
  const block = pre || closestPreFromNode(window.getSelection()?.anchorNode);
  if (!block || !target.contains(block)) return false;
  const exitLine = ensureCodeExitLineAfterPre(target, block) || block.nextElementSibling;
  if (exitLine) {
    setCaretInsideNodeEnd(target, exitLine);
    showToast("已跳出代码块");
    return true;
  }
  return false;
}

function unwrapCodeBlocksToParagraphs(target, blocks) {
  const validBlocks = blocks.filter(block => block?.tagName === "PRE" && target.contains(block));
  if (!validBlocks.length) return;

  const html = validBlocks
    .map(block => htmlFromPlainText(extractCodeText(block)))
    .filter(Boolean)
    .join("");

  replaceRootBlocksWithHtml(target, validBlocks, html || "<p><br></p>", { caretInsideLast: true });
  showToast("已取消代码块");
}

function removeEmptyCodeBlock(target, pre) {
  if (!pre || pre.tagName !== "PRE" || !target.contains(pre)) return false;
  if (extractCodeText(pre).trim()) return false;

  flushEditorHistory(target);
  const p = document.createElement("p");
  p.appendChild(document.createElement("br"));
  pre.replaceWith(p);
  repairContainer(target);
  refreshEditorUi(target);
  setCaretInsideNodeEnd(target, p);
  markDirty();
  pushEditorHistory(target);
  showToast("已移除空代码块");
  return true;
}

function insertCodeBlock(target) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);
  if (!range) return;

  const currentPre = closestPreFromRange(range, target);
  if (currentPre) {
    if (range.collapsed) {
      if (removeEmptyCodeBlock(target, currentPre)) return;
      exitCodeBlock(target, currentPre);
      return;
    }
    unwrapCodeBlocksToParagraphs(target, [currentPre]);
    return;
  }

  const intersectingPreBlocks = preBlocksInRange(target, range);
  if (intersectingPreBlocks.length) {
    const rootBlocks = getSelectedRootBlocks(target, range);
    if (rangeCoversWholeRootBlocks(range, rootBlocks) && selectionContainsOnlyCodeBlocks(rootBlocks)) {
      unwrapCodeBlocksToParagraphs(target, rootBlocks);
      return;
    }
    showToast("选区碰到已有代码块，请只选普通文本，或单独选中代码块内容取消格式");
    return;
  }

  if (range.collapsed) {
    showToast("请先选中要转为代码块的内容；光标在代码块内时再次点击可跳出");
    return;
  }

  const selectedText = window.getSelection().toString();
  const html = buildCodeBlockHtml(selectedText);
  if (!html) { showToast("选中内容为空"); return; }

  // 只替换真实选区，不按根块扩张，避免没有前后空行时发生连锁包裹。
  replaceSelectionPreciselyWithHtml(target, html, { requireSelection: true, caretInsideLast: true });
}

function htmlForSelectedPlainText(text) {
  const normalized = normalizeNewlines(text);
  if (!normalized) return "";
  if (/\n\s*\n/.test(normalized)) return htmlFromPlainText(normalized);
  return escapeHtml(normalized).replace(/\n/g, "<br>");
}

function createLink(target) {
  saveSelection(target);
  restoreSelection(target) || target.focus();
  const selection = window.getSelection();
  const selectedText = selection && selection.rangeCount ? selection.toString() : "";
  const url = prompt("请输入链接 URL：");
  if (!url) return;
  if (!isSafeUrl(url)) { showToast("链接格式不安全或不支持"); return; }

  restoreSelection(target) || target.focus();
  const href = escapeAttribute(url.trim());
  const linkText = selectedText.trim() ? htmlForSelectedPlainText(selectedText) : escapeHtml(url.trim());
  replaceSelectionWithHtml(target, `<a href="${href}" target="_blank" rel="noopener noreferrer">${linkText}</a>`, { caretInsideLast: true });
}

function closestEditableBlock(node, editor) {
  const start = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  if (!start || start === editor) return null;
  return start.closest("p,h2,h3,li,pre,table") || null;
}

function getEditableBlocksInRange(target, range) {
  const selector = "p,h2,h3,li,pre,table";
  const blocks = Array.from(target.querySelectorAll(selector))
    .filter(block => !isEditorUi(block) && target.contains(block) && rangeIntersectsNode(range, block));

  const filtered = blocks.filter(block => !blocks.some(other => other !== block && other.contains(block)));
  if (filtered.length) return filtered;

  const fallback = closestEditableBlock(range.startContainer, target);
  return fallback ? [fallback] : [];
}

function indentOf(block) {
  const value = Number.parseInt(block.getAttribute("data-indent") || "0", 10);
  return Number.isInteger(value) && value > 0 ? Math.min(value, MAX_INDENT_LEVEL) : 0;
}

function setBlockIndent(block, value) {
  const next = Math.min(Math.max(Number(value) || 0, 0), MAX_INDENT_LEVEL);
  if (next > 0) block.setAttribute("data-indent", String(next));
  else block.removeAttribute("data-indent");
}

function buildIndentedHtmlFromText(text, indentLevel) {
  const lines = selectedLinesFromText(text);
  if (!lines.length) return "";
  const level = Math.min(Math.max(Number(indentLevel) || 0, 0), MAX_INDENT_LEVEL);
  const attr = level > 0 ? ` data-indent="${level}"` : "";
  return lines.map(line => `<p${attr}>${escapeHtml(line)}</p>`).join("");
}

function adjustIndent(target, delta) {
  restoreSelection(target) || target.focus();
  let range = getSelectionRangeInEditor(target);
  if (!range) return;

  const activePre = closestPreFromRange(range, target);
  if (activePre) {
    showToast("代码块内部不做正文缩进；需要整体缩进时请选中整个代码块外框");
    return;
  }

  if (range.collapsed) {
    let block = closestEditableBlock(range.startContainer, target);
    if (!block) {
      wrapLooseRootContent(target);
      restoreSelection(target) || target.focus();
      range = getSelectionRangeInEditor(target);
      block = range ? closestEditableBlock(range.startContainer, target) : null;
    }
    if (!block) {
      showToast("请先把光标放到要缩进的行内");
      return;
    }

    flushEditorHistory(target);
    setBlockIndent(block, indentOf(block) + delta);
    repairContainer(target);
    refreshEditorUi(target);
    setCaretInsideNodeEnd(target, block);
    markDirty();
    pushEditorHistory(target);
    return;
  }

  const selectedText = window.getSelection().toString();
  if (!selectedText.trim()) {
    showToast("选中内容为空");
    return;
  }

  const rootBlocks = getSelectedRootBlocks(target, range);
  if (rangeCoversWholeRootBlocks(range, rootBlocks)) {
    const blocks = rootBlocks.filter(block => !block.closest("pre code"));
    if (!blocks.length) {
      showToast("没有可缩进的正文行");
      return;
    }
    flushEditorHistory(target);
    blocks.forEach(block => setBlockIndent(block, indentOf(block) + delta));
    repairContainer(target);
    refreshEditorUi(target);
    setSelectionAroundNodes(target, blocks);
    markDirty();
    pushEditorHistory(target);
    return;
  }

  // 普通拖选时，只替换真实选区里的行，不扩张到前后段落，避免缩进的连锁反应。
  const baseBlock = closestEditableBlock(range.startContainer, target);
  const baseIndent = baseBlock ? indentOf(baseBlock) : 0;
  const html = buildIndentedHtmlFromText(selectedText, baseIndent + delta);
  if (!html) { showToast("选中内容为空"); return; }
  replaceSelectionPreciselyWithHtml(target, html, { requireSelection: true, caretInsideLast: true });
}

function runCommand(button) {
  const toolbar = button.closest(".toolbar");
  const targetId = toolbar?.dataset.target || "";
  const target = (targetId ? document.getElementById(targetId) : null) || state.activeEditor;
  if (!target || !target.classList?.contains("rich-editor")) {
    showToast("请先把光标放到题目或答案输入框里");
    return;
  }
  restoreSelection(target) || target.focus();
  showFocusToolbar(target);

  const block = button.dataset.block;
  const command = button.dataset.command;

  try {
    if (command === "clearFormat") return clearSelectedFormat(target);
    if (command === "insertTable") return insertTable(target);
    if (command === "insertUnorderedList") return applyListToSelection(target, false);
    if (command === "insertOrderedList") return applyListToSelection(target, true);
    if (command === "inlineCode") return insertInlineCode(target);
    if (command === "codeBlock") return insertCodeBlock(target);
    if (command === "indent") return adjustIndent(target, 1);
    if (command === "outdent") return adjustIndent(target, -1);
    if (command === "createLink") return createLink(target);

    flushEditorHistory(target);
    if (block) document.execCommand("formatBlock", false, block);
    else document.execCommand(command, false, null);
    requestAnimationFrame(() => {
      repairContainer(target);
      refreshEditorUi(target);
      saveSelection(target);
      markDirty();
      pushEditorHistory(target);
    });
  } catch (error) {
    console.error(error);
    showToast("本次操作被拦截：选区结构异常，请重新选择后再试");
    refreshEditorUi(target);
  }
}

function handlePaste(event) {
  const editor = event.currentTarget;
  event.preventDefault();
  restoreSelection(editor) || editor.focus();

  const clipboard = event.clipboardData || window.clipboardData;
  const html = clipboard?.getData("text/html") || "";
  const text = clipboard?.getData("text/plain") || "";
  const cleaned = html ? sanitizeRichHtml(html) : htmlFromPlainText(text);

  replaceSelectionWithHtml(editor, cleaned || escapeHtml(text));
}

function handleEditorKeydown(event) {
  const editor = event.currentTarget;
  const key = event.key.toLowerCase();
  const modifier = event.ctrlKey || event.metaKey;

  if (modifier && key === "z" && !event.shiftKey) {
    event.preventDefault();
    undoEditor(editor);
    return;
  }

  if ((modifier && key === "y") || (modifier && event.shiftKey && key === "z")) {
    event.preventDefault();
    redoEditor(editor);
  }
}

function bindEditor(editor) {
  initEditorHistory(editor);
  editor.addEventListener("focus", () => rememberActiveEditor(editor));
  editor.addEventListener("mouseup", () => { saveSelection(editor); showFocusToolbar(editor); });
  editor.addEventListener("keyup", () => { saveSelection(editor); showFocusToolbar(editor); });
  editor.addEventListener("keydown", handleEditorKeydown);
  editor.addEventListener("compositionstart", () => { state.isComposing = true; });
  editor.addEventListener("compositionend", () => {
    state.isComposing = false;
    saveSelection(editor);
    markDirty();
    pushEditorHistory(editor, { coalesce: true, inputType: "composition" });
  });
  editor.addEventListener("input", (event) => {
    saveSelection(editor);
    showFocusToolbar(editor);
    markDirty();
    if (!state.isComposing) {
      pushEditorHistory(editor, { coalesce: true, inputType: event.inputType || "input" });
    }
  });
  editor.addEventListener("paste", handlePaste);
}

function handleDocumentSelectionChange() {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return;
  const range = selection.getRangeAt(0);
  const editor = [elements.questionEditor, elements.answerEditor].find(item => isRangeInsideEditor(range, item));
  if (!editor) return;
  state.activeEditor = editor;
  saveSelection(editor);
  showFocusToolbar(editor);
}

function positionTableHandle(handle, table) {
  if (!handle || !table) return;
  handle.style.left = `${Math.max(table.offsetLeft + 8, 8)}px`;
  handle.style.top = `${Math.max(table.offsetTop + 8, 8)}px`;
}

function tableForHandle(handle) {
  if (!handle) return null;
  return handle.nextElementSibling?.tagName === "TABLE" ? handle.nextElementSibling : null;
}

function selectTableFromHandle(handle) {
  const editor = handle.closest(".rich-editor");
  const table = tableForHandle(handle);
  if (!editor || !table) return;
  editor.focus();
  setSelectionAroundNodes(editor, [table]);
  showToast("已选中表格，可复制、删除、清格式或重新套用操作");
}

function setTableHandleVisible(handle, visible) {
  if (!handle) return;
  clearTimeout(handle.hideTimer);
  if (visible) handle.classList.add("is-visible");
  else handle.hideTimer = setTimeout(() => handle.classList.remove("is-visible"), 120);
}

function handleEditorBlankClick(editor, event) {
  if (event.target !== editor) return;
  const lastMeaningful = Array.from(editor.childNodes).reverse().find(isMeaningfulRootNode);
  if (lastMeaningful?.tagName === "PRE") {
    const exitLine = ensureCodeExitLineAfterPre(editor, lastMeaningful);
    if (exitLine) setCaretInsideNodeEnd(editor, exitLine);
  }
}

function bindEvents() {
  renderFocusToolbar();

  elements.newButton.addEventListener("click", () => {
    if (confirmDiscardChanges()) setEditor(null);
  });
  elements.saveButton.addEventListener("click", () => saveRecord());
  elements.deleteButton.addEventListener("click", deleteRecord);

  elements.recordList.addEventListener("click", (event) => {
    const card = event.target.closest(".record-card");
    if (card) openRecord(card.dataset.id);
  });

  [elements.searchInput, elements.categoryFilter, elements.tagFilter].forEach(input => {
    input.addEventListener("input", () => {
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(loadRecords, 220);
    });
    input.addEventListener("change", loadRecords);
  });

  elements.titleInput.addEventListener("input", () => {
    markDirty();
    scheduleTitleCheck();
  });
  elements.titleInput.addEventListener("blur", () => scheduleTitleCheck(0));
  elements.categoryInput.addEventListener("input", markDirty);
  elements.tagsInput.addEventListener("input", markDirty);

  document.querySelectorAll(".toolbar button").forEach((button) => {
    button.addEventListener("mousedown", (event) => {
      const toolbar = button.closest(".toolbar");
      const targetId = toolbar?.dataset.target || "";
      const target = (targetId ? document.getElementById(targetId) : null) || state.activeEditor;
      if (target) { saveSelection(target); showFocusToolbar(target); }
      event.preventDefault();
    });
    button.addEventListener("click", () => runCommand(button));
  });

  [elements.questionEditor, elements.answerEditor].forEach((editor) => {
    editor.addEventListener("mousedown", (event) => {
      const handle = event.target.closest('[data-editor-ui="true"].table-select-handle');
      if (handle) event.preventDefault();
    });
    editor.addEventListener("click", (event) => {
      const handle = event.target.closest('[data-editor-ui="true"].table-select-handle');
      if (handle) selectTableFromHandle(handle);
      else handleEditorBlankClick(editor, event);
    });
    editor.addEventListener("mouseover", (event) => {
      const handle = event.target.closest('[data-editor-ui="true"].table-select-handle');
      const table = event.target.closest("table");
      if (handle) {
        const table = tableForHandle(handle);
        positionTableHandle(handle, table);
        setTableHandleVisible(handle, true);
      }
      if (table && editor.contains(table)) {
        const tableHandle = table.previousElementSibling?.matches?.('[data-editor-ui="true"].table-select-handle') ? table.previousElementSibling : null;
        positionTableHandle(tableHandle, table);
        setTableHandleVisible(tableHandle, true);
      }
    });
    editor.addEventListener("mouseout", (event) => {
      const handle = event.target.closest('[data-editor-ui="true"].table-select-handle');
      const table = event.target.closest("table");
      if (handle) setTableHandleVisible(handle, false);
      if (table && editor.contains(table)) setTableHandleVisible(table.previousElementSibling?.matches?.('[data-editor-ui="true"].table-select-handle') ? table.previousElementSibling : null, false);
    });
  });

  document.addEventListener("selectionchange", handleDocumentSelectionChange);
  document.addEventListener("focusin", (event) => {
    const editor = event.target.closest?.(".rich-editor");
    if (editor) showFocusToolbar(editor);
    else if (!event.target.closest?.(".focus-toolbar") && !event.target.closest?.(".toolbar")) hideFocusToolbar();
  });
  window.addEventListener("resize", scheduleFocusToolbarPosition);
  window.addEventListener("scroll", scheduleFocusToolbarPosition, true);
  window.addEventListener("beforeunload", (event) => {
    if (!state.isDirty) return;
    event.preventDefault();
    event.returnValue = "";
  });
  [elements.questionEditor, elements.answerEditor].forEach(bindEditor);
}

bindEvents();
setEditor(null);
loadRecords();
