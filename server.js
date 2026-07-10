const express = require("express");
const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const config = require("./config");

const app = express();
const PORT = config.server.port;
const HOST = config.server.host || undefined;

const {
  publicDir: PUBLIC_DIR,
  dataDir: DATA_DIR,
  backendDir: BACKEND_DIR,
  knowledgeDir: KNOWLEDGE_DIR,
  files,
} = config.paths;

function ensureStorage() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BACKEND_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  fs.mkdirSync(KNOWLEDGE_DIR, { recursive: true });
  ensureFile(files.studyLog, "");
  ensureFile(files.backendStudyLog, "");
  ensureJsonFile(files.studyState, {
    isStudying: false,
    startAt: null,
    note: "",
  });
  ensureJsonFile(files.calendarNotes, {});
  ensureJsonFile(files.shortcuts, []);
  ensureJsonFile(files.knowledgeIndex, { version: 1, records: [] });
}

function ensureFile(filePath, content) {
  if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, content, "utf8");
}

function ensureJsonFile(filePath, data) {
  if (!fs.existsSync(filePath)) writeJsonAtomic(filePath, data);
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tempPath, filePath);
}

function appendLine(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.appendFileSync(filePath, `${JSON.stringify(value)}\n`, "utf8");
}

function appendStudyEvent(event) {
  appendLine(files.studyLog, event);
  // 保留旧目录 backend/study-log.jsonl 的兼容副本。
  appendLine(files.backendStudyLog, event);
}

function normalizeText(value) {
  return String(value || "").trim();
}

function normalizeTitleKey(value) {
  return normalizeText(value).replace(/\s+/g, " ").toLocaleLowerCase("zh-CN");
}

function makeId() {
  return typeof randomUUID === "function"
    ? randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function safeId(id) {
  const value = normalizeText(id);
  if (!/^[\w.-]+$/.test(value)) return null;
  return value;
}

function parseJsonLines(filePath) {
  if (!fs.existsSync(filePath)) return [];
  return fs
    .readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        return null;
      }
    })
    .filter(Boolean);
}

function replayStudyRecords() {
  const events = parseJsonLines(files.studyLog);
  const records = new Map();

  for (const event of events) {
    if (event.type === "create" && event.record && event.record.id) {
      records.set(event.record.id, { ...event.record });
      continue;
    }

    if (event.type === "update" && event.id && records.has(event.id)) {
      records.set(event.id, {
        ...records.get(event.id),
        ...(event.changes || {}),
        updatedAt: event.updatedAt || new Date().toISOString(),
      });
      continue;
    }

    if (event.type === "delete" && event.id) {
      records.delete(event.id);
      continue;
    }

    // 兼容旧记录：直接一行就是完整 record。
    if (event.id && event.startAt && event.endAt) {
      records.set(event.id, { ...event });
    }
  }

  return [...records.values()]
    .map((record) => {
      const durationMs = Number(
        record.durationMs ||
          new Date(record.endAt).getTime() -
            new Date(record.startAt).getTime() ||
          0,
      );
      return { ...record, durationMs: Math.max(0, durationMs) };
    })
    .sort((a, b) =>
      String(b.endAt || b.startAt).localeCompare(String(a.endAt || a.startAt)),
    );
}

function filterStudyRecords(req) {
  const q = normalizeText(req.query.q).toLowerCase();
  const from = normalizeText(req.query.from);
  const to = normalizeText(req.query.to);
  let records = replayStudyRecords();

  if (q)
    records = records.filter((item) =>
      normalizeText(item.note).toLowerCase().includes(q),
    );
  if (from) {
    const start = new Date(`${from}T00:00:00`).getTime();
    records = records.filter(
      (item) => new Date(item.startAt).getTime() >= start,
    );
  }
  if (to) {
    const end = new Date(`${to}T23:59:59`).getTime();
    records = records.filter((item) => new Date(item.startAt).getTime() <= end);
  }

  return records;
}

