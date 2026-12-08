/**
 * Вебхуки мессенджеров: клиент пишет боту — сообщение попадает в инбокс CRM.
 *
 * Telegram: https://<домен>/api/webhooks/telegram/<TELEGRAM_WEBHOOK_SECRET>
 * Wazzup24 (WhatsApp / MAX / Avito): https://<домен>/api/webhooks/wazzup/<WAZZUP_WEBHOOK_SECRET>
 * Форма сайта: POST https://<домен>/api/webhooks/webform
 */
import crypto from "node:crypto";
import { config } from "../config.js";
import { HttpError, clientIp, post, rateLimit, readRaw } from "../http.js";
import { getChannel } from "../channels.js";
import { ingest } from "../inbox.js";
import { db, nowIso } from "../db.js";
import { logActivity } from "../activity.js";
import { log } from "../logger.js";

const safeEqual = (a, b) => {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
};

post("/api/webhooks/telegram/:secret", async ({ params, body, req }) => {
  rateLimit(`wh:${clientIp(req)}`, 240, 60_000);
  if (!safeEqual(params.secret, config.telegram.secret)) throw new HttpError(403, "Неверный секрет вебхука");
  const messages = getChannel("telegram").normalizeWebhook(body);
  for (const message of messages) await ingest(message);
  return { data: { ok: true, ingested: messages.length } };
});

post("/api/webhooks/wazzup/:secret", async ({ params, body, req }) => {
  rateLimit(`wh:${clientIp(req)}`, 240, 60_000);
  if (!safeEqual(params.secret, config.wazzup.secret)) throw new HttpError(403, "Неверный секрет вебхука");
  const messages = getChannel("whatsapp").normalizeWebhook(body);
  for (const message of messages) await ingest(message);
  return { data: { ok: true, ingested: messages.length } };
});

/**
 * Заявка с сайта. Первичная запись персональных данных происходит здесь,
 * в вашей российской базе, — это и есть требование ч. 5 ст. 18 152-ФЗ.
 */
post("/api/webhooks/webform", async ({ body, req }) => {
  rateLimit(`form:${clientIp(req)}`, 30, 60_000);
  if (!body.name && !body.phone && !body.email) throw new HttpError(400, "Пустая заявка");
  const messages = getChannel("webform").normalizeWebhook(body);
  for (const message of messages) await ingest(message);
  return { data: { ok: true } };
});


const normalizePhone = (value) => {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8")) ? digits.slice(1) : digits;
};
const safeSignatureEqual = (expected, supplied) => {
  const a = Buffer.from(String(expected || ""), "hex");
  const b = Buffer.from(String(supplied || ""), "hex");
  return a.length === 32 && b.length === 32 && crypto.timingSafeEqual(a, b);
};

async function getOrCreateCloudStuffContact(tx, lead) {
  const phone = String(lead.phone || "").trim();
  const email = String(lead.email || "").trim().toLowerCase();
  const candidates = await tx.all(
    "SELECT * FROM contacts WHERE phone <> '' OR email <> '' ORDER BY id DESC LIMIT 2000"
  );
  const phoneDigits = normalizePhone(phone);
  const match = candidates.find((candidate) =>
    (phoneDigits && normalizePhone(candidate.phone) === phoneDigits) ||
    (email && String(candidate.email || "").trim().toLowerCase() === email)
  );
  if (match) return match;

  const result = await tx.run(
    "INSERT INTO contacts (full_name, phone, email, source, tags, comment, pd_consent) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [String(lead.name || "Клиент").slice(0, 200), phone, email, "cloudstuff", "", "", 0]
  );
  return tx.get("SELECT * FROM contacts WHERE id = ?", [result.lastId]);
}

