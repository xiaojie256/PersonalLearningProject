# 学习计时完整替换项目

## 放置目录

用本压缩包里的 `学习计时` 文件夹，替换你的原目录：

```txt
E:\PpProjects\测试型小项目\学习计时
```

建议先把原目录复制一份备份，再替换。

## 启动

进入项目目录：

```bash
cd /d E:\PpProjects\测试型小项目\学习计时
npm install
npm start
```

浏览器打开：

```txt
http://localhost:10706
```

## 页面

```txt
http://localhost:10706/              主页
http://localhost:10706/timer.html    学习计时器
http://localhost:10706/knowledge.html 知识记录
```

## 文件存储

学习记录：

```txt
data\study-log.jsonl
backend\study-log.jsonl
```

当前计时状态：

```txt
data\study-state.json
```

日历备注：

```txt
data\calendar-notes.json
```

知识记录索引：

```txt
data\knowledge-index.json
```

知识记录 HTML 正文：

```txt
data\knowledge\记录ID\question.html
data\knowledge\记录ID\answer.html
```

## 这次修改方式

本次是完整替换项目，不是局部替换。原项目中的 `data`、`backend`、`config.js`、`package-lock.json` 已按你上传的项目情况保留，并新增了：

```txt
server.js
package.json
public\index.html
public\timer.html
public\knowledge.html
public\css\app.css
public\js\home.js
public\js\timer.js
public\js\knowledge.js
data\shortcuts.json
data\knowledge-index.json
data\knowledge\
```
