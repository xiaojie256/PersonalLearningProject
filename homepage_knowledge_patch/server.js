const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT || 3000);

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const SHORTCUTS_PATH = path.join(DATA_DIR, 'shortcuts.json');
const KNOWLEDGE_DIR = path.join(DATA_DIR, 'knowledge');
const KNOWLEDGE_INDEX_PATH = path.join(DATA_DIR, 'knowledge-index.json');

function ensureStorage() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(KNOWLEDGE_DIR, { recursive: true });

  if (!fs.existsSync(SHORTCUTS_PATH)) {
    fs.writeFileSync(SHORTCUTS_PATH, JSON.stringify([], null, 2), 'utf8');
  }

  if (!fs.existsSync(KNOWLEDGE_INDEX_PATH)) {
    fs.writeFileSync(KNOWLEDGE_INDEX_PATH, JSON.stringify({ version: 1, records: [] }, null, 2), 'utf8');
  }
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  const tempPath = `${filePath}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

function normalizeText(value) {
  return String(value || '').trim();
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return tags.map(normalizeText).filter(Boolean).slice(0, 20);
  }
  return String(tags || '')
    .split(/[，,\s]+/)
    .map(normalizeText)
    .filter(Boolean)
    .slice(0, 20);
}

function makeId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function recordDir(id) {
  return path.join(KNOWLEDGE_DIR, id);
}

function htmlToPlainText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanHtml(html) {
  // 本地个人工具的轻量防护：去掉脚本、事件属性与 javascript: 链接，同时保留常见富文本标签。
  // 如果以后要开放给别人使用，建议替换为 sanitize-html / DOMPurify 等成熟方案。
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son\w+\s*=\s*'[^']*'/gi, '')
    .replace(/\son\w+\s*=\s*[^\s>]+/gi, '')
    .replace(/javascript:/gi, '');
}

function readKnowledgeIndex() {
  const data = readJson(KNOWLEDGE_INDEX_PATH, { version: 1, records: [] });
  if (!Array.isArray(data.records)) data.records = [];
  return data;
}

function saveKnowledgeIndex(data) {
  writeJsonAtomic(KNOWLEDGE_INDEX_PATH, data);
}

function buildRecordMeta(input, existing = {}) {
  const questionHtml = cleanHtml(input.questionHtml);
  const answerHtml = cleanHtml(input.answerHtml);
  const title = normalizeText(input.title) || htmlToPlainText(questionHtml).slice(0, 60) || '未命名题目';
  const category = normalizeText(input.category) || '未分类';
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
    excerpt: plainAnswer.slice(0, 120),
    searchText: [title, category, tags.join(' '), plainQuestion, plainAnswer].join(' ').toLowerCase(),
  };
}

ensureStorage();

app.use(express.json({ limit: '8mb' }));
app.use(express.static(PUBLIC_DIR, {
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
    }
    if (filePath.endsWith('.js')) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    }
    if (filePath.endsWith('.css')) {
      res.setHeader('Content-Type', 'text/css; charset=utf-8');
    }
  }
}));

app.get('/api/shortcuts', (req, res) => {
  res.json(readJson(SHORTCUTS_PATH, []));
});

app.get('/api/knowledge', (req, res) => {
  const q = normalizeText(req.query.q).toLowerCase();
  const category = normalizeText(req.query.category);
  const tag = normalizeText(req.query.tag);
  const limit = Math.min(Number(req.query.limit || 30), 100);
  const offset = Math.max(Number(req.query.offset || 0), 0);

  const index = readKnowledgeIndex();
  const categories = [...new Set(index.records.map(item => item.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const tags = [...new Set(index.records.flatMap(item => item.tags || []))].sort((a, b) => a.localeCompare(b, 'zh-CN'));

  let records = index.records;
  if (q) records = records.filter(item => item.searchText.includes(q));
  if (category) records = records.filter(item => item.category === category);
  if (tag) records = records.filter(item => (item.tags || []).includes(tag));

  records = records
    .slice()
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

  res.json({
    total: records.length,
    offset,
    limit,
    items: records.slice(offset, offset + limit).map(({ searchText, ...item }) => item),
    categories,
    tags,
  });
});

app.get('/api/knowledge/:id', (req, res) => {
  const index = readKnowledgeIndex();
  const meta = index.records.find(item => item.id === req.params.id);
  if (!meta) return res.status(404).json({ message: '记录不存在' });

  const dir = recordDir(meta.id);
  const questionPath = path.join(dir, 'question.html');
  const answerPath = path.join(dir, 'answer.html');

  res.json({
    ...meta,
    questionHtml: fs.existsSync(questionPath) ? fs.readFileSync(questionPath, 'utf8') : '',
    answerHtml: fs.existsSync(answerPath) ? fs.readFileSync(answerPath, 'utf8') : '',
  });
});

app.post('/api/knowledge', (req, res) => {
  const meta = buildRecordMeta(req.body);
  const dir = recordDir(meta.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'question.html'), cleanHtml(req.body.questionHtml), 'utf8');
  fs.writeFileSync(path.join(dir, 'answer.html'), cleanHtml(req.body.answerHtml), 'utf8');

  const index = readKnowledgeIndex();
  index.records.unshift(meta);
  saveKnowledgeIndex(index);
  res.status(201).json({ id: meta.id });
});

app.put('/api/knowledge/:id', (req, res) => {
  const index = readKnowledgeIndex();
  const position = index.records.findIndex(item => item.id === req.params.id);
  if (position === -1) return res.status(404).json({ message: '记录不存在' });

  const existing = index.records[position];
  const meta = buildRecordMeta(req.body, existing);
  const dir = recordDir(meta.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'question.html'), cleanHtml(req.body.questionHtml), 'utf8');
  fs.writeFileSync(path.join(dir, 'answer.html'), cleanHtml(req.body.answerHtml), 'utf8');

  index.records[position] = meta;
  saveKnowledgeIndex(index);
  res.json({ id: meta.id });
});

app.delete('/api/knowledge/:id', (req, res) => {
  const index = readKnowledgeIndex();
  const nextRecords = index.records.filter(item => item.id !== req.params.id);
  if (nextRecords.length === index.records.length) return res.status(404).json({ message: '记录不存在' });

  index.records = nextRecords;
  saveKnowledgeIndex(index);
  fs.rmSync(recordDir(req.params.id), { recursive: true, force: true });
  res.json({ ok: true });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`网站已启动：http://localhost:${PORT}`);
});
