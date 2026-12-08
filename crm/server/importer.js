/**
 * Импорт базы из Excel и CSV.
 *
 * Главный барьер перехода с amoCRM и Битрикс24 — не функции, а страх потерять
 * накопленную базу. Поэтому здесь: разбор xlsx и csv без единой зависимости,
 * автоматическое распознавание выгрузок amoCRM и Битрикс24, предпросмотр
 * с сопоставлением колонок и защита от дублей на записи.
 *
 * Формат xlsx — это zip с XML внутри. Распаковку делает встроенный zlib,
 * разбор XML — регулярные выражения по узкому подмножеству разметки,
 * которое реально встречается в выгрузках офисных пакетов.
 */
import zlib from "node:zlib";

import { db, nowIso, repo } from "./db.js";
import { HttpError } from "./http.js";
import { logActivity } from "./activity.js";
import { findContactMatches, normalizeEmail, normalizeInn } from "./dedupe.js";

/* ------------------------------------------------------------------ */
/*  ZIP                                                                */
/* ------------------------------------------------------------------ */

/** Распаковывает zip в карту «имя файла → Buffer». Поддержаны store и deflate. */
export function unzip(buffer) {
  const files = new Map();
  const eocd = findSignature(buffer, 0x06054b50);
  if (eocd === -1) throw new HttpError(400, "Файл не похож на xlsx: не найден каталог архива");

  const entries = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);

  for (let i = 0; i < entries; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");

    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(start, start + compressedSize);

    files.set(name, method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

function findSignature(buffer, signature) {
  for (let i = buffer.length - 22; i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === signature) return i;
  }
  return -1;
}

/* ------------------------------------------------------------------ */
/*  XLSX                                                               */
/* ------------------------------------------------------------------ */

const XML_ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
const unescapeXml = (text) =>
  String(text)
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (entity) => XML_ENTITIES[entity]);

/** Ссылка ячейки A1, BC12 → номер колонки с нуля. */
export function columnIndex(ref) {
  const letters = String(ref).replace(/\d+/g, "").toUpperCase();
  let index = 0;
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

export function parseXlsx(buffer) {
  const files = unzip(buffer);

  const sharedRaw = files.get("xl/sharedStrings.xml")?.toString("utf8") || "";
  const shared = [...sharedRaw.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) =>
    unescapeXml([...match[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""))
  );

  const sheetName =
    [...files.keys()].find((name) => /^xl\/worksheets\/sheet1\.xml$/.test(name)) ||
    [...files.keys()].find((name) => /^xl\/worksheets\/.*\.xml$/.test(name));
  if (!sheetName) throw new HttpError(400, "В книге нет ни одного листа");

  const sheet = files.get(sheetName).toString("utf8");
  const rows = [];

  for (const rowMatch of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const cellMatch of rowMatch[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cellMatch[1];
      const inner = cellMatch[2];
      const index = columnIndex(/r="([A-Z]+\d+)"/.exec(attrs)?.[1] || "A1");
      const type = /t="([^"]+)"/.exec(attrs)?.[1] || "n";

      let value = "";
      if (type === "s") {
        value = shared[Number(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] || 0)] ?? "";
      } else if (type === "inlineStr") {
        value = unescapeXml([...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""));
      } else {
        value = unescapeXml(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] || "");
      }
      cells[index] = String(value).trim();
    }
    // Пустые ячейки в середине строки xlsx просто пропускает — восстанавливаем плотный массив
    for (let i = 0; i < cells.length; i += 1) if (cells[i] === undefined) cells[i] = "";
    rows.push(cells);
  }

  return rows.filter((row) => row.some((cell) => cell !== ""));
}

/* ------------------------------------------------------------------ */
/*  CSV                                                                */
/* ------------------------------------------------------------------ */

export function detectDelimiter(text) {
  const line = text.split(/\r?\n/).find((l) => l.trim()) || "";
  const counts = [";", ",", "\t", "|"].map((d) => [d, line.split(d).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ";";
}

export function parseCsv(text, delimiter) {
  const source = text.replace(/^﻿/, "");
  const sep = delimiter || detectDelimiter(source);
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') { value += '"'; i += 1; }
        else quoted = false;
      } else value += char;
      continue;
    }
    if (char === '"') { quoted = true; continue; }
    if (char === sep) { row.push(value.trim()); value = ""; continue; }
    if (char === "\n") { row.push(value.trim()); rows.push(row); row = []; value = ""; continue; }
    if (char === "\r") continue;
    value += char;
  }
  if (value !== "" || row.length) { row.push(value.trim()); rows.push(row); }
  return rows.filter((r) => r.some((cell) => cell !== ""));
}

