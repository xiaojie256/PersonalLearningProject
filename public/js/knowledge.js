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
    .split(/\n{2,}/)
    .map(block => `<p>${escapeHtml(block.trim()).replace(/\n/g, "<br>")}</p>`)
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

function extractCodeText(node) {
  const parts = [];
  appendTextWithBreaks(node, parts);
  return trimOuterBlankLines(parts.join("")).replace(/\n{3,}/g, "\n\n") || "// 在这里输入代码";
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
    const pre = document.createElement("pre");
    copyIndentAttribute(node, pre);
    const code = document.createElement("code");
    code.textContent = extractCodeText(node);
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

function getEditorSnapshot(editor) {
  const clone = editor.cloneNode(true);
  clone.querySelectorAll('[data-editor-ui="true"]').forEach(node => node.remove());
  return sanitizeRichHtml(clone.innerHTML).trim();
}

function repairContainer(container) {
  container.querySelectorAll('[data-editor-ui="true"]').forEach(node => node.remove());

  container.querySelectorAll("pre").forEach((pre) => {
    const text = extractCodeText(pre);
    const code = document.createElement("code");
    code.textContent = text;
    pre.replaceChildren(code);
  });

  container.querySelectorAll("table").forEach((table) => {
    if (!table.querySelector("td,th")) table.remove();
  });

  container.querySelectorAll("p,h2,h3,li").forEach((block) => {
    if (!block.textContent.trim() && !block.querySelector("br,table")) block.remove();
  });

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
  });
}

function refreshEditorUi(editor) {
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

function initEditorHistory(editor) {
  if (!editor) return;
  const html = getEditorSnapshot(editor);
  state.editorHistories.set(editor, {
    undo: [html],
    redo: [],
    restoring: false,
  });
}

function getEditorHistory(editor) {
  if (!state.editorHistories.has(editor)) initEditorHistory(editor);
  return state.editorHistories.get(editor);
}

function pushEditorHistory(editor) {
  const history = getEditorHistory(editor);
  if (!history || history.restoring) return;
  const html = getEditorSnapshot(editor);
  if (history.undo[history.undo.length - 1] === html) return;
  history.undo.push(html);
  if (history.undo.length > MAX_HISTORY_STEPS) history.undo.shift();
  history.redo = [];
}

function flushEditorHistory(editor) {
  pushEditorHistory(editor);
}

function restoreEditorHtml(editor, html) {
  const history = getEditorHistory(editor);
  history.restoring = true;
  editor.innerHTML = sanitizeRichHtml(html);
  refreshEditorUi(editor);
  setCaretToEnd(editor);
  history.restoring = false;
}

function undoEditor(editor) {
  const history = getEditorHistory(editor);
  if (!history) return;

  const currentHtml = getEditorSnapshot(editor);
  if (history.undo[history.undo.length - 1] !== currentHtml) {
    history.undo.push(currentHtml);
    if (history.undo.length > MAX_HISTORY_STEPS) history.undo.shift();
  }

  if (history.undo.length <= 1) {
    showToast("没有可撤销的编辑");
    return;
  }

  const current = history.undo.pop();
  history.redo.push(current);
  restoreEditorHtml(editor, history.undo[history.undo.length - 1]);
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
  restoreEditorHtml(editor, next);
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
  initEditorHistory(elements.questionEditor);
  initEditorHistory(elements.answerEditor);
  setTitleHint("");
  scheduleTitleCheck(0);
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
  const params = new URLSearchParams({
    q: elements.searchInput.value.trim(),
    category: elements.categoryFilter.value,
    tag: elements.tagFilter.value,
    limit: "80",
    offset: "0",
  });

  const response = await fetch(`/api/knowledge?${params.toString()}`);
  if (!response.ok) {
    showToast("记录列表读取失败");
    return;
  }

  const data = await response.json();
  state.records = data.items || [];
  renderFilters(data.categories || [], data.tags || []);
  renderRecordList(state.records, data.total || 0);
}

async function openRecord(id) {
  const response = await fetch(`/api/knowledge/${encodeURIComponent(id)}`);
  if (!response.ok) { showToast("读取失败"); return; }
  const record = await response.json();
  setEditor(record);
  await loadRecords();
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
  const title = elements.titleInput.value.trim();
  if (!title) {
    setTitleHint("");
    return;
  }

  const localDuplicate = state.records.find(record => record.id !== state.currentId && normalizeTitleKey(record.title) === normalizeTitleKey(title));
  if (localDuplicate) setTitleHint(`标题可能重复：${localDuplicate.title}`, "warning");

  const result = await checkDuplicateTitle(title);
  if (result.duplicate) setTitleHint(`标题已存在：${result.record.title}`, "warning");
  else if (!result.error) setTitleHint("标题可用", "ok");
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

  const response = await requestSave(payload);

  if (response.status === 409) {
    const data = await response.json().catch(() => ({}));
    const confirmed = window.confirm(`${data.message || "标题已重复。"}\n\n是否仍然保存？`);
    if (!confirmed) return;
    return saveRecord({ allowDuplicateTitle: true });
  }

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    showToast(data.message || "保存失败");
    return;
  }

  const result = await response.json();
  state.currentId = result.id;
  showToast("已保存到本地 HTML 文件");
  await openRecord(result.id);
}

