/**
 * Мастер импорта: файл → сопоставление колонок → предпросмотр → запись.
 *
 * Выгрузки amoCRM и Битрикс24 распознаются по заголовкам, колонки
 * раскладываются сами — человеку остаётся проверить и подтвердить.
 * Перед записью можно прогнать «вхолостую» и увидеть, сколько карточек
 * создастся, а сколько дополнит существующие.
 */
import { api, empty, field, h, mount, sheet, toast, upload } from "../core.js";

const ENTITIES = { contacts: "Клиенты", companies: "Компании", deals: "Сделки" };

export function openImport(onDone) {
  const body = h("div");
  const close = sheet("Импорт из Excel или CSV", body);
  step1(body, onDone, close);
}

/* ---------- Шаг 1: файл ---------- */

function step1(host, onDone, close) {
  const entity = h("select", {}, ...Object.entries(ENTITIES).map(([k, v]) => h("option", { value: k }, v)));
  const file = h("input", { type: "file", accept: ".csv,.xlsx,.txt" });
  const status = h("div", { style: { fontSize: "12.5px", color: "var(--ink-4)" } });

  mount(host,
    h("div", {},
      h("p", { style: { fontSize: "13.5px", color: "var(--ink-3)", marginTop: 0 } },
        "Поддерживаются .xlsx и .csv, включая выгрузки amoCRM и Битрикс24. " +
        "Первая строка файла — заголовки колонок."),
      field("Что импортируем", entity),
      field("Файл", file),
      status,
      h("button", {
        class: "btn solid wide",
        style: { marginTop: "16px" },
        onclick: async () => {
          if (!file.files?.length) return toast("Выберите файл");
          status.textContent = "Читаем файл…";
          try {
            const preview = await upload(`/import/preview?entity=${entity.value}`, file.files[0]);
            step2(host, preview, onDone, close);
          } catch (err) {
            status.textContent = "";
            toast(err.message);
          }
        },
      }, "Загрузить и посмотреть")
    )
  );
}

/* ---------- Шаг 2: сопоставление ---------- */

function step2(host, preview, onDone, close) {
  const mapping = { ...preview.mapping };
  const fieldOptions = Object.entries(preview.fields);

  const selectFor = (index) => {
    const select = h("select", { style: { width: "100%", padding: "4px 8px", fontSize: "13px" } },
      h("option", { value: "" }, "— не импортировать —"),
      ...fieldOptions.map(([key, meta]) =>
        h("option", { value: key, ...(mapping[index] === key ? { selected: true } : {}) },
          meta.label + (meta.required ? " *" : ""))
      )
    );
    select.addEventListener("change", () => {
      if (select.value) mapping[index] = select.value;
      else delete mapping[index];
    });
    return select;
  };

  const result = h("div");

  mount(host,
    h("div", {},
      h("div", { class: "line", style: { marginBottom: "12px", gap: "8px" } },
        h("span", { class: "chip" }, preview.profile_label),
        h("span", { class: "chip plain" }, `${preview.total} строк`),
        h("span", { class: "chip plain" }, preview.filename)
      ),
      h("p", { style: { fontSize: "13px", color: "var(--ink-3)", marginTop: 0 } },
        "Проверьте сопоставление колонок. Звёздочкой отмечены обязательные поля."),

      h("div", { style: { maxHeight: "320px", overflow: "auto", marginBottom: "16px" } },
        h("table", { class: "table" },
          h("thead", {}, h("tr", {}, h("th", {}, "Колонка файла"), h("th", {}, "Поле CRM"), h("th", {}, "Пример"))),
          h("tbody", {}, ...preview.headers.map((header, index) =>
            h("tr", {},
              h("td", { style: { fontWeight: 500 } }, header || `Колонка ${index + 1}`),
              h("td", {}, selectFor(index)),
              h("td", { style: { color: "var(--ink-4)", fontSize: "12.5px" } },
                preview.sample.map((row) => row[index]).filter(Boolean).slice(0, 2).join(" · ") || "—")
            )
          ))
        )
      ),

      result,

      h("div", { class: "line", style: { gap: "8px" } },
        h("button", {
          class: "btn",
          onclick: async () => {
            try {
              const stats = await api("/import/apply", { method: "POST", body: { id: preview.id, mapping, dry_run: true } });
              mount(result, summary(stats, true));
            } catch (err) { toast(err.message); }
          },
        }, "Проверить вхолостую"),
        h("button", {
          class: "btn solid",
          onclick: async () => {
            try {
              const stats = await api("/import/apply", { method: "POST", body: { id: preview.id, mapping } });
              mount(result, summary(stats, false));
              toast(`Импорт завершён: ${stats.created} новых, ${stats.updated} дополнено`);
              onDone?.();
            } catch (err) { toast(err.message); }
          },
        }, "Импортировать"),
        h("div", { class: "spacer" }),
        h("button", { class: "btn quiet", onclick: () => close() }, "Закрыть")
      )
    )
  );
}

function summary(stats, dry) {
  return h("div", { class: "panel", style: { marginBottom: "16px" } },
    h("div", { class: "line", style: { gap: "8px", marginBottom: "8px" } },
      h("span", { class: "chip" }, dry ? "пробный прогон" : "импорт выполнен"),
      h("span", { class: "chip plain" }, `создано ${stats.created}`),
      h("span", { class: "chip plain" }, `дополнено ${stats.updated}`),
      stats.skipped ? h("span", { class: "chip warn" }, `пропущено ${stats.skipped}`) : null
    ),
    stats.errors.length
      ? h("div", { style: { fontSize: "12.5px", color: "var(--ink-3)" } },
          ...stats.errors.slice(0, 8).map((e) => h("div", {}, `строка ${e.row}: ${e.detail}`)))
      : null
  );
}

/* ---------- История импортов ---------- */

export async function importHistory(host) {
  const runs = await api("/import/runs");
  mount(host,
    runs.length
      ? h("table", { class: "table" },
          h("thead", {}, h("tr", {},
            h("th", {}, "Файл"), h("th", {}, "Что"), h("th", {}, "Источник"),
            h("th", { class: "num" }, "Создано"), h("th", { class: "num" }, "Дополнено"), h("th", { class: "num" }, "Пропущено")
          )),
          h("tbody", {}, ...runs.map((run) =>
            h("tr", {},
              h("td", { class: "mono" }, run.filename || "—"),
              h("td", {}, ENTITIES[run.entity] || run.entity),
              h("td", { style: { color: "var(--ink-4)" } }, run.profile),
              h("td", { class: "num" }, String(run.created)),
              h("td", { class: "num" }, String(run.updated)),
              h("td", { class: "num" }, String(run.skipped))
            )
          ))
        )
      : empty("Импортов пока не было")
  );
}