/** Файл любого из двух форматов → массив строк. */
export function parseTable(filename, buffer) {
  if (/\.xlsx$/i.test(filename) || buffer.subarray(0, 2).toString() === "PK") return parseXlsx(buffer);
  if (/\.xls$/i.test(filename)) {
    throw new HttpError(415, "Старый формат .xls не поддерживается — пересохраните файл как .xlsx или .csv");
  }
  return parseCsv(decodeText(buffer));
}

/** Выгрузки 1С и старого Excel часто приходят в windows-1251. */
export function decodeText(buffer) {
  const utf8 = buffer.toString("utf8");
  if (!utf8.includes("�")) return utf8;
  return new TextDecoder("windows-1251").decode(buffer);
}

/* ------------------------------------------------------------------ */
/*  Сопоставление колонок                                              */
/* ------------------------------------------------------------------ */

export const ENTITY_FIELDS = {
  contacts: {
    label: "Клиенты",
    fields: {
      full_name: { label: "ФИО", required: true },
      phone: { label: "Телефон" },
      email: { label: "E-mail" },
      position: { label: "Должность" },
      company_name: { label: "Компания" },
      tags: { label: "Теги" },
      comment: { label: "Комментарий" },
      source: { label: "Источник" },
    },
  },
  companies: {
    label: "Компании",
    fields: {
      name: { label: "Название", required: true },
      inn: { label: "ИНН" },
      kpp: { label: "КПП" },
      ogrn: { label: "ОГРН" },
      legal_address: { label: "Юридический адрес" },
      website: { label: "Сайт" },
    },
  },
  deals: {
    label: "Сделки",
    fields: {
      title: { label: "Название", required: true },
      amount: { label: "Сумма" },
      stage: { label: "Стадия" },
      contact_name: { label: "Клиент" },
      contact_phone: { label: "Телефон клиента" },
      company_name: { label: "Компания" },
      source: { label: "Источник" },
    },
  },
};

/** Заголовки, по которым узнаётся источник выгрузки и раскладываются колонки. */
const SYNONYMS = {
  contacts: {
    full_name: ["полное имя", "фио", "имя", "контакт", "название контакта", "клиент", "фамилия имя отчество"],
    phone: ["телефон", "рабочий телефон", "мобильный телефон", "телефон рабочий", "phone", "тел"],
    email: ["email", "e-mail", "почта", "рабочий email", "электронная почта"],
    position: ["должность", "position"],
    company_name: ["компания", "организация", "название компании", "контрагент"],
    tags: ["теги", "метки", "tags"],
    comment: ["комментарий", "примечание", "описание", "note"],
    source: ["источник", "откуда узнали", "source", "utm_source"],
  },
  companies: {
    name: ["название", "компания", "организация", "наименование", "контрагент"],
    inn: ["инн", "inn"],
    kpp: ["кпп"],
    ogrn: ["огрн", "огрнип"],
    legal_address: ["адрес", "юридический адрес", "адрес регистрации"],
    website: ["сайт", "веб-сайт", "website", "url"],
  },
  deals: {
    title: ["название", "название сделки", "сделка", "тема", "название лида"],
    amount: ["бюджет", "сумма", "сумма сделки", "стоимость", "amount", "цена"],
    stage: ["этап", "стадия", "статус", "этап сделки", "стадия сделки"],
    contact_name: ["контакт", "клиент", "полное имя", "основной контакт"],
    contact_phone: ["телефон", "рабочий телефон", "телефон контакта"],
    company_name: ["компания", "организация", "контрагент"],
    source: ["источник", "source", "utm_source"],
  },
};

const FINGERPRINTS = [
  { profile: "amocrm", label: "выгрузка amoCRM", markers: ["полное имя", "ответственный", "бюджет", "теги"] },
  { profile: "bitrix24", label: "выгрузка Битрикс24", markers: ["название лида", "стадия сделки", "ответственный", "источник"] },
];