async function deleteRecord() {
  if (!state.currentId) return;
  const confirmed = confirm("确定删除这条记录吗？对应的 question.html 和 answer.html 也会删除。");
  if (!confirmed) return;

  const response = await fetch(`/api/knowledge/${encodeURIComponent(state.currentId)}`, { method: "DELETE" });
  if (!response.ok) { showToast("删除失败"); return; }
  showToast("已删除");
  setEditor(null);
  await loadRecords();
}

function getSelectionRangeInEditor(editor) {
  restoreSelection(editor);
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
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
  repairContainer(editor);
  refreshEditorUi(editor);
  if (options.selectInserted) setSelectionAroundNodes(editor, inserted);
  else if (options.caretInsideLast) setCaretInsideNodeEnd(editor, inserted[inserted.length - 1]);
  else if (inserted.length) setSelectionAfterNode(editor, inserted[inserted.length - 1]);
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
  const range = getSelectionRangeInEditor(target);
  if (!range) return;

  const rootBlocks = getSelectedRootBlocks(target, range);
  if (!range.collapsed && rootBlocks.length) {
    const lines = linesFromBlocks(rootBlocks);
    if (!lines.length) { showToast("选中内容为空"); return; }
    replaceRootBlocksWithHtml(target, rootBlocks, buildListHtml(lines, ordered), { caretInsideLast: true });
    return;
  }

  if (range.collapsed) {
    const currentBlock = rootBlocks[0];
    if (currentBlock && ["UL", "OL"].includes(currentBlock.tagName)) {
      const lines = linesFromBlocks([currentBlock]);
      replaceRootBlocksWithHtml(target, [currentBlock], buildListHtml(lines, ordered), { caretInsideLast: true });
      return;
    }
    replaceSelectionWithHtml(target, buildListHtml([""], ordered), { caretInsideLast: true });
    return;
  }

  const lines = selectedLinesFromText(window.getSelection().toString());
  if (!lines.length) { showToast("选中内容为空"); return; }
  replaceSelectionWithHtml(target, buildListHtml(lines, ordered), { requireSelection: true, caretInsideLast: true });
}

function insertInlineCode(target) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);
  if (!range) return;

  if (range.startContainer.parentElement?.closest("pre")) {
    showToast("当前已经在代码块内");
    return;
  }

  const selectedText = range.collapsed ? "代码" : window.getSelection().toString();
  const inlineText = normalizeNewlines(selectedText).replace(/\s*\n\s*/g, " ").trim() || "代码";
  replaceSelectionWithHtml(target, `<code>${escapeHtml(inlineText)}</code>`, { caretInsideLast: true });
}

