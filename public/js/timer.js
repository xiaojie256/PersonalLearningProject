const timerState = {
  isStudying: false,
  startAt: null,
  note: "",
  records: [],
  stats: {
    todayMs: 0,
    weekMs: 0,
    totalMs: 0,
    count: 0,
    daily: {},
  },
  calendarNotes: {},
  calendarCursor: new Date(),
  tickTimer: null,
  searchTimer: null,
};

const $ = (selector) => document.querySelector(selector);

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
  if (!elements.toast) {
    console.log(message);
    return;
  }
  elements.toast.textContent = message;
  elements.toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => elements.toast.classList.remove("show"), 1900);
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function ymd(dateValue) {
  const date = dateValue instanceof Date ? dateValue : new Date(dateValue);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatDateTime(dateValue) {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return "-";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function toDatetimeLocalValue(dateValue) {
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function fromDatetimeLocalValue(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function formatDuration(ms, options = {}) {
  const value = Math.max(0, Number(ms || 0));
  const totalSeconds = Math.floor(value / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (options.clock) return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  if (hours <= 0 && minutes <= 0) return `${seconds}s`;
  if (hours <= 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

function setButtonState() {
  if (elements.startButton) elements.startButton.disabled = timerState.isStudying;
  if (elements.stopButton) elements.stopButton.disabled = !timerState.isStudying;
  if (elements.saveNoteButton) elements.saveNoteButton.disabled = !timerState.isStudying;
}

function updateTimerDisplay() {
  const startTime = timerState.startAt ? new Date(timerState.startAt).getTime() : 0;
  const elapsed = timerState.isStudying && startTime ? Date.now() - startTime : 0;

  if (elements.timerTime) elements.timerTime.textContent = formatDuration(elapsed, { clock: true });

  if (elements.statusLine) {
    elements.statusLine.textContent = timerState.isStudying
      ? `正在学习中，开始于 ${formatDateTime(timerState.startAt)}`
      : "当前没有正在进行的学习计时。";
  }

  setButtonState();
}

function startTicker() {
  clearInterval(timerState.tickTimer);
  updateTimerDisplay();
  timerState.tickTimer = setInterval(updateTimerDisplay, 1000);
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    cache: "no-store",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json; charset=utf-8" } : {}),
      ...(options.headers || {}),
    },
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || `请求失败：${response.status}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

async function loadState() {
  try {
    const state = await requestJson("/api/study/state");
    timerState.isStudying = Boolean(state.isStudying);
    timerState.startAt = state.startAt || null;
    timerState.note = state.note || "";
    if (elements.activeNote) elements.activeNote.value = timerState.note;
  } catch (error) {
    if (elements.statusLine) elements.statusLine.textContent = "状态读取失败，请检查 Node 服务或控制台错误。";
    showToast("计时状态读取失败");
    console.error(error);
  }
  startTicker();
}

async function startStudy() {
  try {
    const state = await requestJson("/api/study/start", {
      method: "POST",
      body: JSON.stringify({ note: elements.activeNote?.value || "" }),
    });
    timerState.isStudying = Boolean(state.isStudying);
    timerState.startAt = state.startAt || null;
    timerState.note = state.note || "";
    showToast("已开始学习");
    startTicker();
  } catch (error) {
    showToast(error.message || "开始失败");
    console.error(error);
  }
}

async function stopStudy() {
  if (!timerState.isStudying) return;
  try {
    await requestJson("/api/study/stop", {
      method: "POST",
      body: JSON.stringify({ note: elements.activeNote?.value || "" }),
    });
    timerState.isStudying = false;
    timerState.startAt = null;
    timerState.note = "";
    if (elements.activeNote) elements.activeNote.value = "";
    showToast("已结束并保存");
    await refreshAll();
    startTicker();
  } catch (error) {
    showToast(error.message || "保存失败");
    console.error(error);
  }
}

async function saveActiveNote() {
  if (!timerState.isStudying) return;
  try {
    const state = await requestJson("/api/study/state", {
      method: "PUT",
      body: JSON.stringify({ note: elements.activeNote?.value || "" }),
    });
    timerState.note = state.note || "";
    showToast("备注已暂存");
  } catch (error) {
    showToast(error.message || "暂存失败");
    console.error(error);
  }
}

function renderStats() {
  if (elements.todayStat) elements.todayStat.textContent = formatDuration(timerState.stats.todayMs);
  if (elements.weekStat) elements.weekStat.textContent = formatDuration(timerState.stats.weekMs);
  if (elements.totalStat) elements.totalStat.textContent = formatDuration(timerState.stats.totalMs);
  if (elements.countStat) elements.countStat.textContent = String(timerState.stats.count || 0);
}

function lastNDays(count) {
  const result = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let index = count - 1; index >= 0; index -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - index);
    result.push(date);
  }
  return result;
}

function renderChart() {
  if (!elements.chart) return;
  const days = lastNDays(14);
  const values = days.map((date) => Number(timerState.stats.daily?.[ymd(date)] || 0));
  const maxValue = Math.max(...values, 1);
  elements.chart.style.setProperty("--chart-columns", String(days.length));

  elements.chart.innerHTML = days.map((date, index) => {
    const value = values[index];
    const percent = value > 0 ? Math.max(4, Math.round((value / maxValue) * 100)) : 0;
    const label = `${date.getMonth() + 1}/${date.getDate()}`;
    const title = `${ymd(date)}：${formatDuration(value)}`;

    return `
      <div class="bar-wrap" title="${escapeHtml(title)}">
        <div class="bar-track">
          <div class="bar ${value ? "" : "bar-empty"}" style="--bar-height:${percent}%"></div>
        </div>
        <div class="bar-label">${escapeHtml(label)}</div>
      </div>
    `;
  }).join("");
}

async function loadStats() {
  try {
    timerState.stats = await requestJson("/api/study/stats");
  } catch (error) {
    showToast("统计读取失败");
    console.error(error);
  }
  renderStats();
  renderChart();
}

function recordQueryString() {
  const params = new URLSearchParams({ limit: "80", offset: "0" });
  const q = elements.recordSearch?.value?.trim();
  const from = elements.fromDate?.value;
  const to = elements.toDate?.value;
  if (q) params.set("q", q);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  return params.toString();
}

function renderRecords() {
  if (!elements.recordList) return;

  if (!timerState.records.length) {
    elements.recordList.innerHTML = '<p class="empty-state">暂无学习记录。结束一次学习后会显示在这里。</p>';
    return;
  }

  elements.recordList.innerHTML = timerState.records.map((record) => `
    <article class="study-record" data-id="${escapeHtml(record.id)}">
      <header>
        <div>
          <strong>${escapeHtml(formatDateTime(record.startAt))} - ${escapeHtml(formatDateTime(record.endAt))}</strong>
          <div class="record-meta">时长：${escapeHtml(formatDuration(record.durationMs))}</div>
        </div>
        <div class="record-actions">
          <button class="tiny-button" data-action="edit" type="button">编辑</button>
          <button class="tiny-button" data-action="delete" type="button">删除</button>
        </div>
      </header>
      <pre>${escapeHtml(record.note || "无备注")}</pre>
    </article>
  `).join("");
}

async function loadRecords() {
  try {
    const data = await requestJson(`/api/study/logs?${recordQueryString()}`);
    timerState.records = Array.isArray(data.items) ? data.items : [];
  } catch (error) {
    showToast("学习记录读取失败");
    console.error(error);
  }
  renderRecords();
}

function openEditRecord(id) {
  const record = timerState.records.find((item) => item.id === id);
  if (!record || !elements.editDialog) return;

  elements.editId.value = record.id;
  elements.editStart.value = toDatetimeLocalValue(record.startAt);
  elements.editEnd.value = toDatetimeLocalValue(record.endAt);
  elements.editNote.value = record.note || "";
  elements.editDialog.showModal();
}

async function saveEditedRecord() {
  const id = elements.editId?.value;
  if (!id) return;

  const startAt = fromDatetimeLocalValue(elements.editStart?.value);
  const endAt = fromDatetimeLocalValue(elements.editEnd?.value);
  if (!startAt || !endAt) {
    showToast("请填写有效的开始和结束时间");
    return;
  }
  if (new Date(endAt).getTime() < new Date(startAt).getTime()) {
    showToast("结束时间不能早于开始时间");
    return;
  }

  try {
    await requestJson(`/api/study/logs/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify({ startAt, endAt, note: elements.editNote?.value || "" }),
    });
    elements.editDialog?.close();
    showToast("记录已更新");
    await refreshAll();
  } catch (error) {
    showToast(error.message || "更新失败");
    console.error(error);
  }
}

async function deleteRecord(id) {
  const confirmed = confirm("确定删除这条学习记录吗？");
  if (!confirmed) return;

  try {
    await requestJson(`/api/study/logs/${encodeURIComponent(id)}`, { method: "DELETE" });
    showToast("记录已删除");
    await refreshAll();
  } catch (error) {
    showToast(error.message || "删除失败");
    console.error(error);
  }
}

async function loadCalendarNotes() {
  try {
    timerState.calendarNotes = await requestJson("/api/calendar-notes");
  } catch (error) {
    timerState.calendarNotes = {};
    console.error(error);
  }
}

function monthRange(cursor) {
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const start = new Date(first);
  start.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  const cells = [];
  for (let index = 0; index < 42; index += 1) {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    cells.push(date);
  }
  return cells;
}

function renderCalendar() {
  if (!elements.calendarGrid) return;

  const cursor = timerState.calendarCursor;
  if (elements.calendarTitle) elements.calendarTitle.textContent = `${cursor.getFullYear()}年${cursor.getMonth() + 1}月`;

  const todayKey = ymd(new Date());
  const weekHeads = ["一", "二", "三", "四", "五", "六", "日"];
  const heads = weekHeads.map((item) => `<div class="calendar-head">${item}</div>`).join("");

  const days = monthRange(cursor).map((date) => {
    const key = ymd(date);
    const isCurrentMonth = date.getMonth() === cursor.getMonth();
    const duration = Number(timerState.stats.daily?.[key] || 0);
    const note = timerState.calendarNotes?.[key] || "";
    const classes = [
      "calendar-day",
      isCurrentMonth ? "" : "outside",
      key === todayKey ? "today" : "",
      note ? "has-note" : "",
    ].filter(Boolean).join(" ");

    return `
      <div class="${classes}" title="${escapeHtml(note)}">
        <button data-date="${key}" type="button">${date.getDate()}</button>
        <small>${duration ? escapeHtml(formatDuration(duration)) : ""}</small>
      </div>
    `;
  }).join("");

  elements.calendarGrid.innerHTML = heads + days;
}

async function editCalendarNote(date) {
  const oldNote = timerState.calendarNotes?.[date] || "";
  const nextNote = prompt(`${date} 的日历备注：`, oldNote);
  if (nextNote === null) return;

  try {
    const result = await requestJson(`/api/calendar-notes/${date}`, {
      method: "PUT",
      body: JSON.stringify({ note: nextNote }),
    });
    if (result.note) timerState.calendarNotes[date] = result.note;
    else delete timerState.calendarNotes[date];
    showToast("日历备注已保存");
    renderCalendar();
  } catch (error) {
    showToast(error.message || "日历备注保存失败");
    console.error(error);
  }
}

async function refreshAll() {
  await Promise.all([loadStats(), loadRecords(), loadCalendarNotes()]);
  renderCalendar();
}

function bindEvents() {
  elements.startButton?.addEventListener("click", startStudy);
  elements.stopButton?.addEventListener("click", stopStudy);
  elements.saveNoteButton?.addEventListener("click", saveActiveNote);
  elements.refreshButton?.addEventListener("click", async () => {
    await loadState();
    await refreshAll();
    showToast("已刷新");
  });

  [elements.recordSearch, elements.fromDate, elements.toDate].forEach((input) => {
    input?.addEventListener("input", () => {
      clearTimeout(timerState.searchTimer);
      timerState.searchTimer = setTimeout(loadRecords, 220);
    });
    input?.addEventListener("change", loadRecords);
  });

  elements.recordList?.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    const article = event.target.closest(".study-record");
    if (!button || !article) return;
    const id = article.dataset.id;
    if (button.dataset.action === "edit") openEditRecord(id);
    if (button.dataset.action === "delete") deleteRecord(id);
  });

  elements.saveEdit?.addEventListener("click", saveEditedRecord);

  elements.prevMonth?.addEventListener("click", () => {
    timerState.calendarCursor.setMonth(timerState.calendarCursor.getMonth() - 1);
    renderCalendar();
  });

  elements.nextMonth?.addEventListener("click", () => {
    timerState.calendarCursor.setMonth(timerState.calendarCursor.getMonth() + 1);
    renderCalendar();
  });

  elements.calendarGrid?.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-date]");
    if (button) editCalendarNote(button.dataset.date);
  });

  window.addEventListener("beforeunload", () => {
    if (!timerState.isStudying || !elements.activeNote) return;
    const payload = JSON.stringify({ note: elements.activeNote.value || "" });
    navigator.sendBeacon?.("/api/study/state", new Blob([payload], { type: "application/json" }));
  });
}

async function initTimer() {
  bindEvents();
  await loadState();
  await refreshAll();
}

initTimer();
