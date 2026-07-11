const express = require("express");
const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const config = require("./config");

const app = express();
const PORT = config.server.port;
const HOST = config.server.host || "127.0.0.1";

const {
  publicDir: PUBLIC_DIR,
  dataDir: DATA_DIR,
  backendDir: BACKEND_DIR,
  knowledgeDir: KNOWLEDGE_DIR,
  files,
} = config.paths;

const DEFAULT_STUDY_STATE = {
  isStudying: false,
  startAt: null,
  note: "",
  sessionId: null,
};

const DEFAULT_KNOWLEDGE_INDEX = { version: 1, records: [] };
const MAX_NOTE_LENGTH = 200_000;
const MAX_CALENDAR_NOTE_LENGTH = 20_000;
const MAX_TITLE_LENGTH = 300;
const MAX_CATEGORY_LENGTH = 120;
const MAX_TAG_LENGTH = 80;
const MAX_HTML_LENGTH = 5_000_000;
const MAX_STUDY_DURATION_MS = 10 * 366 * 24 * 60 * 60 * 1000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function makeId() {
  return typeof randomUUID === "function"
    ? randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function normalizeText(value) {
  return String(value ?? "").trim();
}

function boundedString(value, maxLength, fieldName) {
  const text = String(value ?? "");
  if (text.length > maxLength) {
    throw new HttpError(400, `${fieldName}过长，最多允许 ${maxLength} 个字符`);
  }
  return text;
}

function normalizeTitleKey(value) {
  return normalizeText(value).replace(/\s+/g, " ").toLocaleLowerCase("zh-CN");
}

function safeId(id) {
  const value = normalizeText(id);
  if (!value || value.length > 128) return null;
  if (value === "." || value === ".." || value.includes("..")) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) return null;
  return value;
}

function cloneJsonValue(value) {
  return JSON.parse(JSON.stringify(value));
}

function ensureDirectory(directoryPath) {
  fs.mkdirSync(directoryPath, { recursive: true });
}

function ensureFile(filePath, content) {
  ensureDirectory(path.dirname(filePath));
  if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, content, "utf8");
}

function replaceFile(tempPath, targetPath) {
  try {
    fs.renameSync(tempPath, targetPath);
  } catch (error) {
    if (!["EEXIST", "EPERM", "ENOTEMPTY"].includes(error.code)) throw error;
    fs.rmSync(targetPath, { force: true });
    fs.renameSync(tempPath, targetPath);
  }
}

function writeTextAtomic(filePath, content, options = {}) {
  ensureDirectory(path.dirname(filePath));
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  const backupPath = `${filePath}.bak`;

  fs.writeFileSync(tempPath, String(content), "utf8");

  try {
    if (options.backup && fs.existsSync(filePath)) {
      fs.copyFileSync(filePath, backupPath);
    }
    replaceFile(tempPath, filePath);
  } catch (error) {
    fs.rmSync(tempPath, { force: true });
    throw error;
  }
}

