const $ = (selector) => document.querySelector(selector);

const state = {
  studyState: { isStudying: false, startAt: null, note: "" },
  records: [],
  stats: { daily: {} },
  notes: {},
  calendarCursor: new Date(),
  searchTimer: null,
};

const elements = {
  statusLine: $("#statusLine"),
  timerTime: $("#timerTime"),
  activeNote: $("#activeNote"),
  startButton: $("#startButton"),
  stopButton: $("#stopButton"),
  saveNoteButton: $("#saveNoteButton"),
  refreshButton: $("#refreshButton"),
  todayStat: $("#todayStat"),
  weekStat: $("#weekStat"),
  totalStat: $("#totalStat"),
  countStat: $("#countStat"),
  chart: $("#chart"),
  recordSearch: $("#recordSearch"),
  fromDate: $("#fromDate"),
  toDate: $("#toDate"),
  recordList: $("#recordList"),
  calendarTitle: $("#calendarTitle"),
  calendarGrid: $("#calendarGrid"),
  prevMonth: $("#prevMonth"),
  nextMonth: $("#nextMonth"),
  editDialog: $("#editDialog"),
  editId: $("#editId"),
  editStart: $("#editStart"),
  editEnd: $("#editEnd"),
  editNote: $("#editNote"),
  saveEdit: $("#saveEdit"),
  toast: $("#toast"),
};

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => elements.toast.classList.remove("show"), 1800);
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function pad(value) { return String(value).padStart(2, "0"); }

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(Number(ms || 0) / 1000));
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function formatHours(ms) {
  const hours = Number(ms || 0) / 3600000;
  if (hours < 0.05) return `${Math.round(Number(ms || 0) / 60000)}m`;
  return `${hours.toFixed(hours >= 10 ? 1 : 2)}h`;
}

function formatDateTime(value) {
  if (!value) return "-";
  const d = new Date(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toDatetimeLocal(value) {
  const d = new Date(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDatetimeLocal(value) {
  return new Date(value).toISOString();
}

function ymd(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "请求失败");
  return data;
}

function updateTimerView() {
  const s = state.studyState;
  elements.startButton.disabled = !!s.isStudying;
  elements.stopButton.disabled = !s.isStudying;
  elements.saveNoteButton.disabled = !s.isStudying;

  if (s.isStudying && s.startAt) {
    const elapsed = Date.now() - new Date(s.startAt).getTime();
    elements.timerTime.textContent = formatDuration(elapsed);
    elements.statusLine.textContent = `正在学习，开始于 ${formatDateTime(s.startAt)}`;
  } else {
    elements.timerTime.textContent = "00:00:00";
    elements.statusLine.textContent = "当前未开始计时。填写备注后点击“开始学习”。";
  }
}

async function loadState() {
  state.studyState = await requestJson("/api/study/state");
  elements.activeNote.value = state.studyState.note || "";
  updateTimerView();
}

async function startStudy() {
  state.studyState = await requestJson("/api/study/start", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ note: elements.activeNote.value }),
  });
  showToast("已开始学习");
  updateTimerView();
}

async function stopStudy() {
  const record = await requestJson("/api/study/stop", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ note: elements.activeNote.value }),
  });
  state.studyState = { isStudying: false, startAt: null, note: "" };
  elements.activeNote.value = "";
  showToast(`已保存：${formatDuration(record.durationMs)}`);
  await refreshAll();
}

async function saveActiveNote() {
  state.studyState = await requestJson("/api/study/state", {
    method: "PUT",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ note: elements.activeNote.value }),
  });
  showToast("已暂存备注");
}

async function loadRecords() {
  const params = new URLSearchParams({
    q: elements.recordSearch.value.trim(),
    from: elements.fromDate.value,
    to: elements.toDate.value,
    limit: "120",
  });
  const data = await requestJson(`/api/study/logs?${params.toString()}`);
  state.records = data.items || [];
  renderRecords();
}

async function loadStats() {
  state.stats = await requestJson("/api/study/stats");
  renderStats();
  renderCalendar();
}

async function loadNotes() {
  state.notes = await requestJson("/api/calendar-notes");
  renderCalendar();
}

function setStatText(element, value) {
  element.textContent = value;
  element.title = value;
}

function safeDurationMs(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function renderStats() {
  setStatText(elements.todayStat, formatHours(state.stats.todayMs));
  setStatText(elements.weekStat, formatHours(state.stats.weekMs));
  setStatText(elements.totalStat, formatHours(state.stats.totalMs));
  setStatText(elements.countStat, String(state.stats.count || 0));

  const chartDays = 14;
  const days = [];
  const today = new Date();
  for (let i = chartDays - 1; i >= 0; i -= 1) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = ymd(d);
    days.push({
      key,
      label: `${d.getMonth() + 1}/${d.getDate()}`,
      value: safeDurationMs(state.stats.daily?.[key]),
    });
  }

  const max = Math.max(...days.map(item => item.value), 1);
  elements.chart.style.setProperty('--chart-columns', String(chartDays));
  elements.chart.innerHTML = days.map(item => {
    const heightPercent = item.value > 0 ? Math.max(2, Math.min(100, item.value / max * 100)) : 0;
    const title = `${item.key}：${formatHours(item.value)}`;
    return `
      <div class="bar-wrap" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">
        <div class="bar-track">
          <div class="bar ${item.value > 0 ? '' : 'bar-empty'}" style="--bar-height:${heightPercent.toFixed(2)}%"></div>
        </div>
        <span class="bar-label">${escapeHtml(item.label)}</span>
      </div>
    `;
  }).join('');
}

