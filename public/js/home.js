const shortcutGrid = document.querySelector("#shortcutGrid");

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function accentClass(accent) {
  const allowed = new Set(["blue", "violet", "green", "amber", "rose"]);
  return allowed.has(accent) ? `accent-${accent}` : "accent-blue";
}

function renderShortcuts(shortcuts) {
  if (!shortcuts.length) {
    shortcutGrid.innerHTML = '<p class="empty-state">还没有快捷入口。请编辑 data/shortcuts.json 添加 URL。</p>';
    return;
  }

  shortcutGrid.innerHTML = shortcuts.map(item => `
    <a class="shortcut-card ${accentClass(item.accent)}" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">
      <span class="card-orb"></span>
      <strong>${escapeHtml(item.title)}</strong>
      <span>${escapeHtml(item.description || "")}</span>
      <em>新标签页打开 ↗</em>
    </a>
  `).join("");
}

async function initHome() {
  try {
    const response = await fetch("/api/shortcuts");
    const shortcuts = await response.json();
    renderShortcuts(Array.isArray(shortcuts) ? shortcuts : []);
  } catch (error) {
    shortcutGrid.innerHTML = '<p class="empty-state">快捷入口加载失败，请确认 Node 服务正在运行。</p>';
  }
}

initHome();
