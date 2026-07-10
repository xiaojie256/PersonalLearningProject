const state = {
  currentId: null,
  searchTimer: null,
  records: [],
};

const $ = (selector) => document.querySelector(selector);

const elements = {
  searchInput: $('#searchInput'),
  categoryFilter: $('#categoryFilter'),
  tagFilter: $('#tagFilter'),
  recordList: $('#recordList'),
  newButton: $('#newButton'),
  saveButton: $('#saveButton'),
  deleteButton: $('#deleteButton'),
  editorTitle: $('#editorTitle'),
  titleInput: $('#titleInput'),
  categoryInput: $('#categoryInput'),
  tagsInput: $('#tagsInput'),
  questionEditor: $('#questionEditor'),
  answerEditor: $('#answerEditor'),
  toast: $('#toast'),
};

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('show');
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => elements.toast.classList.remove('show'), 1800);
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeTagsInput(value) {
  return String(value || '')
    .split(/[，,\s]+/)
    .map(item => item.trim())
    .filter(Boolean);
}

function setEditor(record) {
  state.currentId = record?.id || null;
  elements.editorTitle.textContent = state.currentId ? '编辑记录' : '新建记录';
  elements.titleInput.value = record?.title || '';
  elements.categoryInput.value = record?.category || '';
  elements.tagsInput.value = (record?.tags || []).join(', ');
  elements.questionEditor.innerHTML = record?.questionHtml || '';
  elements.answerEditor.innerHTML = record?.answerHtml || '';
  elements.deleteButton.disabled = !state.currentId;
}

function renderFilters(categories, tags) {
  const currentCategory = elements.categoryFilter.value;
  const currentTag = elements.tagFilter.value;

  elements.categoryFilter.innerHTML = '<option value="">全部分类</option>' + categories.map(item => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`).join('');
  elements.tagFilter.innerHTML = '<option value="">全部标签</option>' + tags.map(item => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`).join('');

  elements.categoryFilter.value = currentCategory;
  elements.tagFilter.value = currentTag;
}

function renderRecordList(records, total) {
  if (!records.length) {
    elements.recordList.innerHTML = '<p class="empty-state">暂无记录。点击“新建记录”开始录入。</p>';
    return;
  }

  elements.recordList.innerHTML = `
    <p class="result-count">共 ${total} 条</p>
    ${records.map(record => `
      <button class="record-card ${record.id === state.currentId ? 'active' : ''}" data-id="${record.id}" type="button">
        <strong>${escapeHtml(record.title)}</strong>
        <span>${escapeHtml(record.category || '未分类')}</span>
        <small>${escapeHtml((record.tags || []).join(' / '))}</small>
      </button>
    `).join('')}
  `;
}

async function loadRecords() {
  const params = new URLSearchParams({
    q: elements.searchInput.value.trim(),
    category: elements.categoryFilter.value,
    tag: elements.tagFilter.value,
    limit: '50',
    offset: '0',
  });

  const response = await fetch(`/api/knowledge?${params.toString()}`);
  const data = await response.json();
  state.records = data.items || [];
  renderFilters(data.categories || [], data.tags || []);
  renderRecordList(state.records, data.total || 0);
}

async function openRecord(id) {
  const response = await fetch(`/api/knowledge/${id}`);
  if (!response.ok) {
    showToast('读取失败');
    return;
  }
  const record = await response.json();
  setEditor(record);
  await loadRecords();
}

async function saveRecord() {
  const payload = {
    title: elements.titleInput.value.trim(),
    category: elements.categoryInput.value.trim(),
    tags: normalizeTagsInput(elements.tagsInput.value),
    questionHtml: elements.questionEditor.innerHTML.trim(),
    answerHtml: elements.answerEditor.innerHTML.trim(),
  };

  if (!payload.questionHtml && !payload.answerHtml && !payload.title) {
    showToast('请先输入内容');
    return;
  }

  const url = state.currentId ? `/api/knowledge/${state.currentId}` : '/api/knowledge';
  const method = state.currentId ? 'PUT' : 'POST';
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    showToast('保存失败');
    return;
  }

  const result = await response.json();
  state.currentId = result.id;
  showToast('已保存到本地 HTML 文件');
  await openRecord(result.id);
}

async function deleteRecord() {
  if (!state.currentId) return;
  const confirmed = window.confirm('确定删除这条记录吗？对应的 question.html 和 answer.html 也会删除。');
  if (!confirmed) return;

  const response = await fetch(`/api/knowledge/${state.currentId}`, { method: 'DELETE' });
  if (!response.ok) {
    showToast('删除失败');
    return;
  }
  showToast('已删除');
  setEditor(null);
  await loadRecords();
}

function runCommand(button) {
  const toolbar = button.closest('.toolbar');
  const target = document.getElementById(toolbar.dataset.target);
  target.focus();

  const block = button.dataset.block;
  const command = button.dataset.command;

  if (block) {
    document.execCommand('formatBlock', false, block);
    return;
  }

  if (command === 'createLink') {
    const url = window.prompt('请输入链接 URL：');
    if (url) document.execCommand('createLink', false, url);
    return;
  }

  document.execCommand(command, false, null);
}

function bindEvents() {
  elements.newButton.addEventListener('click', () => setEditor(null));
  elements.saveButton.addEventListener('click', saveRecord);
  elements.deleteButton.addEventListener('click', deleteRecord);

  elements.recordList.addEventListener('click', (event) => {
    const card = event.target.closest('.record-card');
    if (card) openRecord(card.dataset.id);
  });

  [elements.searchInput, elements.categoryFilter, elements.tagFilter].forEach(input => {
    input.addEventListener('input', () => {
      window.clearTimeout(state.searchTimer);
      state.searchTimer = window.setTimeout(loadRecords, 220);
    });
    input.addEventListener('change', loadRecords);
  });

  document.querySelectorAll('.toolbar button').forEach(button => {
    button.addEventListener('click', () => runCommand(button));
  });
}

bindEvents();
setEditor(null);
loadRecords();
