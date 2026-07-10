# 首页 + 知识记录网站补丁说明

## 文件所在目录

建议放在你的项目根目录，例如：

```txt
E:\PpProjects\测试型小项目\学习计时
```

完整结构：

```txt
学习计时/
├─ server.js
├─ package.json
├─ public/
│  ├─ index.html
│  ├─ knowledge.html
│  ├─ css/
│  │  └─ app.css
│  └─ js/
│     ├─ home.js
│     └─ knowledge.js
└─ data/
   ├─ shortcuts.json
   ├─ knowledge-index.json
   └─ knowledge/
      └─ 每条记录一个目录/
         ├─ question.html
         └─ answer.html
```

## 初始数据

`data/knowledge-index.json` 是空数组，不会预置任何题目或答案。

## 快捷入口

编辑 `data/shortcuts.json`，把学习计时器的 `url` 改成你真实已有页面地址。

## 启动

```bash
npm install
npm start
```

访问：

```txt
http://localhost:3000
```