const norm = (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");

export function detectProfile(headers) {
  const lower = headers.map(norm);
  for (const item of FINGERPRINTS) {
    const hits = item.markers.filter((marker) => lower.some((h) => h.includes(marker))).length;
    if (hits >= 2) return item;
  }
  return { profile: "generic", label: "произвольная таблица" };
}

/** Автоматическое сопоставление: индекс колонки → поле сущности. */
export function guessMapping(headers, entity) {
  const dictionary = SYNONYMS[entity] || {};
  const mapping = {};
  const taken = new Set();

  headers.forEach((header, index) => {
    const value = norm(header);
    if (!value) return;
    for (const [field, variants] of Object.entries(dictionary)) {
      if (taken.has(field)) continue;
      if (variants.some((variant) => value === variant || value.startsWith(`${variant} `) || value.includes(variant))) {
        mapping[index] = field;
        taken.add(field);
        return;
      }
    }
  });
  return mapping;
}

/* ------------------------------------------------------------------ */
/*  Предпросмотр и запись                                              */
/* ------------------------------------------------------------------ */

export function buildPreview({ filename, buffer, entity }) {
  if (!ENTITY_FIELDS[entity]) throw new HttpError(400, "Неизвестная сущность импорта");
  const rows = parseTable(filename, buffer);
  if (rows.length < 2) throw new HttpError(400, "В файле нет данных: ожидается строка заголовков и хотя бы одна строка");

  const headers = rows[0];
  const body = rows.slice(1);
  const detected = detectProfile(headers);

  return {
    entity,
    filename,
    profile: detected.profile,
    profile_label: detected.label,
    headers,
    mapping: guessMapping(headers, entity),
    total: body.length,
    sample: body.slice(0, 8),
    rows: body,
    fields: ENTITY_FIELDS[entity].fields,
  };
}

const toNumber = (value) => {
  const cleaned = String(value || "").replace(/[^\d,.-]/g, "").replace(/\s/g, "").replace(",", ".");
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Применяет импорт: создаёт новые карточки, дополняет найденные, считает пропуски. */
export async function applyImport({ entity, rows, mapping, userId, filename = "", profile = "generic", dryRun = false }) {
  const fields = ENTITY_FIELDS[entity];
  if (!fields) throw new HttpError(400, "Неизвестная сущность импорта");

  const pairs = Object.entries(mapping || {}).map(([index, field]) => [Number(index), field]);
  const mapped = new Set(pairs.map(([, field]) => field));
  const missingRequired = Object.entries(fields.fields)
    .filter(([field, meta]) => meta.required && !mapped.has(field))
    .map(([, meta]) => meta.label);
  if (missingRequired.length) {
    throw new HttpError(400, `Не сопоставлены обязательные поля: ${missingRequired.join(", ")}`);
  }

  const stats = { total: rows.length, created: 0, updated: 0, skipped: 0, errors: [] };

  for (const [rowIndex, row] of rows.entries()) {
    const record = {};
    for (const [index, field] of pairs) record[field] = String(row[index] ?? "").trim();

    try {
      const result = entity === "contacts"
        ? await upsertContact(record, dryRun)
        : entity === "companies"
          ? await upsertCompany(record, dryRun)
          : await upsertDeal(record, userId, dryRun);
      stats[result] += 1;
    } catch (err) {
      stats.skipped += 1;
      if (stats.errors.length < 20) stats.errors.push({ row: rowIndex + 2, detail: err.message });
    }
  }

  if (!dryRun) {
    await repo.insert("import_runs", {
      filename,
      entity,
      profile,
      mapping: JSON.stringify(mapping || {}),
      total: stats.total,
      created: stats.created,
      updated: stats.updated,
      skipped: stats.skipped,
      errors: JSON.stringify(stats.errors).slice(0, 4000),
      user_id: userId ?? null,
    });
  }
  return stats;
}

/**
 * Поиск по номеру. Сравниваем нормализованные значения, а не строки из базы:
 * в выгрузках один и тот же телефон записан десятком способов —
 * +7 916 777-00-11, 89167770011, 7(916)7770011.
 */
async function findContactByPhone(rawPhone) {
  if (!rawPhone) return null;
  const matches = await findContactMatches({ phone: rawPhone });
  return matches[0] || null;
}

async function findCompanyIdByName(name) {
  if (!name) return null;
  const existing = await db.get("SELECT id FROM companies WHERE name = ? AND merged_into_id IS NULL", [name]);
  if (existing) return existing.id;
  const created = await repo.insert("companies", { name });
  return created.id;
}

async function upsertContact(record, dryRun) {
  const fullName = record.full_name || [record.last_name, record.first_name].filter(Boolean).join(" ");
  if (!fullName) throw new Error("пустое имя клиента");

  const email = normalizeEmail(record.email);
  const existing =
    (await findContactByPhone(record.phone)) ||
    (email.includes("@") ? await db.get("SELECT * FROM contacts WHERE email = ?", [email]) : null) ||
    null;

  if (dryRun) return existing ? "updated" : "created";

  if (existing) {
    const patch = { updated_at: nowIso() };
    for (const field of ["position", "comment", "tags"]) {
      if (!existing[field] && record[field]) patch[field] = record[field];
    }
    if (!existing.email && email) patch.email = email;
    if (!existing.phone && record.phone) patch.phone = record.phone;
    if (!existing.company_id && record.company_name) patch.company_id = await findCompanyIdByName(record.company_name);
    await repo.update("contacts", existing.id, patch);
    return "updated";
  }

  const contact = await repo.insert("contacts", {
    full_name: fullName,
    phone: record.phone || "",
    email,
    position: record.position || "",
    tags: record.tags || "",
    comment: record.comment || "",
    source: record.source || "import",
    company_id: record.company_name ? await findCompanyIdByName(record.company_name) : null,
  });
  await logActivity({ type: "import", title: "Карточка создана импортом", contact_id: contact.id });
  return "created";
}

async function upsertCompany(record, dryRun) {
  if (!record.name) throw new Error("пустое название компании");
  const inn = normalizeInn(record.inn);
  const existing =
    (inn.length >= 10 && (await db.get("SELECT * FROM companies WHERE inn = ?", [inn]))) ||
    (await db.get("SELECT * FROM companies WHERE name = ?", [record.name])) ||
    null;

  if (dryRun) return existing ? "updated" : "created";

  if (existing) {
    const patch = {};
    for (const field of ["kpp", "ogrn", "legal_address", "website"]) {
      if (!existing[field] && record[field]) patch[field] = record[field];
    }
    if (!existing.inn && inn) patch.inn = inn;
    await repo.update("companies", existing.id, patch);
    return "updated";
  }

  await repo.insert("companies", {
    name: record.name,
    inn,
    kpp: record.kpp || "",
    ogrn: record.ogrn || "",
    legal_address: record.legal_address || "",
    website: record.website || "",
  });
  return "created";
}

async function upsertDeal(record, userId, dryRun) {
  if (!record.title) throw new Error("пустое название сделки");
  if (dryRun) return "created";

  const pipeline = await db.get("SELECT * FROM pipelines WHERE is_default = 1 ORDER BY sort LIMIT 1");
  const stages = pipeline ? await db.all("SELECT * FROM pipeline_stages WHERE pipeline_id = ? ORDER BY sort", [pipeline.id]) : [];
  const wanted = norm(record.stage);
  const stage = stages.find((s) => norm(s.name) === wanted || s.code === record.stage) || stages[0];

  let contactId = (await findContactByPhone(record.contact_phone))?.id ?? null;
  if (!contactId && record.contact_name) {
    const found = await db.get("SELECT id FROM contacts WHERE full_name = ?", [record.contact_name]);
    contactId = found?.id ?? (await repo.insert("contacts", { full_name: record.contact_name, phone: record.contact_phone || "", source: "import" })).id;
  }

  const deal = await repo.insert("deals", {
    title: record.title,
    amount: toNumber(record.amount),
    stage: stage?.code || "new",
    pipeline_id: pipeline?.id ?? null,
    stage_changed_at: nowIso(),
    contact_id: contactId,
    company_id: record.company_name ? await findCompanyIdByName(record.company_name) : null,
    owner_id: userId ?? null,
    source: record.source || "import",
  });
  await logActivity({ type: "import", title: "Сделка создана импортом", deal_id: deal.id, contact_id: contactId });
  return "created";
}