async function ingestCloudStuffLead(tx, payload, contact) {
  const lead = payload.lead;
  const chatId = `cloudstuff:${lead.id}`;
  let conversation = await tx.get(
    "SELECT * FROM conversations WHERE channel_type = ? AND external_chat_id = ?",
    ["webform", chatId]
  );
  if (!conversation) {
    const result = await tx.run(
      "INSERT INTO conversations (channel_type, external_chat_id, contact_id, subject, status, unread_count, last_message_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ["webform", chatId, contact.id, `${payload.event_type}: ${lead.name || "Клиент"}`.slice(0, 200), "open", 0, nowIso()]
    );
    conversation = await tx.get("SELECT * FROM conversations WHERE id = ?", [result.lastId]);
  }

  const lines = Array.isArray(lead.items) ? lead.items.map((item) =>
    `${item.name} × ${item.quantity} — ${Number(item.line_total || 0).toLocaleString("ru-RU")} ₽`
  ) : [];
  const text = [
    `${payload.event_type === "callback.created" ? "Запрос обратного звонка" : "Заявка с сайта CloudStuff"}`,
    `Заявка магазина: ${lead.id}`,
    lead.phone ? `Телефон: ${lead.phone}` : "",
    lead.email ? `Email: ${lead.email}` : "",
    lead.address ? `Адрес: ${lead.address}` : "",
    lines.length ? `Позиции:\n${lines.join("\n")}` : "",
    typeof lead.total === "number" ? `Итого: ${Number(lead.total).toLocaleString("ru-RU")} ₽` : "",
    lead.comment ? `Комментарий: ${lead.comment}` : "",
  ].filter(Boolean).join("\n").slice(0, 8000);

  await tx.run(
    "INSERT INTO messages (conversation_id, direction, body, external_message_id, delivered, error) VALUES (?, ?, ?, ?, ?, ?)",
    [conversation.id, "inbound", text, payload.event_id, 1, ""]
  );
  await tx.run(
    "UPDATE conversations SET unread_count = unread_count + 1, last_message_at = ?, status = 'open' WHERE id = ?",
    [nowIso(), conversation.id]
  );
  return conversation;
}

