const shortcutGrid = document.querySelector("#shortcutGrid");

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(value) {
  const url = String(value || "").trim();
  if (!url) return "#";

  try {
    const parsed = new URL(url, "http://local.invalid/");
    if (["http:", "https:", "mailto:"].includes(parsed.protocol)) return url;
  } catch (error) {
    // 非法 URL 统一退回不可跳转占位符。
  }

  return "#";
}

function accentClass(accent) {
  const allowed = new Set(["blue", "violet", "green", "amber", "rose"]);
  return allowed.has(accent) ? `accent-${accent}` : "accent-blue";
}

function renderShortcuts(shortcuts) {
  if (!shortcutGrid) return;

  const items = Array.isArray(shortcuts)
    ? shortcuts.filter(item => item && typeof item === "object")
    : [];

  if (!items.length) {
    shortcutGrid.innerHTML =
      '<p class="empty-state">还没有快捷入口。请编辑 data/shortcuts.json 添加 URL。</p>';
    return;
  }

  shortcutGrid.innerHTML = items
    .map(
      (item) => `
        <a class="shortcut-card ${accentClass(item.accent)}" href="${escapeHtml(safeUrl(item.url))}" target="_blank" rel="noopener noreferrer">
          <span class="card-orb"></span>
          <strong>${escapeHtml(item.title || "未命名入口")}</strong>
          <span>${escapeHtml(item.description || "")}</span>
          <em>新标签页打开 ↗</em>
        </a>
      `,
    )
    .join("");
}

async function initHome() {
  if (!shortcutGrid) return;

  try {
    const response = await fetch("/api/shortcuts", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const shortcuts = await response.json();
    renderShortcuts(shortcuts);
  } catch (error) {
    shortcutGrid.innerHTML =
      '<p class="empty-state">快捷入口加载失败，请确认 Node 服务正在运行，并检查 /api/shortcuts。</p>';
    console.error("快捷入口加载失败：", error);
  }
}

initHome();
