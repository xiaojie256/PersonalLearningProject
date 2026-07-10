const state = {
  currentId: null,
  searchTimer: null,
  titleCheckTimer: null,
  records: [],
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
  tagsInput: $("#tagsInput"),
  questionEditor: $("#questionEditor"),
  answerEditor: $("#answerEditor"),
  toast: $("#toast"),
};

const ALLOWED_TAGS = new Set([
  "a", "b", "blockquote", "br", "code", "em", "h2", "h3", "i", "li", "ol", "p", "pre", "strong", "u", "ul",
]);
const BLOCK_TAGS = new Set(["blockquote", "h2", "h3", "li", "ol", "p", "pre", "ul"]);
const DANGEROUS_TAGS = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "meta", "link"]);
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

function cleanNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent.replace(/\u00a0/g, " ");
    return document.createTextNode(text);
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return null;

  const rawTag = node.tagName.toLowerCase();
  if (DANGEROUS_TAGS.has(rawTag)) return document.createDocumentFragment();

  let tag = TAG_MAP.get(rawTag) || rawTag;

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

  appendCleanChildren(node, element);

  if (BLOCK_TAGS.has(tag) && !element.textContent.trim() && !element.querySelector("br,img")) {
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

function normalizeEditor(editor) {
  editor.innerHTML = sanitizeRichHtml(editor.innerHTML);
}

function setCaretToEnd(element) {
  element.focus();
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function setTitleHint(message = "", tone = "") {
  if (!elements.titleHint) return;
  elements.titleHint.textContent = message;
  elements.titleHint.className = `field-hint ${tone}`.trim();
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
  setTitleHint("");
  scheduleTitleCheck(0);
}

function restoreSelectValue(select, value) {
  select.value = value;
  if (select.value !== value) select.value = "";
}

function renderFilters(categories, tags) {
  const currentCategory = elements.categoryFilter.value;
  const currentTag = elements.tagFilter.value;
  elements.categoryFilter.innerHTML = '<option value="">全部分类</option>' + categories.map(item => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`).join("");
  elements.tagFilter.innerHTML = '<option value="">全部标签</option>' + tags.map(item => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`).join("");
  restoreSelectValue(elements.categoryFilter, currentCategory);
  restoreSelectValue(elements.tagFilter, currentTag);
}

function renderRecordList(records, total) {
  if (!records.length) {
    elements.recordList.innerHTML = '<p class="empty-state">暂无记录。点击“新建记录”开始录入。</p>';
    return;
  }

  elements.recordList.innerHTML = `
    <p class="result-count">共 ${total} 条</p>
    ${records.map(record => `
      <button class="record-card ${record.id === state.currentId ? "active" : ""}" data-id="${escapeHtml(record.id)}" type="button">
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
  normalizeEditor(elements.questionEditor);
  normalizeEditor(elements.answerEditor);

  return {
    title: elements.titleInput.value.trim(),
    category: elements.categoryInput.value.trim(),
    tags: normalizeTagsInput(elements.tagsInput.value),
    questionHtml: elements.questionEditor.innerHTML.trim(),
    answerHtml: elements.answerEditor.innerHTML.trim(),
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

function runCommand(button) {
  const toolbar = button.closest(".toolbar");
  const target = document.getElementById(toolbar.dataset.target);
  target.focus();

  const block = button.dataset.block;
  const command = button.dataset.command;

  if (command === "clearFormat") {
    target.innerHTML = htmlFromPlainText(target.innerText || target.textContent || "");
    setCaretToEnd(target);
    showToast("已恢复为统一正文样式");
    return;
  }

  if (block) {
    document.execCommand("formatBlock", false, block);
    normalizeEditor(target);
    setCaretToEnd(target);
    return;
  }

  if (command === "createLink") {
    const url = prompt("请输入链接 URL：");
    if (url && isSafeUrl(url)) document.execCommand("createLink", false, url);
    else if (url) showToast("链接格式不安全或不支持");
    normalizeEditor(target);
    return;
  }

  document.execCommand(command, false, null);
}

function handlePaste(event) {
  const editor = event.currentTarget;
  event.preventDefault();

  const clipboard = event.clipboardData || window.clipboardData;
  const html = clipboard?.getData("text/html") || "";
  const text = clipboard?.getData("text/plain") || "";
  const cleaned = html ? sanitizeRichHtml(html) : htmlFromPlainText(text);

  document.execCommand("insertHTML", false, cleaned || escapeHtml(text));
  normalizeEditor(editor);
}

function bindEditor(editor) {
  editor.addEventListener("paste", handlePaste);
  editor.addEventListener("blur", () => normalizeEditor(editor));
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

  document.querySelectorAll(".toolbar button").forEach(button => button.addEventListener("click", () => runCommand(button)));
  [elements.questionEditor, elements.answerEditor].forEach(bindEditor);
}

bindEvents();
setEditor(null);
loadRecords();
