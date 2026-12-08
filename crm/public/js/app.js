/** Оболочка приложения: маршрутизация, боковая панель, командная строка. */
import { api, h, initials, mount, overlay, token, toast, CHANNELS, dueLabel, money } from "./core.js";

import { renderLogin, renderRegister } from "./views/gate.js";
import { renderDashboard } from "./views/dashboard.js";
import { renderInbox } from "./views/inbox.js";
import { renderTasks } from "./views/tasks.js";
import { renderContacts } from "./views/contacts.js";
import { renderDeals } from "./views/deals.js";
import { renderOrders } from "./views/orders.js";
import { renderSettings } from "./views/settings.js";

export const state = { user: null, stats: null };

const NAV = [
  { path: "/", label: "Обзор", glyph: "◇", render: renderDashboard, crumb: "Обзор" },
  { path: "/inbox", label: "Диалоги", glyph: "❐", render: renderInbox, crumb: "Диалоги", full: true },
  { path: "/tasks", label: "Задачи", glyph: "✓", render: renderTasks, crumb: "Задачи" },
  { path: "/contacts", label: "Клиенты", glyph: "☰", render: renderContacts, crumb: "Клиенты" },
  { path: "/deals", label: "Сделки", glyph: "⊞", render: renderDeals, crumb: "Сделки" },
  { path: "/orders", label: "Заказы", glyph: "▤", render: renderOrders, crumb: "Заказы" },
  { path: "/settings", label: "Настройки", glyph: "⚙", render: renderSettings, crumb: "Настройки" },
];

const root = () => document.getElementById("root");
export const go = (path) => { location.hash = `#${path}`; };
const currentPath = () => (location.hash || "#/").slice(1).split("?")[0] || "/";

/* ---------- Тема ---------- */
export function toggleTheme() {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("cloudstuff.crm.theme", next);
  return next;
}

/* ---------- Боковая панель ---------- */
function rail(active) {
  const { user, stats } = state;
  return h("aside", { class: "rail" },
    h("div", { class: "rail-brand" }, h("div", { class: "mark" }, "CS"), h("b", {}, "CloudStuff")),

    h("button", { class: "rail-search", onclick: openPalette },
      h("span", {}, "⌕"), h("span", {}, "Поиск"), h("kbd", {}, "⌘K")
    ),

    h("div", { class: "rail-group" },
      h("span", { class: "eyebrow", style: { display: "block", padding: "0 8px 6px" } }, "Работа"),
      ...NAV.map((item) =>
        h("a", {
          class: "rail-item" + (item.path === active ? " active" : ""),
          href: `#${item.path}`,
        },
          h("span", { class: "glyph" }, item.glyph),
          h("span", {}, item.label),
          item.path === "/inbox" && stats?.unread ? h("span", { class: "tally" }, String(stats.unread)) : null,
          item.path === "/tasks" && stats?.tasks?.today
            ? h("span", { class: "tally" + (stats.tasks.overdue ? " warn" : "") }, String(stats.tasks.today))
            : null
        )
      )
    ),

    h("div", { class: "rail-foot" },
      h("div", {
        class: "rail-user",
        onclick: () => {
          if (confirm("Выйти из системы?")) { token.set(null); state.user = null; go("/login"); render(); }
        },
      },
        h("div", { class: "avatar" }, initials(user?.full_name || user?.email || "")),
        h("div", { class: "who" },
          h("div", {}, user?.full_name || user?.email),
          h("div", {}, ROLE_LABELS[user?.role] || user?.role)
        )
      )
    )
  );
}

const ROLE_LABELS = { admin: "Администратор", manager: "Руководитель", agent: "Менеджер", viewer: "Наблюдатель" };