/** Подписанный интеграционный канал для заказов и заявок CloudStuff. */
post("/api/webhooks/cloudstuff/event", async ({ req }) => {
  rateLimit(`cloudstuff:${clientIp(req)}`, 120, 60_000);
  const secret = config.cloudstuff.integrationSecret;
  if (!secret) throw new HttpError(503, "Интеграция CloudStuff не настроена в CRM");

  const raw = await readRaw(req, 1_000_000);
  let payload;
  try { payload = JSON.parse(raw.toString("utf8")); }
  catch { throw new HttpError(400, "Некорректный JSON"); }

  const timestamp = String(req.headers["x-cloudstuff-timestamp"] || "");
  const suppliedSignature = String(req.headers["x-cloudstuff-signature"] || "");
  const headerEventId = String(req.headers["x-cloudstuff-event-id"] || "");
  const timestampNumber = Number(timestamp);
  if (!Number.isInteger(timestampNumber) || Math.abs(Date.now() / 1000 - timestampNumber) > 300) {
    throw new HttpError(401, "Время подписи истекло");
  }
  const expected = crypto.createHmac("sha256", secret).update(timestamp).update(".").update(raw).digest("hex");
  if (!safeSignatureEqual(expected, suppliedSignature)) throw new HttpError(401, "Неверная подпись CloudStuff");

  if (payload?.source !== "cloudstuff" || !payload.event_id || payload.event_id !== headerEventId || !payload.event_type || !payload.lead?.id) {
    throw new HttpError(400, "Недостаточно данных события");
  }
  const lead = payload.lead;
  const expectedKind = {
    "order.created": "order",
    "quick_order.created": "quick_order",
    "callback.created": "callback",
  }[payload.event_type];
  if (!lead.name || !lead.phone || !expectedKind || lead.kind !== expectedKind) {
    throw new HttpError(400, "Некорректные данные клиента или тип заявки");
  }

  const existing = await db.get("SELECT * FROM cloudstuff_webhook_events WHERE event_id = ?", [payload.event_id]);
  if (existing) return { data: { ok: true, duplicate: true, entity_type: existing.crm_entity_type, entity_id: existing.crm_entity_id } };

  const result = await db.transaction(async (tx) => {
    const raced = await tx.get("SELECT * FROM cloudstuff_webhook_events WHERE event_id = ?", [payload.event_id]);
    if (raced) return { duplicate: true, entityType: raced.crm_entity_type, entityId: raced.crm_entity_id, contactId: raced.contact_id };

    const contact = await getOrCreateCloudStuffContact(tx, lead);
    let entityType = "conversation";
    let entityId;

    if (payload.event_type === "order.created" && lead.kind === "order") {
      const existingOrder = await tx.get(
        "SELECT * FROM orders WHERE source_system = ? AND source_order_id = ?",
        ["cloudstuff", String(lead.id)]
      );
      if (existingOrder) {
        entityType = "order";
        entityId = existingOrder.id;
      } else {
        const number = `CS-${String(lead.id).replace(/[^a-zA-Z0-9]/g, "").slice(-16).toUpperCase()}`;
        const statusMap = { new: "draft", confirmed: "confirmed", processing: "confirmed", shipped: "shipped", delivered: "done", cancelled: "canceled" };
        const resultOrder = await tx.run(
          "INSERT INTO orders (number, status, contact_id, owner_id, total, comment, source_system, source_order_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          [number, statusMap[String(lead.status || "new")] || "draft", contact.id, null, Number(lead.total || 0), [
            lead.address ? `Адрес: ${lead.address}` : "",
            lead.email ? `Email: ${lead.email}` : "",
            lead.comment || "",
            `Источник: CloudStuff; ID заказа: ${lead.id}`,
          ].filter(Boolean).join("\n").slice(0, 4000), "cloudstuff", String(lead.id)]
        );
        entityId = resultOrder.lastId;
        for (const item of (Array.isArray(lead.items) ? lead.items : [])) {
          if (!item?.name) continue;
          await tx.run(
            "INSERT INTO order_items (order_id, product_id, name, quantity, price, vat_rate) VALUES (?, ?, ?, ?, ?, ?)",
            [entityId, null, `${item.name}${item.sku ? ` · ${item.sku}` : ""}${item.is_pack ? " · комплект со скидкой" : ""}`.slice(0, 500), Math.max(1, Number(item.quantity) || 1), Math.max(0, Number(item.line_total) / Math.max(1, Number(item.quantity) || 1) || Number(item.unit_price) || 0), 0]
          );
        }
        entityType = "order";
      }
    } else {
      const conversation = await ingestCloudStuffLead(tx, payload, contact);
      entityId = conversation.id;
    }

    await tx.run(
      "INSERT INTO cloudstuff_webhook_events (event_id, event_type, source_entity_id, crm_entity_type, crm_entity_id, contact_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [payload.event_id, payload.event_type, String(lead.id), entityType, entityId, contact.id, nowIso()]
    );
    return { duplicate: false, entityType, entityId, contactId: contact.id };
  });

  if (!result.duplicate) {
    try {
      if (result.entityType === "order") {
        await logActivity({
          type: "order",
          title: `Заказ CloudStuff ${lead.id}`,
          body: `${Number(lead.total || 0).toLocaleString("ru-RU")} ₽`,
          contact_id: result.contactId,
          order_id: result.entityId,
          user_id: null,
        });
      } else {
        await logActivity({
          type: "note",
          title: payload.event_type === "callback.created" ? "Запрос обратного звонка с CloudStuff" : "Заявка CloudStuff поступила во входящие",
          body: `Внешняя заявка ${lead.id}`,
          contact_id: result.contactId,
          user_id: null,
        });
      }
    } catch (error) {
      log.exception("cloudstuff.activity_log_failed", error, { event_id: payload.event_id, entity_id: result.entityId });
    }
  }

  return { data: { ok: true, duplicate: result.duplicate, entity_type: result.entityType, entity_id: result.entityId } };
}, { rawBody: true });

/** Демо-эндпоинт: имитация входящего сообщения без подключения реальных каналов. */
post("/api/webhooks/simulate", async ({ body, user }) => {
  if (!user) throw new HttpError(401, "Требуется авторизация");
  const message = await ingest({
    channel_type: body.channel_type || "telegram",
    external_chat_id: String(body.external_chat_id || Math.floor(Math.random() * 900000 + 100000)),
    external_message_id: "",
    text: body.text || "Здравствуйте! Расскажите про условия.",
    contact_name: body.contact_name || "Новый клиент",
    contact_phone: body.contact_phone || "",
    attachment_url: "",
  });
  return { data: message };
}, { auth: true });