function renderRecords() {
  if (!state.records.length) {
    elements.recordList.innerHTML = '<p class="empty-state">暂无学习记录。</p>';
    return;
  }

  elements.recordList.innerHTML = state.records.map(record => `
    <article class="study-record" data-id="${escapeHtml(record.id)}">
      <header>
        <div>
          <strong>${formatDateTime(record.startAt)} - ${formatDateTime(record.endAt)}</strong>
          <div class="record-meta">时长：${formatDuration(record.durationMs)}</div>
        </div>
        <div class="record-actions">
          <button class="tiny-button edit-record" type="button">编辑</button>
          <button class="tiny-button delete-record" type="button">删除</button>
        </div>
      </header>
      <pre>${escapeHtml(record.note || "无备注")}</pre>
    </article>
  `).join("");
}

function openEditDialog(id) {
  const record = state.records.find(item => item.id === id);
  if (!record) return;
  elements.editId.value = record.id;
  elements.editStart.value = toDatetimeLocal(record.startAt);
  elements.editEnd.value = toDatetimeLocal(record.endAt);
  elements.editNote.value = record.note || "";
  elements.editDialog.showModal();
}

async function saveEdit() {
  const id = elements.editId.value;
  await requestJson(`/api/study/logs/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      startAt: fromDatetimeLocal(elements.editStart.value),
      endAt: fromDatetimeLocal(elements.editEnd.value),
      note: elements.editNote.value,
    }),
  });
  elements.editDialog.close();
  showToast("已修改记录");
  await refreshAll();
}

async function deleteRecord(id) {
  if (!confirm("确定删除这条学习记录吗？")) return;
  await requestJson(`/api/study/logs/${encodeURIComponent(id)}`, { method: "DELETE" });
  showToast("已删除记录");
  await refreshAll();
}

function renderCalendar() {
  const cursor = state.calendarCursor;
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  elements.calendarTitle.textContent = `${year} 年 ${month + 1} 月`;

  const heads = ["一", "二", "三", "四", "五", "六", "日"].map(day => `<div class="calendar-head">${day}</div>`).join("");
  const first = new Date(year, month, 1);
  const startOffset = (first.getDay() + 6) % 7;
  const start = new Date(year, month, 1 - startOffset);
  const todayKey = ymd(new Date());
  const cells = [];

  for (let i = 0; i < 42; i += 1) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = ymd(d);
    const outside = d.getMonth() !== month;
    const duration = state.stats.daily?.[key] || 0;
    const note = state.notes[key] || "";
    cells.push(`
      <div class="calendar-day ${outside ? "outside" : ""} ${key === todayKey ? "today" : ""} ${note ? "has-note" : ""}" title="${escapeHtml(note)}">
        <button data-date="${key}" type="button">${d.getDate()}</button>
        <small>${duration ? formatHours(duration) : ""}</small>
      </div>
    `);
  }
  elements.calendarGrid.innerHTML = heads + cells.join("");
}

async function editCalendarNote(date) {
  const current = state.notes[date] || "";
  const note = prompt(`${date} 的日历备注：`, current);
  if (note === null) return;
  await requestJson(`/api/calendar-notes/${date}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ note }),
  });
  showToast("日历备注已保存");
  await loadNotes();
}

async function refreshAll() {
  await Promise.all([loadState(), loadRecords(), loadStats(), loadNotes()]);
}

function bindEvents() {
  elements.startButton.addEventListener("click", () => startStudy().catch(error => showToast(error.message)));
  elements.stopButton.addEventListener("click", () => stopStudy().catch(error => showToast(error.message)));
  elements.saveNoteButton.addEventListener("click", () => saveActiveNote().catch(error => showToast(error.message)));
  elements.refreshButton.addEventListener("click", () => refreshAll().catch(error => showToast(error.message)));
  elements.saveEdit.addEventListener("click", () => saveEdit().catch(error => showToast(error.message)));

  [elements.recordSearch, elements.fromDate, elements.toDate].forEach(input => {
    input.addEventListener("input", () => {
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(() => loadRecords().catch(error => showToast(error.message)), 220);
    });
    input.addEventListener("change", () => loadRecords().catch(error => showToast(error.message)));
  });

  elements.recordList.addEventListener("click", (event) => {
    const card = event.target.closest(".study-record");
    if (!card) return;
    if (event.target.closest(".edit-record")) openEditDialog(card.dataset.id);
    if (event.target.closest(".delete-record")) deleteRecord(card.dataset.id).catch(error => showToast(error.message));
  });

  elements.prevMonth.addEventListener("click", () => {
    state.calendarCursor.setMonth(state.calendarCursor.getMonth() - 1);
    renderCalendar();
  });
  elements.nextMonth.addEventListener("click", () => {
    state.calendarCursor.setMonth(state.calendarCursor.getMonth() + 1);
    renderCalendar();
  });
  elements.calendarGrid.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-date]");
    if (button) editCalendarNote(button.dataset.date).catch(error => showToast(error.message));
  });
}

bindEvents();
refreshAll().catch(error => showToast(error.message));
setInterval(updateTimerView, 1000);