/* ---------- Командная строка (⌘K) ---------- */
export async function openPalette() {
  const input = h("input", { type: "search", placeholder: "Клиент, компания, сделка, номер заказа…", autofocus: true });
  const results = h("div", { class: "results" });
  const box = h("div", { class: "palette" }, input, results);
  const close = overlay(box, { placement: "top" });

  const showNav = () => {
    results.replaceChildren(
      h("div", { class: "group" }, "Переходы"),
      ...NAV.map((item) =>
        h("div", { class: "hit", onclick: () => { close(); go(item.path); } },
          h("span", {}, item.glyph), h("span", {}, item.label)
        )
      )
    );
  };
  showNav();

  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) return showNav();
    timer = setTimeout(async () => {
      try {
        const data = await api(`/search?q=${encodeURIComponent(q)}`);
        const groups = [
          ["Клиенты", data.contacts, (c) => [c.full_name, c.phone || c.email, () => go("/contacts")]],
          ["Компании", data.companies, (c) => [c.name, c.inn && `ИНН ${c.inn}`, () => go("/contacts")]],
          ["Сделки", data.deals, (d) => [d.title, money(d.amount), () => go("/deals")]],
          ["Задачи", data.tasks, (t) => [t.title, dueLabel(t.due_at), () => go("/tasks")]],
          ["Заказы", data.orders, (o) => [o.number, money(o.total), () => go("/orders")]],
          ["Диалоги", data.conversations, (c) => [c.subject || c.external_chat_id, CHANNELS[c.channel_type], () => go("/inbox")]],
        ].filter(([, list]) => list?.length);

        results.replaceChildren(
          ...(groups.length
            ? groups.flatMap(([title, list, map]) => [
                h("div", { class: "group" }, title),
                ...list.map((item) => {
                  const [label, meta, action] = map(item);
                  return h("div", { class: "hit", onclick: () => { close(); action(); } },
                    h("span", {}, label),
                    meta ? h("span", { class: "meta" }, meta) : null
                  );
                }),
              ])
            : [h("div", { class: "empty" }, "Ничего не найдено")])
        );
      } catch (err) { toast(err.message); }
    }, 220);
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") results.querySelector(".hit")?.click();
  });
  setTimeout(() => input.focus(), 30);
}

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && state.user) {
    e.preventDefault();
    openPalette();
  }
});

/* ---------- Отрисовка ---------- */
export async function render() {
  const path = currentPath();

  if (!state.user) {
    if (path === "/register") return mount(root(), renderRegister());
    return mount(root(), renderLogin());
  }
  if (path === "/login" || path === "/register") return go("/");

  const item = NAV.find((n) => n.path === path) || NAV[0];
  const page = h("div", { class: item.full ? "" : "page" });

  mount(root(),
    h("div", { class: "shell" },
      rail(item.path),
      h("div", { class: "canvas" },
        h("div", { class: "topbar" },
          h("span", { class: "crumb" }, "Рабочее пространство"),
          h("span", {}, "/"),
          h("span", { class: "crumb", style: { color: "var(--ink)" } }, item.crumb),
          h("div", { class: "spacer" }),
          h("button", { class: "btn quiet", onclick: () => { toggleTheme(); render(); } },
            document.documentElement.dataset.theme === "dark" ? "Светлая тема" : "Тёмная тема"),
          h("button", { class: "btn quiet", onclick: openPalette }, "⌘K")
        ),
        page
      )
    )
  );

  try {
    await item.render(page);
  } catch (err) {
    mount(page, h("div", { class: "empty" }, err.message));
  }

  refreshStats();
}

async function refreshStats() {
  try {
    state.stats = await api("/stats");
    const unread = document.querySelector('.rail-item[href="#/inbox"] .tally');
    if (unread) unread.textContent = String(state.stats.unread || "");
    const tasks = document.querySelector('.rail-item[href="#/tasks"] .tally');
    if (tasks) tasks.textContent = String(state.stats.tasks?.today || "");
  } catch { /* тихо: счётчик не критичен */ }
}

/* ---------- Встраивание в единую админку CloudStuff ---------- */
const embeddedInCloudStuff = window.parent !== window;
if (embeddedInCloudStuff) document.documentElement.classList.add("cloudstuff-embedded");

window.addEventListener("message", async (event) => {
  if (!embeddedInCloudStuff || event.origin !== window.location.origin || event.source !== window.parent) return;
  const message = event.data || {};
  if (message.type === "CLOUDSTUFF_PARENT_PING") {
    window.parent.postMessage({ type: "CLOUDSTUFF_CRM_READY" }, window.location.origin);
    return;
  }
  if (message.type === "CLOUDSTUFF_CRM_SSO" && typeof message.assertion === "string") {
    try {
      const session = await api("/auth/cloudstuff-sso", { method: "POST", body: { assertion: message.assertion } });
      token.set(session.access_token);
      state.user = session.user;
      go(typeof message.path === "string" ? message.path : "/");
      await render();
    } catch (error) {
      mount(root(), h("div", { class: "empty" }, `Не удалось подключить рабочее пространство: ${error.message}`));
    }
    return;
  }
  if (message.type === "CLOUDSTUFF_CRM_NAVIGATE" && typeof message.path === "string" && state.user) {
    go(message.path);
    await render();
  }
});

/* ---------- Старт ---------- */
window.addEventListener("hashchange", render);

(async function boot() {
  if (!embeddedInCloudStuff) {
    mount(root(), h("div", { class: "empty" }, "CRM доступна через административную панель CloudStuff."));
    return;
  }
  if (token.get()) {
    try { state.user = await api("/auth/me"); } catch { token.set(null); }
  }
  if (!state.user) mount(root(), h("div", { class: "empty" }, "Подключаем рабочее пространство CloudStuff…"));
  else await render();
  window.parent.postMessage({ type: "CLOUDSTUFF_CRM_READY" }, window.location.origin);
})();
