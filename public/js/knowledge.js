const state = {
  currentId: null,
  searchTimer: null,
  titleCheckTimer: null,
  records: [],
  categories: [],
  activeEditor: null,
  editorSelections: new WeakMap(),
  editorHistories: new WeakMap(),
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
const MAX_HISTORY_STEPS = 80;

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

function htmlFromPlainText(text) {
  const normalized = String(text || "").replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "";
  return normalized
    .split(/\n{2,}/)
    .map(block => `<p>${escapeHtml(block.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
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

function cleanNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent.replace(/\u00a0/g, " ");
    return document.createTextNode(text);
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return null;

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

  if (INDENTABLE_TAGS.has(tag)) {
    const indent = Number.parseInt(node.getAttribute("data-indent") || "0", 10);
    if (Number.isInteger(indent) && indent > 0) {
      element.setAttribute("data-indent", String(Math.min(indent, 6)));
    }
  }

  appendCleanChildren(node, element);

  if (tag === "table" && !element.querySelector("td,th")) {
    return document.createDocumentFragment();
  }

  if (tag === "tr" && !element.querySelector("td,th")) {
    return document.createDocumentFragment();
  }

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

  let html = output.innerHTML
    .replace(/<p>\s*<\/p>/gi, "")
    .replace(/(?:<br>\s*){3,}/gi, "<br><br>")
    .trim();

  if (!html || html === "<br>") return "";
  return html;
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
  const html = editor.innerHTML;
  state.editorHistories.set(editor, {
    undo: [html],
    redo: [],
    timer: null,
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
  const html = editor.innerHTML;
  if (history.undo[history.undo.length - 1] === html) return;
  history.undo.push(html);
  if (history.undo.length > MAX_HISTORY_STEPS) history.undo.shift();
  history.redo = [];
}

function scheduleEditorHistory(editor, delay = 360) {
  const history = getEditorHistory(editor);
  if (!history || history.restoring) return;
  clearTimeout(history.timer);
  history.timer = setTimeout(() => pushEditorHistory(editor), delay);
}

function flushEditorHistory(editor) {
  const history = getEditorHistory(editor);
  if (!history) return;
  clearTimeout(history.timer);
  pushEditorHistory(editor);
}

function restoreEditorHtml(editor, html) {
  const history = getEditorHistory(editor);
  history.restoring = true;
  editor.innerHTML = html;
  setCaretToEnd(editor);
  history.restoring = false;
}

function undoEditor(editor) {
  const history = getEditorHistory(editor);
  if (!history) return;
  clearTimeout(history.timer);

  const currentHtml = editor.innerHTML;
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
  clearTimeout(history.timer);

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
  if (localDuplicate) {
    setTitleHint(`标题可能重复：${localDuplicate.title}`, "warning");
  }

  const result = await checkDuplicateTitle(title);
  if (result.duplicate) {
    setTitleHint(`标题已存在：${result.record.title}`, "warning");
  } else if (!result.error) {
    setTitleHint("标题可用", "ok");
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
    questionHtml: sanitizeRichHtml(elements.questionEditor.innerHTML).trim(),
    answerHtml: sanitizeRichHtml(elements.answerEditor.innerHTML).trim(),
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
  const normalized = String(text || "").replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n");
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

  if (options.selectInserted) setSelectionAroundNodes(target, inserted);
  else if (options.caretInsideLast) setCaretInsideNodeEnd(target, inserted[inserted.length - 1]);
  else setSelectionAfterNode(target, inserted[inserted.length - 1]);

  pushEditorHistory(target);
  return inserted;
}

function replaceSelectionWithHtml(target, html, options = {}) {
  const nodes = nodesFromHtml(html);
  if (!nodes.length) return [];
  return replaceSelectionWithNodes(target, nodes, options);
}

function insertHtmlAtSelection(target, html) {
  return replaceSelectionWithHtml(target, html);
}

function getSelectedText(target) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);
  if (!range || range.collapsed) return "";
  return window.getSelection().toString();
}

function getSelectedLines(target) {
  const text = getSelectedText(target).replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n");
  return text
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean);
}

function htmlForSelectedPlainText(text) {
  const normalized = String(text || "").replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n");
  if (!normalized) return "";
  if (/\n\s*\n/.test(normalized)) return htmlFromPlainText(normalized);
  return escapeHtml(normalized).replace(/\n/g, "<br>");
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
  return {
    rows: Math.min(Math.max(rows, 1), 20),
    cols: Math.min(Math.max(cols, 1), 10),
  };
}

function buildTableHtml(rows, cols) {
  const head = `<tr>${Array.from({ length: cols }, (_, index) => `<th>表头 ${index + 1}</th>`).join("")}</tr>`;
  const bodyRows = Array.from({ length: Math.max(rows - 1, 1) }, () =>
    `<tr>${Array.from({ length: cols }, () => "<td>内容</td>").join("")}</tr>`,
  ).join("");
  return `<table><thead>${head}</thead><tbody>${bodyRows}</tbody></table><p><br></p>`;
}

function insertTable(target) {
  saveSelection(target);
  const raw = prompt("请输入表格尺寸：行数,列数", "3,3");
  if (raw === null) return;
  const size = parseTableSize(raw);
  if (!size) {
    showToast("表格尺寸格式应类似：3,3");
    return;
  }
  if (insertHtmlAtSelection(target, buildTableHtml(size.rows, size.cols)).length) {
    showToast("已插入表格");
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

  if (range.collapsed) {
    replaceSelectionWithHtml(target, buildListHtml([""], ordered), { caretInsideLast: true });
    return;
  }

  const lines = getSelectedLines(target);
  if (!lines.length) {
    showToast("选中内容为空");
    return;
  }
  replaceSelectionWithHtml(target, buildListHtml(lines, ordered), { requireSelection: true, caretInsideLast: true });
}

function insertInlineCode(target) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);
  if (!range) return;

  const selectedText = range.collapsed ? "代码" : window.getSelection().toString();
  const text = selectedText.replace(/\r\n?/g, "\n");
  const inlineText = text.includes("\n") ? text.replace(/\s*\n\s*/g, " ") : text;
  replaceSelectionWithHtml(target, `<code>${escapeHtml(inlineText)}</code>`, { caretInsideLast: true });
}

function insertCodeBlock(target) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);
  if (!range) return;

  const selectedText = range.collapsed ? "// 在这里输入代码" : window.getSelection().toString().replace(/\r\n?/g, "\n");
  replaceSelectionWithHtml(target, `<pre><code>${escapeHtml(selectedText)}</code></pre>`, { caretInsideLast: true });
}

function createLink(target) {
  saveSelection(target);
  restoreSelection(target) || target.focus();
  const selection = window.getSelection();
  const selectedText = selection && selection.rangeCount ? selection.toString() : "";
  const url = prompt("请输入链接 URL：");
  if (!url) return;
  if (!isSafeUrl(url)) {
    showToast("链接格式不安全或不支持");
    return;
  }

  restoreSelection(target) || target.focus();
  const href = escapeAttribute(url.trim());
  const linkText = selectedText.trim() ? htmlForSelectedPlainText(selectedText) : escapeHtml(url.trim());
  replaceSelectionWithHtml(target, `<a href="${href}" target="_blank" rel="noopener noreferrer">${linkText}</a>`, { caretInsideLast: true });
}

function rangeIntersectsNode(range, node) {
  try {
    return range.intersectsNode(node);
  } catch (error) {
    return false;
  }
}

function closestEditableBlock(node, editor) {
  const start = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  if (!start || start === editor) return null;
  return start.closest("p,h2,h3,li,pre,table") || null;
}

function getEditableBlocksInRange(target, range) {
  const selector = "p,h2,h3,li,pre,table";
  const blocks = Array.from(target.querySelectorAll(selector))
    .filter(block => target.contains(block) && rangeIntersectsNode(range, block));

  const filtered = blocks.filter(block => !blocks.some(other => other !== block && other.contains(block)));
  if (filtered.length) return filtered;

  const fallback = closestEditableBlock(range.startContainer, target);
  return fallback ? [fallback] : [];
}

function indentOf(block) {
  const value = Number.parseInt(block.getAttribute("data-indent") || "0", 10);
  return Number.isInteger(value) && value > 0 ? Math.min(value, 6) : 0;
}

function setBlockIndent(block, value) {
  const next = Math.min(Math.max(Number(value) || 0, 0), 6);
  if (next > 0) block.setAttribute("data-indent", String(next));
  else block.removeAttribute("data-indent");
}

function ensureParagraphAtCaret(target, range) {
  const paragraph = document.createElement("p");
  paragraph.innerHTML = "<br>";
  range.insertNode(paragraph);
  setCaretInsideNodeEnd(target, paragraph);
  return paragraph;
}

function adjustIndent(target, delta) {
  restoreSelection(target) || target.focus();
  const range = getSelectionRangeInEditor(target);
  if (!range) return;

  let blocks = getEditableBlocksInRange(target, range);
  if (!blocks.length && range.collapsed) {
    blocks = [ensureParagraphAtCaret(target, range)];
  }

  if (!blocks.length) {
    showToast("请先选中要缩进的行，或把光标放到要缩进的行内");
    return;
  }

  flushEditorHistory(target);
  blocks.forEach(block => setBlockIndent(block, indentOf(block) + delta));
  setSelectionAroundNodes(target, blocks);
  pushEditorHistory(target);
}

function increaseIndent(target) {
  adjustIndent(target, 1);
}

function decreaseIndent(target) {
  adjustIndent(target, -1);
}

function runCommand(button) {
  const toolbar = button.closest(".toolbar");
  const target = document.getElementById(toolbar.dataset.target);
  restoreSelection(target) || target.focus();

  const block = button.dataset.block;
  const command = button.dataset.command;

  if (command === "clearFormat") {
    clearSelectedFormat(target);
    return;
  }

  if (command === "insertTable") {
    insertTable(target);
    return;
  }

  if (command === "insertUnorderedList") {
    applyListToSelection(target, false);
    return;
  }

  if (command === "insertOrderedList") {
    applyListToSelection(target, true);
    return;
  }

  if (command === "inlineCode") {
    insertInlineCode(target);
    return;
  }

  if (command === "codeBlock") {
    insertCodeBlock(target);
    return;
  }

  if (command === "indent") {
    increaseIndent(target);
    return;
  }

  if (command === "outdent") {
    decreaseIndent(target);
    return;
  }

  if (command === "createLink") {
    createLink(target);
    return;
  }

  if (block) {
    document.execCommand("formatBlock", false, block);
    requestAnimationFrame(() => {
      saveSelection(target);
      pushEditorHistory(target);
    });
    return;
  }

  document.execCommand(command, false, null);
  requestAnimationFrame(() => {
    saveSelection(target);
    pushEditorHistory(target);
  });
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
  editor.addEventListener("input", () => {
    saveSelection(editor);
    scheduleEditorHistory(editor);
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

  document.addEventListener("selectionchange", handleDocumentSelectionChange);
  [elements.questionEditor, elements.answerEditor].forEach(bindEditor);
}

bindEvents();
setEditor(null);
loadRecords();
