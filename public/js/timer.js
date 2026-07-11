const timerState = {
  isStudying: false,
  startAt: null,
  note: "",
  sessionId: null,
  records: [],
  recordsTotal: 0,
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
  noteSaveTimer: null,
  operationBusy: false,
  stateRequestId: 0,
  recordsRequestId: 0,
  recordsAbortController: null,
  lastSavedNote: "",
  noteSaveQueue: Promise.resolve(),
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

function setOperationBusy(value) {
  timerState.operationBusy = Boolean(value);
  setButtonState();
}

function setButtonState() {
  if (elements.startButton) {
    elements.startButton.disabled = timerState.operationBusy || timerState.isStudying;
  }
  if (elements.stopButton) {
    elements.stopButton.disabled = timerState.operationBusy || !timerState.isStudying;
  }
  if (elements.saveNoteButton) {
    elements.saveNoteButton.disabled = timerState.operationBusy || !timerState.isStudying;
  }
  if (elements.activeNote) {
    elements.activeNote.disabled = timerState.operationBusy;
  }
}

function updateTimerDisplay() {
  const startTime = timerState.startAt ? new Date(timerState.startAt).getTime() : 0;
  const validStart = Number.isFinite(startTime) && startTime > 0;
  const elapsed = timerState.isStudying && validStart ? Math.max(0, Date.now() - startTime) : 0;

  if (elements.timerTime) {
    elements.timerTime.textContent = formatDuration(elapsed, { clock: true });
  }

  if (elements.statusLine) {
    if (timerState.isStudying && validStart) {
      elements.statusLine.textContent = `正在学习中，开始于 ${formatDateTime(timerState.startAt)}`;
    } else if (timerState.isStudying) {
      elements.statusLine.textContent = "计时状态异常：开始时间无效，请刷新或检查数据文件。";
    } else {
      elements.statusLine.textContent = "当前没有正在进行的学习计时。";
    }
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

function applyStudyState(state) {
  timerState.isStudying = Boolean(state?.isStudying);
  timerState.startAt = state?.startAt || null;
  timerState.note = state?.note || "";
  timerState.sessionId = state?.sessionId || null;
  timerState.lastSavedNote = timerState.note;
  if (elements.activeNote) elements.activeNote.value = timerState.note;
  startTicker();
}

async function loadState(options = {}) {
  const requestId = ++timerState.stateRequestId;
  const previousSessionId = timerState.sessionId;
  const localNote = elements.activeNote?.value || "";
  const hadUnsavedLocalNote = Boolean(
    timerState.isStudying &&
    previousSessionId &&
    localNote !== timerState.lastSavedNote
  );

  try {
    const state = await requestJson("/api/study/state");
    if (requestId !== timerState.stateRequestId) return null;
    applyStudyState(state);

    if (
      options.preserveUnsavedNote &&
      hadUnsavedLocalNote &&
      state?.isStudying &&
      state?.sessionId === previousSessionId &&
      elements.activeNote
    ) {
      elements.activeNote.value = localNote;
      timerState.note = localNote;
      scheduleActiveNoteSave();
    }
    return state;
  } catch (error) {
    if (requestId !== timerState.stateRequestId) return null;
    if (elements.statusLine) {
      elements.statusLine.textContent = "状态读取失败，请检查 Node 服务或控制台错误。";
    }
    if (!options.silent) showToast("计时状态读取失败");
    console.error(error);
    startTicker();
    return null;
  }
}

async function startStudy() {
  if (timerState.operationBusy || timerState.isStudying) return;
  setOperationBusy(true);

  try {
    const state = await requestJson("/api/study/start", {
      method: "POST",
      body: JSON.stringify({ note: elements.activeNote?.value || "" }),
    });
    applyStudyState(state);
    showToast("已开始学习");
  } catch (error) {
    showToast(error.message || "开始失败");
    console.error(error);
  } finally {
    setOperationBusy(false);
  }
}

async function stopStudy() {
  if (timerState.operationBusy || !timerState.isStudying) return;
  clearTimeout(timerState.noteSaveTimer);
  setOperationBusy(true);

  try {
    await requestJson("/api/study/stop", {
      method: "POST",
      body: JSON.stringify({
        note: elements.activeNote?.value || "",
        sessionId: timerState.sessionId,
      }),
    });
    timerState.isStudying = false;
    timerState.startAt = null;
    timerState.note = "";
    timerState.sessionId = null;
    timerState.lastSavedNote = "";
    if (elements.activeNote) elements.activeNote.value = "";
    showToast("已结束并保存");
    await refreshAll();
    startTicker();
  } catch (error) {
    if (error.status === 400 || error.status === 409) {
      // 另一标签页可能已经停止了计时，重新同步状态，避免本页一直停留在旧状态。
      await loadState({ silent: true, preserveUnsavedNote: true });
      await refreshAll();
    }
    showToast(error.message || "保存失败");
    console.error(error);
  } finally {
    setOperationBusy(false);
  }
}

function saveActiveNote(options = {}) {
  if (!timerState.isStudying || !timerState.sessionId) return Promise.resolve(false);
  const note = elements.activeNote?.value || "";
  const sessionId = timerState.sessionId;
  if (options.skipUnchanged && note === timerState.lastSavedNote) return Promise.resolve(true);

  const run = async () => {
    if (!timerState.isStudying || timerState.sessionId !== sessionId) return false;
    try {
      const state = await requestJson("/api/study/state", {
        method: "PUT",
        body: JSON.stringify({ note, sessionId }),
      });
      if (timerState.sessionId !== sessionId) return false;
      timerState.note = state.note || "";
      timerState.lastSavedNote = timerState.note;
      if (!options.silent) showToast("备注已暂存");
      return true;
    } catch (error) {
      const becameStale = error.status === 409 && (
        !timerState.isStudying || timerState.sessionId !== sessionId
      );
      if (!becameStale) {
        if (!options.silent) showToast(error.message || "暂存失败");
        console.error(error);
      }
      return false;
    }
  };

  const queued = timerState.noteSaveQueue.then(run, run);
  timerState.noteSaveQueue = queued.catch(() => false);
  return queued;
}

function scheduleActiveNoteSave() {
  clearTimeout(timerState.noteSaveTimer);
  if (!timerState.isStudying) return;
  timerState.noteSaveTimer = setTimeout(() => {
    saveActiveNote({ silent: true, skipUnchanged: true });
  }, 900);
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

function validateRecordDateRange() {
  const from = elements.fromDate?.value;
  const to = elements.toDate?.value;
  if (from && to && from > to) {
    showToast("开始日期不能晚于结束日期");
    return false;
  }
  return true;
}

function recordQueryString() {
  const params = new URLSearchParams({ limit: "300", offset: "0" });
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

  const countText = timerState.recordsTotal > timerState.records.length
    ? `共 ${timerState.recordsTotal} 条，当前显示前 ${timerState.records.length} 条`
    : `共 ${timerState.recordsTotal} 条`;

  elements.recordList.innerHTML = `
    <p class="result-count">${escapeHtml(countText)}</p>
    ${timerState.records.map((record) => `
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
    `).join("")}
  `;
}

async function loadRecords() {
  if (!validateRecordDateRange()) return;

  const requestId = ++timerState.recordsRequestId;
  timerState.recordsAbortController?.abort();
  const controller = new AbortController();
  timerState.recordsAbortController = controller;

  try {
    const data = await requestJson(`/api/study/logs?${recordQueryString()}`, {
      signal: controller.signal,
    });
    if (requestId !== timerState.recordsRequestId) return;
    timerState.records = Array.isArray(data.items) ? data.items : [];
    timerState.recordsTotal = Number(data.total || 0);
    renderRecords();
  } catch (error) {
    if (error.name === "AbortError") return;
    showToast("学习记录读取失败");
    console.error(error);
  }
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

  if (elements.saveEdit) elements.saveEdit.disabled = true;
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
  } finally {
    if (elements.saveEdit) elements.saveEdit.disabled = false;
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
  if (elements.calendarTitle) {
    elements.calendarTitle.textContent = `${cursor.getFullYear()}年${cursor.getMonth() + 1}月`;
  }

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

function sendNoteBeacon() {
  if (!timerState.isStudying || !timerState.sessionId || !elements.activeNote) return;
  const note = elements.activeNote.value || "";
  if (note === timerState.lastSavedNote) return;

  const payload = JSON.stringify({ note, sessionId: timerState.sessionId });
  const blob = new Blob([payload], { type: "application/json; charset=utf-8" });
  const accepted = navigator.sendBeacon?.("/api/study/state", blob);

  // 某些浏览器禁用 sendBeacon 时，使用 keepalive 作为退路。
  if (!accepted) {
    fetch("/api/study/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  }
}

function bindEvents() {
  elements.startButton?.addEventListener("click", startStudy);
  elements.stopButton?.addEventListener("click", stopStudy);
  elements.saveNoteButton?.addEventListener("click", () => saveActiveNote());
  elements.activeNote?.addEventListener("input", scheduleActiveNoteSave);

  elements.refreshButton?.addEventListener("click", async () => {
    if (timerState.operationBusy) return;
    setOperationBusy(true);
    try {
      if (timerState.isStudying) {
        await saveActiveNote({ silent: true, skipUnchanged: true });
      }
      await loadState({ preserveUnsavedNote: true });
      await refreshAll();
      showToast("已刷新");
    } finally {
      setOperationBusy(false);
    }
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
    timerState.calendarCursor = new Date(
      timerState.calendarCursor.getFullYear(),
      timerState.calendarCursor.getMonth() - 1,
      1,
    );
    renderCalendar();
  });

  elements.nextMonth?.addEventListener("click", () => {
    timerState.calendarCursor = new Date(
      timerState.calendarCursor.getFullYear(),
      timerState.calendarCursor.getMonth() + 1,
      1,
    );
    renderCalendar();
  });

  elements.calendarGrid?.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-date]");
    if (button) editCalendarNote(button.dataset.date);
  });

  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState === "hidden") {
      sendNoteBeacon();
      return;
    }
    // 从其他标签页返回时重新同步；同一会话内尚未保存的本地备注不能被旧响应覆盖。
    await loadState({ silent: true, preserveUnsavedNote: true });
    await refreshAll();
  });

  window.addEventListener("beforeunload", sendNoteBeacon);
}

async function initTimer() {
  bindEvents();
  await loadState();
  await refreshAll();
}

initTimer();
