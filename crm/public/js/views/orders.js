/** Заказы: список, статусы, создание с позициями и НДС. */
import { api, empty, field, h, money, mount, ORDER_STATUSES, sheet, toast, when } from "../core.js";
import { openPrintMenu } from "./print.js";

export async function renderOrders(page) {
  const table = h("div");

  const load = async () => {
    const orders = await api("/orders");
    mount(table,
      orders.length
        ? h("table", { class: "table" },
            h("thead", {}, h("tr", {},
              h("th", {}, "Номер"), h("th", {}, "Позиции"), h("th", {}, "Статус"),
              h("th", { class: "num" }, "Сумма"), h("th", {}, "Создан"), h("th", {}, "Документы")
            )),
            h("tbody", {}, ...orders.map((o) =>
              h("tr", {},
                h("td", { class: "mono" }, o.number),
                h("td", { style: { color: "var(--ink-2)" } },
                  o.items.map((i) => i.name).join(", ") || "—"),
                h("td", {},
                  h("select", {
                    onchange: async (e) => {
                      try {
                        await api(`/orders/${o.id}`, { method: "PATCH", body: { status: e.target.value } });
                        toast("Статус обновлён");
                        load();
                      } catch (err) { toast(err.message); }
                    },
                    style: { width: "auto", padding: "3px 8px", fontSize: "13px" },
                  }, ...Object.entries(ORDER_STATUSES).map(([k, v]) =>
                    h("option", { value: k, ...(k === o.status ? { selected: true } : {}) }, v)))
                ),
                h("td", { class: "num" }, money(o.total)),
                h("td", { style: { color: "var(--ink-4)", fontSize: "13px" } }, when(o.created_at)),
                h("td", {},
                  h("button", { class: "btn quiet", onclick: () => openPrintMenu({ order_id: o.id }) }, "Печать"))
              )
            ))
          )
        : empty("Заказов пока нет")
    );
  };

  mount(page,
    h("div", { class: "line", style: { marginBottom: "26px" } },
      h("div", {},
        h("h1", { class: "page-title display" }, "Заказы"),
        h("p", { class: "page-sub", style: { margin: 0 } }, "Позиции, ставки НДС и статусы — основа для счёта, чека и обмена с 1С.")
      ),
      h("div", { class: "spacer" }),
      h("button", { class: "btn solid", onclick: () => openCreate(load) }, "Новый заказ")
    ),
    table
  );

  await load();
}

function openCreate(onDone) {
  const contact = h("select", {}, h("option", { value: "" }, "— не выбран —"));
  const comment = h("textarea", { placeholder: "Условия, сроки, договорённости" });
  const itemsHost = h("div", { class: "stack", style: { gap: "8px", marginBottom: "10px" } });
  const totalLabel = h("b", { class: "display", style: { fontSize: "22px" } }, money(0));
  const save = h("button", { class: "btn solid wide", type: "submit" }, "Создать заказ");
  const rows = [];

  api("/contacts").then((list) =>
    list.forEach((c) => contact.append(h("option", { value: String(c.id) }, c.full_name)))
  );

  const recalc = () => {
    const total = rows.reduce((s, r) => s + Number(r.qty.value || 0) * Number(r.price.value || 0), 0);
    totalLabel.textContent = money(total);
  };

  const addRow = () => {
    const name = h("input", { type: "text", placeholder: "Наименование" });
    const qty = h("input", { type: "number", value: "1", min: "0", step: "0.01", style: { width: "72px" }, oninput: recalc });
    const price = h("input", { type: "number", value: "0", min: "0", step: "100", style: { width: "110px" }, oninput: recalc });
    const row = { name, qty, price };
    rows.push(row);
    const node = h("div", { class: "line", style: { gap: "8px" } },
      name, qty, price,
      h("button", {
        class: "btn quiet", type: "button",
        onclick: () => { rows.splice(rows.indexOf(row), 1); node.remove(); recalc(); },
      }, "✕")
    );
    itemsHost.append(node);
  };
  addRow();

  const close = sheet("Новый заказ",
    h("form", {
      onsubmit: async (e) => {
        e.preventDefault();
        save.disabled = true;
        try {
          await api("/orders", {
            method: "POST",
            body: {
              contact_id: contact.value ? Number(contact.value) : null,
              comment: comment.value,
              items: rows
                .filter((r) => r.name.value.trim())
                .map((r) => ({ name: r.name.value, quantity: Number(r.qty.value), price: Number(r.price.value) })),
            },
          });
          toast("Заказ создан");
          close();
          onDone();
        } catch (err) { toast(err.message); save.disabled = false; }
      },
    },
      field("Клиент", contact),
      h("label", { style: { fontSize: "12px", color: "var(--ink-3)", display: "block", marginBottom: "6px" } },
        "Позиции · наименование, количество, цена"),
      itemsHost,
      h("button", { class: "btn quiet", type: "button", onclick: addRow, style: { marginBottom: "14px" } }, "+ Добавить позицию"),
      field("Комментарий", comment),
      h("div", { class: "line", style: { marginBottom: "16px" } },
        h("span", { style: { color: "var(--ink-3)", fontSize: "13px" } }, "Итого"),
        h("div", { class: "spacer" }),
        totalLabel
      ),
      save
    )
  );
}