function writeJsonAtomic(filePath, data, options = {}) {
  writeTextAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`, {
    backup: options.backup !== false,
  });
}

function parseJsonFile(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function readJsonWithRecovery(filePath, fallback) {
  const backupPath = `${filePath}.bak`;

  if (!fs.existsSync(filePath)) {
    if (!fs.existsSync(backupPath)) return cloneJsonValue(fallback);
    try {
      const recovered = parseJsonFile(backupPath);
      writeJsonAtomic(filePath, recovered, { backup: false });
      console.warn(`主 JSON 文件缺失，已从备份恢复：${filePath}`);
      return recovered;
    } catch (backupError) {
      console.error(`JSON 主文件缺失且备份无法读取：${filePath}`, backupError);
      throw new HttpError(500, `数据备份损坏，已停止写入：${path.basename(filePath)}`);
    }
  }

  try {
    return parseJsonFile(filePath);
  } catch (primaryError) {
    if (fs.existsSync(backupPath)) {
      try {
        const recovered = parseJsonFile(backupPath);
        writeJsonAtomic(filePath, recovered, { backup: false });
        console.warn(`已从备份恢复 JSON 文件：${filePath}`);
        return recovered;
      } catch (backupError) {
        console.error(`JSON 主文件和备份都无法读取：${filePath}`, primaryError, backupError);
      }
    }

    throw new HttpError(500, `数据文件损坏，已停止覆盖：${path.basename(filePath)}`);
  }
}

function ensureJsonFile(filePath, data) {
  if (fs.existsSync(filePath)) return;
  const recovered = readJsonWithRecovery(filePath, data);
  if (!fs.existsSync(filePath)) writeJsonAtomic(filePath, recovered, { backup: false });
}

function readTextWithRecovery(filePath) {
  if (fs.existsSync(filePath)) return fs.readFileSync(filePath, "utf8");

  const backupPath = `${filePath}.bak`;
  if (fs.existsSync(backupPath)) {
    const recovered = fs.readFileSync(backupPath, "utf8");
    writeTextAtomic(filePath, recovered, { backup: false });
    console.warn(`正文文件缺失，已从备份恢复：${filePath}`);
    return recovered;
  }

  throw new HttpError(500, `正文文件缺失：${path.basename(filePath)}`);
}

function migrateLegacyStudyLog() {
  ensureFile(files.studyLog, "");
  ensureFile(files.backendStudyLog, "");

  const canonicalSize = fs.statSync(files.studyLog).size;
  const legacySize = fs.statSync(files.backendStudyLog).size;

  if (canonicalSize === 0 && legacySize > 0) {
    fs.copyFileSync(files.backendStudyLog, files.studyLog);
    console.log("已从 backend/study-log.jsonl 恢复学习记录到 data/study-log.jsonl");
  } else if (legacySize === 0 && canonicalSize > 0) {
    fs.copyFileSync(files.studyLog, files.backendStudyLog);
  }
}

function ensureStorage() {
  [DATA_DIR, BACKEND_DIR, PUBLIC_DIR, KNOWLEDGE_DIR].forEach(ensureDirectory);
  migrateLegacyStudyLog();
  ensureJsonFile(files.studyState, DEFAULT_STUDY_STATE);
  ensureJsonFile(files.calendarNotes, {});
  ensureJsonFile(files.shortcuts, []);
  ensureJsonFile(files.knowledgeIndex, DEFAULT_KNOWLEDGE_INDEX);
}

function appendLine(filePath, value) {
  ensureDirectory(path.dirname(filePath));
  fs.appendFileSync(filePath, `${JSON.stringify(value)}\n`, "utf8");
}

function appendStudyEvent(event) {
  appendLine(files.studyLog, event);

  // 兼容副本失败时不让已经成功写入的主日志被客户端误认为失败并重试。
  try {
    appendLine(files.backendStudyLog, event);
  } catch (error) {
    console.warn("兼容学习日志写入失败，主日志已成功保存：", error);
  }
}

function parseJsonLines(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const result = [];
  let badLineCount = 0;

  fs.readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        result.push(JSON.parse(trimmed));
      } catch (error) {
        badLineCount += 1;
      }
    });

  if (badLineCount) {
    console.warn(`${path.basename(filePath)} 中有 ${badLineCount} 行损坏，已跳过但未覆盖原文件。`);
  }
  return result;
}

function parseDateTime(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function normalizeStudyRecord(record) {
  if (!record || typeof record !== "object") return null;
  const id = safeId(record.id);
  const start = parseDateTime(record.startAt);
  const end = parseDateTime(record.endAt);
  if (!id || !start || !end || end.getTime() < start.getTime()) return null;

  const durationMs = end.getTime() - start.getTime();
  if (durationMs > MAX_STUDY_DURATION_MS) return null;

  return {
    ...record,
    id,
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    durationMs,
    note: String(record.note ?? "").slice(0, MAX_NOTE_LENGTH),
  };
}

function replayStudyRecords() {
  const events = parseJsonLines(files.studyLog);
  const records = new Map();

  for (const event of events) {
    if (event?.type === "create" && event.record?.id) {
      records.set(event.record.id, { ...event.record });
      continue;
    }

    if (event?.type === "update" && event.id && records.has(event.id)) {
      records.set(event.id, {
        ...records.get(event.id),
        ...(event.changes || {}),
        updatedAt: event.updatedAt || records.get(event.id).updatedAt,
      });
      continue;
    }

    if (event?.type === "delete" && event.id) {
      records.delete(event.id);
      continue;
    }

    // 兼容旧格式：每一行直接保存完整记录。
    if (event?.id && event.startAt && event.endAt) {
      records.set(event.id, { ...event });
    }
  }

  return [...records.values()]
    .map(normalizeStudyRecord)
    .filter(Boolean)
    .sort((a, b) => b.endAt.localeCompare(a.endAt));
}

function parseDateOnly(value) {
  const text = normalizeText(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  date.setHours(0, 0, 0, 0);
  return date;
}

function parsePageNumber(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

function filterStudyRecords(req) {
  const q = normalizeText(req.query.q).toLocaleLowerCase("zh-CN");
  const fromText = normalizeText(req.query.from);
  const toText = normalizeText(req.query.to);
  const from = fromText ? parseDateOnly(fromText) : null;
  const to = toText ? parseDateOnly(toText) : null;

  if (fromText && !from) throw new HttpError(400, "开始日期格式无效");
  if (toText && !to) throw new HttpError(400, "结束日期格式无效");
  if (from && to && from.getTime() > to.getTime()) {
    throw new HttpError(400, "开始日期不能晚于结束日期");
  }

  const fromMs = from?.getTime() ?? Number.NEGATIVE_INFINITY;
  const toExclusive = to
    ? new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1).getTime()
    : Number.POSITIVE_INFINITY;

  return replayStudyRecords().filter((record) => {
    if (q && !record.note.toLocaleLowerCase("zh-CN").includes(q)) return false;
    const startMs = new Date(record.startAt).getTime();
    const endMs = new Date(record.endAt).getTime();
    return endMs > fromMs && startMs < toExclusive;
  });
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function ymd(dateValue) {
  const date = dateValue instanceof Date ? dateValue : new Date(dateValue);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function splitRecordAcrossDays(record, callback) {
  let cursor = new Date(record.startAt).getTime();
  const end = new Date(record.endAt).getTime();
  let guard = 0;

  while (cursor < end && guard < 4000) {
    const cursorDate = new Date(cursor);
    const nextDay = new Date(
      cursorDate.getFullYear(),
      cursorDate.getMonth(),
      cursorDate.getDate() + 1,
    ).getTime();
    const segmentEnd = Math.min(end, nextDay);
    callback(ymd(cursorDate), segmentEnd - cursor);
    cursor = segmentEnd;
    guard += 1;
  }
}

function buildStudyStats(records) {
  const now = new Date();
  const todayKey = ymd(now);
  const weekStart = new Date(now);
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekStart.getDate() + 7);

  const daily = {};
  let totalMs = 0;

  for (const record of records) {
    totalMs += record.durationMs;
    splitRecordAcrossDays(record, (key, durationMs) => {
      daily[key] = (daily[key] || 0) + durationMs;
    });
  }

  let weekMs = 0;
  for (const [key, durationMs] of Object.entries(daily)) {
    const date = parseDateOnly(key);
    if (date && date >= weekStart && date < weekEnd) weekMs += durationMs;
  }

  return {
    totalMs,
    todayMs: daily[todayKey] || 0,
    weekMs,
    count: records.length,
    averageMs: records.length ? Math.round(totalMs / records.length) : 0,
    daily,
  };
}

function normalizeStudyState(rawState) {
  const note = String(rawState?.note ?? "").slice(0, MAX_NOTE_LENGTH);
  if (!rawState?.isStudying) return { ...DEFAULT_STUDY_STATE, note };

  const start = parseDateTime(rawState.startAt);
  if (!start) return { ...DEFAULT_STUDY_STATE, note };

  return {
    isStudying: true,
    startAt: start.toISOString(),
    note,
    sessionId: safeId(rawState.sessionId) || makeId(),
  };
}

function readStudyState(options = {}) {
  const rawState = readJsonWithRecovery(files.studyState, DEFAULT_STUDY_STATE);
  const state = normalizeStudyState(rawState);
  if (options.persistRepair && JSON.stringify(rawState) !== JSON.stringify(state)) {
    writeJsonAtomic(files.studyState, state);
  }
  return state;
}

function normalizeTags(tags) {
  const source = Array.isArray(tags) ? tags : String(tags ?? "").split(/[，,\s]+/);
  const result = [];
  const seen = new Set();

  for (const item of source) {
    const tag = normalizeText(item);
    if (!tag || seen.has(tag)) continue;
    if (tag.length > MAX_TAG_LENGTH) {
      throw new HttpError(400, `单个标签最多允许 ${MAX_TAG_LENGTH} 个字符`);
    }
    seen.add(tag);
    result.push(tag);
    if (result.length >= 30) break;
  }
  return result;
}

function decodeHtmlEntities(text) {
  return String(text ?? "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function escapeHtmlAttribute(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sanitizeHref(value) {
  const href = normalizeText(decodeHtmlEntities(value)).replace(/[\u0000-\u001F\u007F]/g, "");
  if (!href || /^javascript:/i.test(href)) return "";
  return /^(https?:|mailto:|\/|#)/i.test(href) ? href : "";
}

const ALLOWED_HTML_TAGS = new Set([
  "a", "blockquote", "br", "code", "em", "h2", "h3", "li", "ol", "p", "pre",
  "strong", "u", "ul", "table", "thead", "tbody", "tfoot", "tr", "th", "td",
]);

const HTML_TAG_MAP = new Map([
  ["b", "strong"], ["i", "em"], ["h1", "h2"], ["h4", "h3"], ["h5", "h3"], ["h6", "h3"],
  ["div", "p"], ["section", "p"], ["article", "p"], ["main", "p"], ["header", "p"], ["footer", "p"],
]);

function readAttribute(attrs, name) {
  const pattern = new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = String(attrs ?? "").match(pattern);
  return match ? (match[1] ?? match[2] ?? match[3] ?? "") : "";
}

function cleanHtml(html) {
  let value = boundedString(html, MAX_HTML_LENGTH, "正文内容");

  value = value
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<button\b[^>]*data-editor-ui[^>]*>[\s\S]*?<\/button>/gi, "")
    .replace(/<\s*(script|style|iframe|object|embed|svg|math|meta|link)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*(script|style|iframe|object|embed|svg|math|meta|link)\b[^>]*\/?\s*>/gi, "");

  value = value.replace(/<(\/?)\s*([a-z][a-z0-9]*)\b([^>]*)>/gi, (match, slash, rawTag, attrs) => {
    const mappedTag = HTML_TAG_MAP.get(rawTag.toLowerCase()) || rawTag.toLowerCase();
    if (!ALLOWED_HTML_TAGS.has(mappedTag)) return "";
    if (slash) return `</${mappedTag}>`;
    if (mappedTag === "br") return "<br>";

    const safeAttrs = [];
    if (mappedTag === "a") {
      const href = sanitizeHref(readAttribute(attrs, "href"));
      if (href) {
        safeAttrs.push(`href="${escapeHtmlAttribute(href)}"`);
        safeAttrs.push('target="_blank"');
        safeAttrs.push('rel="noopener noreferrer"');
      }
    }

    if (["p", "h2", "h3", "li", "pre", "table"].includes(mappedTag)) {
      const indent = Number.parseInt(readAttribute(attrs, "data-indent"), 10);
      if (Number.isInteger(indent) && indent > 0) {
        safeAttrs.push(`data-indent="${Math.min(indent, 6)}"`);
      }
    }

    if (["td", "th"].includes(mappedTag)) {
      const colspan = Number.parseInt(readAttribute(attrs, "colspan"), 10);
      const rowspan = Number.parseInt(readAttribute(attrs, "rowspan"), 10);
      if (Number.isInteger(colspan) && colspan > 1) safeAttrs.push(`colspan="${Math.min(colspan, 20)}"`);
      if (Number.isInteger(rowspan) && rowspan > 1) safeAttrs.push(`rowspan="${Math.min(rowspan, 50)}"`);
    }

    return `<${mappedTag}${safeAttrs.length ? ` ${safeAttrs.join(" ")}` : ""}>`;
  });

  return value
    .replace(/<p>\s*<\/p>/gi, "")
    .replace(/(?:<br>\s*){3,}/gi, "<br><br>")
    .trim();
}

function htmlToPlainText(html) {
  return decodeHtmlEntities(
    String(html ?? "")
      .replace(/<\s*br\s*\/?\s*>/gi, "\n")
      .replace(/<\s*\/\s*(p|div|h[1-6]|li|blockquote|pre|tr|table)\s*>/gi, "\n")
      .replace(/<\s*\/\s*(td|th)\s*>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function readKnowledgeIndex() {
  const index = readJsonWithRecovery(files.knowledgeIndex, DEFAULT_KNOWLEDGE_INDEX);
  if (!index || typeof index !== "object" || !Array.isArray(index.records)) {
    throw new HttpError(500, "知识索引结构损坏，已停止覆盖 knowledge-index.json");
  }
  return index;
}

function saveKnowledgeIndex(index) {
  writeJsonAtomic(files.knowledgeIndex, index);
}

function recordDir(id) {
  const safe = safeId(id);
  if (!safe) throw new HttpError(400, "非法记录 ID");
  const directory = path.resolve(KNOWLEDGE_DIR, safe);
  const root = `${path.resolve(KNOWLEDGE_DIR)}${path.sep}`;
  if (!`${directory}${path.sep}`.startsWith(root)) throw new HttpError(400, "非法记录路径");
  return directory;
}

function findDuplicateTitle(records, title, excludeId = null) {
  const key = normalizeTitleKey(title);
  if (!key) return null;
  return records.find((record) => record.id !== excludeId && normalizeTitleKey(record.title) === key) || null;
}

function duplicateTitleResponse(record) {
  return {
    duplicate: Boolean(record),
    record: record
      ? { id: record.id, title: record.title, category: record.category, updatedAt: record.updatedAt }
      : null,
  };
}

function buildKnowledgeMeta(input, existing = {}) {
  const questionHtml = cleanHtml(input.questionHtml ?? "");
  const answerHtml = cleanHtml(input.answerHtml ?? "");
  const plainQuestion = htmlToPlainText(questionHtml);
  const plainAnswer = htmlToPlainText(answerHtml);
  const requestedTitle = normalizeText(boundedString(input.title ?? "", MAX_TITLE_LENGTH, "标题"));
  const title = requestedTitle || plainQuestion.slice(0, 80) || "未命名题目";
  const requestedCategory = normalizeText(boundedString(input.category ?? "", MAX_CATEGORY_LENGTH, "分类"));
  const category = requestedCategory || "未分类";
  const tags = normalizeTags(input.tags);
  const now = new Date().toISOString();

  return {
    id: existing.id || makeId(),
    title,
    category,
    tags,
    createdAt: existing.createdAt || now,
    updatedAt: now,
    excerpt: plainAnswer.slice(0, 160),
    searchText: [title, category, tags.join(" "), plainQuestion, plainAnswer]
      .join(" ")
      .toLocaleLowerCase("zh-CN"),
    questionHtml,
    answerHtml,
  };
}

function writeKnowledgeFiles(directory, questionHtml, answerHtml) {
  ensureDirectory(directory);
  writeTextAtomic(path.join(directory, "question.html"), questionHtml, { backup: true });
  writeTextAtomic(path.join(directory, "answer.html"), answerHtml, { backup: true });
}

function restoreKnowledgeFiles(directory, oldQuestion, oldAnswer) {
  writeTextAtomic(path.join(directory, "question.html"), oldQuestion, { backup: false });
  writeTextAtomic(path.join(directory, "answer.html"), oldAnswer, { backup: false });
}

function route(handler) {
  return (req, res, next) => {
    try {
      handler(req, res, next);
    } catch (error) {
      next(error);
    }
  };
}

ensureStorage();

app.disable("x-powered-by");
app.use(express.json({ limit: "12mb" }));
app.use(express.static(PUBLIC_DIR, {
  setHeaders(res, filePath) {
    if (filePath.endsWith(".html")) res.setHeader("Content-Type", "text/html; charset=utf-8");
    if (filePath.endsWith(".js")) res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    if (filePath.endsWith(".css")) res.setHeader("Content-Type", "text/css; charset=utf-8");
    if (filePath.endsWith(".json")) res.setHeader("Content-Type", "application/json; charset=utf-8");
  },
}));

app.get("/", (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, config.paths.publicEntry));
});

app.get("/api/shortcuts", route((req, res) => {
  const shortcuts = readJsonWithRecovery(files.shortcuts, []);
  res.json(Array.isArray(shortcuts) ? shortcuts : []);
}));

app.get("/api/study/state", route((req, res) => {
  res.json(readStudyState({ persistRepair: true }));
}));

function updateStudyNote(req, res) {
  const state = readStudyState({ persistRepair: true });
  if (!state.isStudying || !state.sessionId) {
    throw new HttpError(409, "当前没有可暂存备注的学习计时，请刷新页面");
  }

  const rawSessionId = normalizeText(req.body?.sessionId);
  if (!rawSessionId) throw new HttpError(409, "页面计时会话已过期，请刷新页面");
  const requestedSessionId = safeId(rawSessionId);
  if (!requestedSessionId) throw new HttpError(400, "非法会话 ID");
  if (requestedSessionId !== state.sessionId) {
    throw new HttpError(409, "计时会话已经变化，请刷新页面后再保存备注");
  }

  state.note = boundedString(req.body?.note ?? "", MAX_NOTE_LENGTH, "学习备注");
  writeJsonAtomic(files.studyState, state);
  res.json(state);
}

app.put("/api/study/state", route(updateStudyNote));
// sendBeacon 只能发送 POST；保留 PUT 给常规请求，同时接收 POST 以确保离页暂存有效。
app.post("/api/study/state", route(updateStudyNote));

app.post("/api/study/start", route((req, res) => {
  const current = readStudyState({ persistRepair: true });
  if (current.isStudying) return res.json(current);

  const nextState = {
    isStudying: true,
    startAt: new Date().toISOString(),
    note: boundedString(req.body?.note ?? "", MAX_NOTE_LENGTH, "学习备注"),
    sessionId: makeId(),
  };
  writeJsonAtomic(files.studyState, nextState);
  return res.status(201).json(nextState);
}));

app.post("/api/study/stop", route((req, res) => {
  const rawSessionId = normalizeText(req.body?.sessionId);
  if (!rawSessionId) throw new HttpError(409, "页面计时会话已过期，请刷新页面");
  const requestedSessionId = safeId(rawSessionId);
  if (!requestedSessionId) throw new HttpError(400, "非法会话 ID");

  const state = readStudyState({ persistRepair: true });
  if (!state.isStudying || !state.startAt) {
    if (requestedSessionId) {
      const existing = replayStudyRecords().find((record) => record.id === requestedSessionId);
      if (existing) return res.json(existing);
    }
    throw new HttpError(400, "当前没有正在进行的学习计时");
  }

  if (requestedSessionId !== state.sessionId) {
    throw new HttpError(409, "计时会话已经变化，请刷新页面后再停止");
  }

  const recordId = safeId(state.sessionId) || makeId();
  const existing = replayStudyRecords().find((record) => record.id === recordId);
  if (existing) {
    // 上一次停止可能已经写入日志，但在清空状态时进程异常。此时只完成状态清理，不重复追加日志。
    writeJsonAtomic(files.studyState, DEFAULT_STUDY_STATE);
    return res.json(existing);
  }

  const endAt = new Date().toISOString();
  const start = new Date(state.startAt);
  const end = new Date(endAt);
  if (!Number.isFinite(start.getTime()) || end.getTime() < start.getTime()) {
    throw new HttpError(409, "计时开始时间异常，请先检查系统时间或 study-state.json");
  }

  const durationMs = end.getTime() - start.getTime();
  if (durationMs > MAX_STUDY_DURATION_MS) {
    throw new HttpError(409, "计时跨度异常，已保留当前状态；请检查系统时间或手动修正 study-state.json");
  }

  const note = Object.prototype.hasOwnProperty.call(req.body || {}, "note")
    ? boundedString(req.body.note ?? "", MAX_NOTE_LENGTH, "学习备注")
    : state.note;

  const record = {
    id: recordId,
    startAt: start.toISOString(),
    endAt,
    durationMs,
    note,
    createdAt: endAt,
    updatedAt: endAt,
  };

  appendStudyEvent({ type: "create", record, createdAt: endAt });
  writeJsonAtomic(files.studyState, DEFAULT_STUDY_STATE);
  return res.status(201).json(record);
}));

app.get("/api/study/logs", route((req, res) => {
  const limit = parsePageNumber(req.query.limit, 50, 1, 300);
  const offset = parsePageNumber(req.query.offset, 0, 0, 1_000_000);
  const records = filterStudyRecords(req);
  res.json({ total: records.length, offset, limit, items: records.slice(offset, offset + limit) });
}));

app.get("/api/study/stats", route((req, res) => {
  res.json(buildStudyStats(replayStudyRecords()));
}));

app.put("/api/study/logs/:id", route((req, res) => {
  const id = safeId(req.params.id);
  if (!id) throw new HttpError(400, "非法记录 ID");

  const records = replayStudyRecords();
  const current = records.find((item) => item.id === id);
  if (!current) throw new HttpError(404, "记录不存在");

  const start = parseDateTime(normalizeText(req.body?.startAt) || current.startAt);
  const end = parseDateTime(normalizeText(req.body?.endAt) || current.endAt);
  if (!start || !end) throw new HttpError(400, "开始或结束时间格式无效");
  if (end.getTime() < start.getTime()) throw new HttpError(400, "结束时间不能早于开始时间");
  if (end.getTime() - start.getTime() > MAX_STUDY_DURATION_MS) {
    throw new HttpError(400, "单条学习记录跨度过大");
  }

  const changes = {
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    durationMs: end.getTime() - start.getTime(),
    note: boundedString(req.body?.note ?? "", MAX_NOTE_LENGTH, "学习备注"),
  };
  const updatedAt = new Date().toISOString();
  appendStudyEvent({ type: "update", id, changes, updatedAt });
  res.json({ ...current, ...changes, updatedAt });
}));

app.delete("/api/study/logs/:id", route((req, res) => {
  const id = safeId(req.params.id);
  if (!id) throw new HttpError(400, "非法记录 ID");
  if (!replayStudyRecords().some((item) => item.id === id)) {
    throw new HttpError(404, "记录不存在");
  }
  appendStudyEvent({ type: "delete", id, deletedAt: new Date().toISOString() });
  res.json({ ok: true });
}));

app.get("/api/calendar-notes", route((req, res) => {
  const notes = readJsonWithRecovery(files.calendarNotes, {});
  res.json(notes && typeof notes === "object" && !Array.isArray(notes) ? notes : {});
}));

app.put("/api/calendar-notes/:date", route((req, res) => {
  const dateText = normalizeText(req.params.date);
  if (!parseDateOnly(dateText)) throw new HttpError(400, "日期格式应为有效的 YYYY-MM-DD");

  const notes = readJsonWithRecovery(files.calendarNotes, {});
  if (!notes || typeof notes !== "object" || Array.isArray(notes)) {
    throw new HttpError(500, "calendar-notes.json 结构损坏");
  }

  const note = normalizeText(boundedString(req.body?.note ?? "", MAX_CALENDAR_NOTE_LENGTH, "日历备注"));
  if (note) notes[dateText] = note;
  else delete notes[dateText];
  writeJsonAtomic(files.calendarNotes, notes);
  res.json({ date: dateText, note: notes[dateText] || "" });
}));

app.get("/api/knowledge", route((req, res) => {
  const q = normalizeText(req.query.q).toLocaleLowerCase("zh-CN");
  const category = normalizeText(req.query.category);
  const tag = normalizeText(req.query.tag);
  const limit = parsePageNumber(req.query.limit, 50, 1, 200);
  const offset = parsePageNumber(req.query.offset, 0, 0, 1_000_000);
  const index = readKnowledgeIndex();

  const categories = [...new Set(index.records.map((item) => item.category).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "zh-CN"));
  const tags = [...new Set(index.records.flatMap((item) => item.tags || []))]
    .sort((a, b) => a.localeCompare(b, "zh-CN"));

  let records = index.records;
  if (q) records = records.filter((item) => String(item.searchText || "").includes(q));
  if (category) records = records.filter((item) => item.category === category);
  if (tag) records = records.filter((item) => (item.tags || []).includes(tag));
  records = records.slice().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

  res.json({
    total: records.length,
    offset,
    limit,
    items: records.slice(offset, offset + limit).map(({ searchText, ...item }) => item),
    categories,
    tags,
  });
}));

app.get("/api/knowledge/title-check", route((req, res) => {
  const title = normalizeText(req.query.title);
  const rawExcludeId = normalizeText(req.query.excludeId);
  const excludeId = rawExcludeId ? safeId(rawExcludeId) : null;
  if (rawExcludeId && !excludeId) throw new HttpError(400, "非法排除记录 ID");
  const index = readKnowledgeIndex();
  res.json(duplicateTitleResponse(findDuplicateTitle(index.records, title, excludeId)));
}));

app.get("/api/knowledge/:id", route((req, res) => {
  const id = safeId(req.params.id);
  if (!id) throw new HttpError(400, "非法记录 ID");
  const index = readKnowledgeIndex();
  const meta = index.records.find((item) => item.id === id);
  if (!meta) throw new HttpError(404, "记录不存在");

  const directory = recordDir(id);
  const questionPath = path.join(directory, "question.html");
  const answerPath = path.join(directory, "answer.html");
  res.json({
    ...meta,
    questionHtml: readTextWithRecovery(questionPath),
    answerHtml: readTextWithRecovery(answerPath),
  });
}));

app.post("/api/knowledge", route((req, res) => {
  const meta = buildKnowledgeMeta(req.body || {});
  const index = readKnowledgeIndex();
  const duplicate = findDuplicateTitle(index.records, meta.title);
  if (duplicate && !req.body?.allowDuplicateTitle) {
    return res.status(409).json({ message: "标题已存在", ...duplicateTitleResponse(duplicate) });
  }

  const directory = recordDir(meta.id);
  try {
    writeKnowledgeFiles(directory, meta.questionHtml, meta.answerHtml);
    const { questionHtml, answerHtml, ...storedMeta } = meta;
    index.records.unshift(storedMeta);
    saveKnowledgeIndex(index);
  } catch (error) {
    fs.rmSync(directory, { recursive: true, force: true });
    throw error;
  }

  return res.status(201).json({ id: meta.id });
}));

app.put("/api/knowledge/:id", route((req, res) => {
  const id = safeId(req.params.id);
  if (!id) throw new HttpError(400, "非法记录 ID");

  const index = readKnowledgeIndex();
  const position = index.records.findIndex((item) => item.id === id);
  if (position === -1) throw new HttpError(404, "记录不存在");

  const meta = buildKnowledgeMeta(req.body || {}, index.records[position]);
  const duplicate = findDuplicateTitle(index.records, meta.title, id);
  if (duplicate && !req.body?.allowDuplicateTitle) {
    return res.status(409).json({ message: "标题已存在", ...duplicateTitleResponse(duplicate) });
  }

  const directory = recordDir(id);
  const questionPath = path.join(directory, "question.html");
  const answerPath = path.join(directory, "answer.html");
  const oldQuestion = (fs.existsSync(questionPath) || fs.existsSync(`${questionPath}.bak`))
    ? readTextWithRecovery(questionPath)
    : "";
  const oldAnswer = (fs.existsSync(answerPath) || fs.existsSync(`${answerPath}.bak`))
    ? readTextWithRecovery(answerPath)
    : "";
  const oldMeta = index.records[position];

  try {
    writeKnowledgeFiles(directory, meta.questionHtml, meta.answerHtml);
    const { questionHtml, answerHtml, ...storedMeta } = meta;
    index.records[position] = storedMeta;
    saveKnowledgeIndex(index);
  } catch (error) {
    index.records[position] = oldMeta;
    try {
      restoreKnowledgeFiles(directory, oldQuestion, oldAnswer);
    } catch (restoreError) {
      console.error("知识正文回滚失败：", restoreError);
    }
    throw error;
  }

  return res.json({ id: meta.id });
}));

app.delete("/api/knowledge/:id", route((req, res) => {
  const id = safeId(req.params.id);
  if (!id) throw new HttpError(400, "非法记录 ID");

  const index = readKnowledgeIndex();
  const position = index.records.findIndex((item) => item.id === id);
  if (position === -1) throw new HttpError(404, "记录不存在");

  const removed = index.records[position];
  index.records.splice(position, 1);
  try {
    saveKnowledgeIndex(index);
    fs.rmSync(recordDir(id), { recursive: true, force: true });
  } catch (error) {
    index.records.splice(position, 0, removed);
    try {
      saveKnowledgeIndex(index);
    } catch (rollbackError) {
      console.error("知识索引删除回滚失败：", rollbackError);
    }
    throw error;
  }

  res.json({ ok: true });
}));

app.use((req, res) => {
  res.status(404).type("text/plain; charset=utf-8").send(`页面不存在：${req.originalUrl}`);
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  if (error?.type === "entity.too.large") {
    return res.status(413).json({ message: "请求内容过大" });
  }
  if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
    return res.status(400).json({ message: "请求 JSON 格式无效" });
  }

  const status = Number.isInteger(error?.status) ? error.status : 500;
  if (status >= 500) console.error(error);
  return res.status(status).json({ message: error?.message || "服务器内部错误" });
});

if (require.main === module) {
  app.listen(PORT, HOST, () => {
    console.log(`网站已启动：http://localhost:${PORT}`);
  });
}

module.exports = {
  app,
  buildStudyStats,
  cleanHtml,
  filterStudyRecords,
  normalizeStudyRecord,
  parseDateOnly,
  replayStudyRecords,
  safeId,
};