function buildCodeBlockHtml(text) {
  const code = trimOuterBlankLines(text).replace(/\n{3,}/g, "\n\n") || "// 在这里输入代码";
  return `<pre><code>${escapeHtml(code)}</code></pre>`;
}

function selectionContainsOnlyCodeBlocks(blocks) {
  return blocks.length > 0 && blocks.every(block => block.tagName === "PRE");
}

function insertCodeBlock(target) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);
  if (!range) return;

  const rootBlocks = getSelectedRootBlocks(target, range);
  const containsPre = rootBlocks.some(block => block.tagName === "PRE") || Boolean(range.startContainer.parentElement?.closest("pre"));

  if (containsPre && (range.collapsed || selectionContainsOnlyCodeBlocks(rootBlocks))) {
    repairContainer(target);
    refreshEditorUi(target);
    const pre = range.startContainer.parentElement?.closest("pre") || rootBlocks[rootBlocks.length - 1];
    setCaretInsideNodeEnd(target, pre);
    showToast("当前内容已经是代码块，未重复嵌套");
    return;
  }

  if (rootBlocks.length && (!range.collapsed || rootBlocks[0]?.textContent.trim())) {
    const text = rootBlocks.map(block => extractPlainText(block)).filter(Boolean).join("\n");
    replaceRootBlocksWithHtml(target, rootBlocks, buildCodeBlockHtml(text), { caretInsideLast: true });
    return;
  }

  const selectedText = range.collapsed ? "// 在这里输入代码" : window.getSelection().toString();
  replaceSelectionWithHtml(target, buildCodeBlockHtml(selectedText), { caretInsideLast: true });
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

function adjustIndent(target, delta) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);
  if (!range) return;

  const blocks = getEditableBlocksInRange(target, range);
  if (!blocks.length) {
    showToast("请先选中要缩进的行，或把光标放到要缩进的行内");
    return;
  }

  flushEditorHistory(target);
  blocks.forEach(block => setBlockIndent(block, indentOf(block) + delta));
  refreshEditorUi(target);
  if (range.collapsed) setCaretInsideNodeEnd(target, blocks[0]);
  else setSelectionAroundNodes(target, blocks);
  pushEditorHistory(target);
}

function runCommand(button) {
  const toolbar = button.closest(".toolbar");
  const target = document.getElementById(toolbar.dataset.target);
  restoreSelection(target) || target.focus();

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
  editor.addEventListener("mouseup", () => saveSelection(editor));
  editor.addEventListener("keyup", () => saveSelection(editor));
  editor.addEventListener("keydown", handleEditorKeydown);
  editor.addEventListener("compositionstart", () => { state.isComposing = true; });
  editor.addEventListener("compositionend", () => {
    state.isComposing = false;
    saveSelection(editor);
    pushEditorHistory(editor);
  });
  editor.addEventListener("input", () => {
    saveSelection(editor);
    if (!state.isComposing) pushEditorHistory(editor);
    refreshEditorUi(editor);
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
}

function selectTableFromHandle(handle) {
  const editor = handle.closest(".rich-editor");
  const table = handle.nextElementSibling?.tagName === "TABLE" ? handle.nextElementSibling : null;
  if (!editor || !table) return;
  editor.focus();
  setSelectionAroundNodes(editor, [table]);
  showToast("已选中表格，可复制、删除、清格式或重新套用操作");
}

function bindEvents() {
  elements.newButton.addEventListener("click", () => setEditor(null));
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

  elements.titleInput.addEventListener("input", () => scheduleTitleCheck());
  elements.titleInput.addEventListener("blur", () => scheduleTitleCheck(0));

  document.querySelectorAll(".toolbar button").forEach((button) => {
    button.addEventListener("mousedown", (event) => {
      if (state.activeEditor) saveSelection(state.activeEditor);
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
    });
  });

  document.addEventListener("selectionchange", handleDocumentSelectionChange);
  [elements.questionEditor, elements.answerEditor].forEach(bindEditor);
}

bindEvents();
setEditor(null);
loadRecords();
