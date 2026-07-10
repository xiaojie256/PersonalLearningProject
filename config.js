const path = require("path");

const rootDir = __dirname;
const dataDir = path.join(rootDir, "data");
const publicDir = path.join(rootDir, "public");
const backendDir = path.join(rootDir, "backend");
const knowledgeDir = path.join(dataDir, "knowledge");

const config = {
  server: {
    port: Number(process.env.STUDY_TIMER_PORT || process.env.PORT || 10706),

    // 留空表示不强行绑定具体 host。
    // 这样通常可以同时访问：
    // http://127.0.0.1:10706
    // http://localhost:10706
    host: process.env.STUDY_TIMER_HOST || "",
  },

  paths: {
    rootDir,
    dataDir,
    publicDir,
    backendDir,
    knowledgeDir,

    // 访问 / 时默认返回哪个网页文件
    publicEntry: "index.html",

    files: {
      studyLog: path.join(dataDir, "study-log.jsonl"),
      backendStudyLog: path.join(backendDir, "study-log.jsonl"),
      studyState: path.join(dataDir, "study-state.json"),
      calendarNotes: path.join(dataDir, "calendar-notes.json"),
      shortcuts: path.join(dataDir, "shortcuts.json"),
      knowledgeIndex: path.join(dataDir, "knowledge-index.json"),
    },
  },
};

module.exports = config;