function ymd(date) {
  const d = new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function buildStudyStats(records) {
  const now = new Date();
  const todayKey = ymd(now);
  const weekStart = new Date(now);
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));

  const daily = {};
  let totalMs = 0;
  let todayMs = 0;
  let weekMs = 0;

  for (const record of records) {
    const key = ymd(record.startAt || record.endAt);
    const duration = Number(record.durationMs || 0);
    daily[key] = (daily[key] || 0) + duration;
    totalMs += duration;
    if (key === todayKey) todayMs += duration;
    if (new Date(record.startAt).getTime() >= weekStart.getTime())
      weekMs += duration;
  }

  return {
    totalMs,
    todayMs,
    weekMs,
    count: records.length,
    averageMs: records.length ? Math.round(totalMs / records.length) : 0,
    daily,
  };
}

function normalizeTags(tags) {
  const list = Array.isArray(tags)
    ? tags
    : String(tags || "").split(/[，,\s]+/);
  return [...new Set(list.map(normalizeText).filter(Boolean))].slice(0, 30);
}

function decodeHtmlEntities(text) {
  return String(text || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'");
}

function htmlToPlainText(html) {
  return decodeHtmlEntities(
    String(html || "")
      .replace(/<\s*br\s*\/?\s*>/gi, "\n")
      .replace(/<\s*\/\s*(p|div|h[1-6]|li|blockquote|pre|tr|table)\s*>/gi, "\n")
      .replace(/<\s*\/\s*(td|th)\s*>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeHref(value) {
  const href = normalizeText(decodeHtmlEntities(value));
  if (!href) return "";
  if (/^\s*javascript:/i.test(href)) return "";
  if (/^(https?:|mailto:|\/|#)/i.test(href))
    return href.replace(/"/g, "&quot;");
  return "";
}

function cleanHtml(html) {
  let value = String(html || "");

  // 个人本地工具的轻量白名单清理：统一正文模板，去掉外部样式、脚本、事件属性。
  value = value
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<\s*(script|style|iframe|object|embed|svg|math|meta|link)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
      "",
    )
    .replace(
      /<\s*(script|style|iframe|object|embed|svg|math|meta|link)[^>]*\/?\s*>/gi,
      "",
    )
    .replace(/\s+on\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(
      /\s+(style|class|id|data-[\w-]+|contenteditable|spellcheck|role|aria-[\w-]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,
      "",
    )
    .replace(
      /\s+(width|height|align|valign|border|cellspacing|cellpadding|bgcolor|dir|lang)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,
      "",
    )
    .replace(/<\s*\/?\s*(span|font|center)\b[^>]*>/gi, "")
    .replace(/<\s*(div|section|article|main|header|footer)\b[^>]*>/gi, "<p>")
    .replace(/<\s*\/\s*(div|section|article|main|header|footer)\s*>/gi, "</p>")
    .replace(/<\s*h1\b[^>]*>/gi, "<h2>")
    .replace(/<\s*\/\s*h1\s*>/gi, "</h2>")
    .replace(/<\s*h[4-6]\b[^>]*>/gi, "<h3>")
    .replace(/<\s*\/\s*h[4-6]\s*>/gi, "</h3>")
    .replace(/<\s*b\b[^>]*>/gi, "<strong>")
    .replace(/<\s*\/\s*b\s*>/gi, "</strong>")
    .replace(/<\s*i\b[^>]*>/gi, "<em>")
    .replace(/<\s*\/\s*i\s*>/gi, "</em>");

  value = value.replace(/<a\b([^>]*)>/gi, (match, attrs) => {
    const hrefMatch = String(attrs || "").match(
      /href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i,
    );
    const href = sanitizeHref(
      hrefMatch ? hrefMatch[2] || hrefMatch[3] || hrefMatch[4] || "" : "",
    );
    return href
      ? `<a href="${href}" target="_blank" rel="noopener noreferrer">`
      : "<a>";
  });

  value = value.replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, (match, tag) => {
    const allowed = new Set([
      "a",
      "blockquote",
      "br",
      "code",
      "em",
      "h2",
      "h3",
      "li",
      "ol",
      "p",
      "pre",
      "strong",
      "u",
      "ul",
      "table",
      "thead",
      "tbody",
      "tfoot",
      "tr",
      "th",
      "td",
    ]);
    return allowed.has(String(tag).toLowerCase()) ? match : "";
  });

  return value
    .replace(/<p>\s*<\/p>/gi, "")
    .replace(/(?:<br>\s*){3,}/gi, "<br><br>")
    .trim();
}

function readKnowledgeIndex() {
  const index = readJson(files.knowledgeIndex, { version: 1, records: [] });
  if (!Array.isArray(index.records)) index.records = [];
  return index;
}

function saveKnowledgeIndex(index) {
  writeJsonAtomic(files.knowledgeIndex, index);
}

function recordDir(id) {
  return path.join(KNOWLEDGE_DIR, id);
}

function findDuplicateTitle(records, title, excludeId = null) {
  const key = normalizeTitleKey(title);
  if (!key) return null;
  return (
    records.find(
      (record) =>
        record.id !== excludeId && normalizeTitleKey(record.title) === key,
    ) || null
  );
}

function duplicateTitleResponse(record) {
  return {
    duplicate: Boolean(record),
    record: record
      ? {
          id: record.id,
          title: record.title,
          category: record.category,
          updatedAt: record.updatedAt,
        }
      : null,
  };
}

function buildKnowledgeMeta(input, existing = {}) {
  const questionHtml = cleanHtml(input.questionHtml);
  const answerHtml = cleanHtml(input.answerHtml);
  const title =
    normalizeText(input.title) ||
    htmlToPlainText(questionHtml).slice(0, 80) ||
    "未命名题目";
  const category = normalizeText(input.category) || "未分类";
  const tags = normalizeTags(input.tags);
  const now = new Date().toISOString();
  const plainQuestion = htmlToPlainText(questionHtml);
  const plainAnswer = htmlToPlainText(answerHtml);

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
      .toLowerCase(),
    questionHtml,
    answerHtml,
  };
}

ensureStorage();

app.use(express.json({ limit: "12mb" }));
app.use(
  express.static(PUBLIC_DIR, {
    setHeaders(res, filePath) {
      if (filePath.endsWith(".html"))
        res.setHeader("Content-Type", "text/html; charset=utf-8");
      if (filePath.endsWith(".js"))
        res.setHeader("Content-Type", "application/javascript; charset=utf-8");
      if (filePath.endsWith(".css"))
        res.setHeader("Content-Type", "text/css; charset=utf-8");
      if (filePath.endsWith(".json"))
        res.setHeader("Content-Type", "application/json; charset=utf-8");
    },
  }),
);

app.get("/", (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, config.paths.publicEntry));
});

app.get("/api/shortcuts", (req, res) => {
  res.json(readJson(files.shortcuts, []));
});

app.get("/api/study/state", (req, res) => {
  res.json(
    readJson(files.studyState, { isStudying: false, startAt: null, note: "" }),
  );
});

app.put("/api/study/state", (req, res) => {
  const state = readJson(files.studyState, {
    isStudying: false,
    startAt: null,
    note: "",
  });
  state.note = String(req.body.note || "");
  writeJsonAtomic(files.studyState, state);
  res.json(state);
});

app.post("/api/study/start", (req, res) => {
  const state = readJson(files.studyState, {
    isStudying: false,
    startAt: null,
    note: "",
  });
  if (state.isStudying) return res.json(state);

  const nextState = {
    isStudying: true,
    startAt: new Date().toISOString(),
    note: String(req.body.note || ""),
  };
  writeJsonAtomic(files.studyState, nextState);
  res.status(201).json(nextState);
});

app.post("/api/study/stop", (req, res) => {
  const state = readJson(files.studyState, {
    isStudying: false,
    startAt: null,
    note: "",
  });
  if (!state.isStudying || !state.startAt)
    return res.status(400).json({ message: "当前没有正在进行的学习计时" });

  const endAt = new Date().toISOString();
  const note = Object.prototype.hasOwnProperty.call(req.body, "note")
    ? String(req.body.note || "")
    : String(state.note || "");
  const record = {
    id: makeId(),
    startAt: state.startAt,
    endAt,
    durationMs: Math.max(
      0,
      new Date(endAt).getTime() - new Date(state.startAt).getTime(),
    ),
    note,
    createdAt: endAt,
    updatedAt: endAt,
  };

  appendStudyEvent({ type: "create", record, createdAt: endAt });
  const nextState = { isStudying: false, startAt: null, note: "" };
  writeJsonAtomic(files.studyState, nextState);
  res.status(201).json(record);
});

app.get("/api/study/logs", (req, res) => {
  const limit = Math.min(Number(req.query.limit || 50), 300);
  const offset = Math.max(Number(req.query.offset || 0), 0);
  const records = filterStudyRecords(req);
  res.json({
    total: records.length,
    offset,
    limit,
    items: records.slice(offset, offset + limit),
  });
});

app.get("/api/study/stats", (req, res) => {
  res.json(buildStudyStats(replayStudyRecords()));
});

app.put("/api/study/logs/:id", (req, res) => {
  const id = safeId(req.params.id);
  if (!id) return res.status(400).json({ message: "非法记录 ID" });
  const records = replayStudyRecords();
  const current = records.find((item) => item.id === id);
  if (!current) return res.status(404).json({ message: "记录不存在" });

  const startAt = normalizeText(req.body.startAt) || current.startAt;
  const endAt = normalizeText(req.body.endAt) || current.endAt;
  const durationMs = Math.max(
    0,
    new Date(endAt).getTime() - new Date(startAt).getTime(),
  );
  const changes = {
    startAt,
    endAt,
    durationMs,
    note: String(req.body.note || ""),
  };
  const updatedAt = new Date().toISOString();
  appendStudyEvent({ type: "update", id, changes, updatedAt });
  res.json({ ...current, ...changes, updatedAt });
});

app.delete("/api/study/logs/:id", (req, res) => {
  const id = safeId(req.params.id);
  if (!id) return res.status(400).json({ message: "非法记录 ID" });
  const exists = replayStudyRecords().some((item) => item.id === id);
  if (!exists) return res.status(404).json({ message: "记录不存在" });
  appendStudyEvent({ type: "delete", id, deletedAt: new Date().toISOString() });
  res.json({ ok: true });
});

app.get("/api/calendar-notes", (req, res) => {
  res.json(readJson(files.calendarNotes, {}));
});

app.put("/api/calendar-notes/:date", (req, res) => {
  const date = normalizeText(req.params.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    return res.status(400).json({ message: "日期格式应为 YYYY-MM-DD" });
  const notes = readJson(files.calendarNotes, {});
  const note = String(req.body.note || "").trim();
  if (note) notes[date] = note;
  else delete notes[date];
  writeJsonAtomic(files.calendarNotes, notes);
  res.json({ date, note: notes[date] || "" });
});

app.get("/api/knowledge", (req, res) => {
  const q = normalizeText(req.query.q).toLowerCase();
  const category = normalizeText(req.query.category);
  const tag = normalizeText(req.query.tag);
  const limit = Math.min(Number(req.query.limit || 50), 200);
  const offset = Math.max(Number(req.query.offset || 0), 0);
  const index = readKnowledgeIndex();

  const categories = [
    ...new Set(index.records.map((item) => item.category).filter(Boolean)),
  ].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const tags = [
    ...new Set(index.records.flatMap((item) => item.tags || [])),
  ].sort((a, b) => a.localeCompare(b, "zh-CN"));

  let records = index.records;
  if (q)
    records = records.filter((item) =>
      String(item.searchText || "").includes(q),
    );
  if (category) records = records.filter((item) => item.category === category);
  if (tag) records = records.filter((item) => (item.tags || []).includes(tag));
  records = records
    .slice()
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

  res.json({
    total: records.length,
    offset,
    limit,
    items: records
      .slice(offset, offset + limit)
      .map(({ searchText, ...item }) => item),
    categories,
    tags,
  });
});

app.get("/api/knowledge/title-check", (req, res) => {
  const title = normalizeText(req.query.title);
  const excludeId = safeId(req.query.excludeId || "") || null;
  const index = readKnowledgeIndex();
  const duplicate = findDuplicateTitle(index.records, title, excludeId);
  res.json(duplicateTitleResponse(duplicate));
});

app.get("/api/knowledge/:id", (req, res) => {
  const id = safeId(req.params.id);
  if (!id) return res.status(400).json({ message: "非法记录 ID" });
  const index = readKnowledgeIndex();
  const meta = index.records.find((item) => item.id === id);
  if (!meta) return res.status(404).json({ message: "记录不存在" });

  const dir = recordDir(id);
  const questionPath = path.join(dir, "question.html");
  const answerPath = path.join(dir, "answer.html");
  res.json({
    ...meta,
    questionHtml: fs.existsSync(questionPath)
      ? fs.readFileSync(questionPath, "utf8")
      : "",
    answerHtml: fs.existsSync(answerPath)
      ? fs.readFileSync(answerPath, "utf8")
      : "",
  });
});

app.post("/api/knowledge", (req, res) => {
  const meta = buildKnowledgeMeta(req.body || {});
  const index = readKnowledgeIndex();
  const duplicate = findDuplicateTitle(index.records, meta.title);

  if (duplicate && !req.body.allowDuplicateTitle) {
    return res
      .status(409)
      .json({ message: "标题已存在", ...duplicateTitleResponse(duplicate) });
  }

  const dir = recordDir(meta.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "question.html"), meta.questionHtml, "utf8");
  fs.writeFileSync(path.join(dir, "answer.html"), meta.answerHtml, "utf8");

  const { questionHtml, answerHtml, ...storedMeta } = meta;
  index.records.unshift(storedMeta);
  saveKnowledgeIndex(index);
  res.status(201).json({ id: meta.id });
});

app.put("/api/knowledge/:id", (req, res) => {
  const id = safeId(req.params.id);
  if (!id) return res.status(400).json({ message: "非法记录 ID" });
  const index = readKnowledgeIndex();
  const position = index.records.findIndex((item) => item.id === id);
  if (position === -1) return res.status(404).json({ message: "记录不存在" });

  const meta = buildKnowledgeMeta(req.body || {}, index.records[position]);
  const duplicate = findDuplicateTitle(index.records, meta.title, id);
  if (duplicate && !req.body.allowDuplicateTitle) {
    return res
      .status(409)
      .json({ message: "标题已存在", ...duplicateTitleResponse(duplicate) });
  }

  const dir = recordDir(meta.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "question.html"), meta.questionHtml, "utf8");
  fs.writeFileSync(path.join(dir, "answer.html"), meta.answerHtml, "utf8");

  const { questionHtml, answerHtml, ...storedMeta } = meta;
  index.records[position] = storedMeta;
  saveKnowledgeIndex(index);
  res.json({ id: meta.id });
});

app.delete("/api/knowledge/:id", (req, res) => {
  const id = safeId(req.params.id);
  if (!id) return res.status(400).json({ message: "非法记录 ID" });
  const index = readKnowledgeIndex();
  const nextRecords = index.records.filter((item) => item.id !== id);
  if (nextRecords.length === index.records.length)
    return res.status(404).json({ message: "记录不存在" });
  index.records = nextRecords;
  saveKnowledgeIndex(index);
  fs.rmSync(recordDir(id), { recursive: true, force: true });
  res.json({ ok: true });
});

app.use((req, res) => {
  res
    .status(404)
    .type("text/plain; charset=utf-8")
    .send(`页面不存在：${req.originalUrl}`);
});

app.listen(PORT, HOST, () => {
  console.log(`网站已启动：http://localhost:${PORT}`);
});
