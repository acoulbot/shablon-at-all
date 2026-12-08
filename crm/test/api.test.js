/** Смоук-тесты: регистрация с кодами, CRM, омниканальный инбокс.  Запуск: npm test */
import assert from "node:assert/strict";
import fs from "node:fs";
import test, { after, before } from "node:test";
import crypto from "node:crypto";

process.env.DATA_DIR = "./data-test";
process.env.SECRET_KEY = "test-secret";
process.env.CLOUDSTUFF_INTEGRATION_SECRET = "cloudstuff-test-shared-secret";
fs.rmSync("./data-test", { recursive: true, force: true });

const { createServer } = await import("../server/index.js");
const server = await createServer();
await new Promise((resolve) => server.listen(0, resolve));
const base = `http://localhost:${server.address().port}`;

after(() => {
  server.close();
  fs.rmSync("./data-test", { recursive: true, force: true });
});

const call = async (path, { method = "GET", body, token } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
};

let adminToken;
const codes = {};

const callCloudStuff = async (payload, { timestamp = String(Math.floor(Date.now() / 1000)), signatureOverride } = {}) => {
  const raw = JSON.stringify(payload);
  const signature = signatureOverride || crypto
    .createHmac("sha256", process.env.CLOUDSTUFF_INTEGRATION_SECRET)
    .update(timestamp).update(".")
    .update(raw)
    .digest("hex");
  const response = await fetch(base + "/api/webhooks/cloudstuff/event", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CloudStuff-Timestamp": timestamp,
      "X-CloudStuff-Signature": signature,
      "X-CloudStuff-Event-Id": payload.event_id,
    },
    body: raw,
  });
  return { status: response.status, data: await response.json().catch(() => null) };
};

before(async () => {
  // Перехватываем коды подтверждения из структурированного лога сервера
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...rest) => {
    const line = String(chunk);
    const match = line.match(/notify\.dev.*?"channel":\s*"(email|sms)"[\s\S]*?Код подтверждения RuCRM: (\d{6})/);
    if (match) codes[match[1]] = match[2];
    return original(chunk, ...rest);
  };
  const res = await call("/api/auth/login", { method: "POST", body: { email: "admin@example.ru", password: "Admin12345!" } });
  adminToken = res.data.access_token;
});

test("сервис отвечает", async () => {
  const res = await call("/api/health");
  assert.equal(res.status, 200);
  assert.equal(res.data.status, "ok");
});

test("сайт отдаётся по корневому адресу", async () => {
  const res = await fetch(base + "/");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/html/);
});

test("без согласия на обработку ПДн регистрация невозможна", async () => {
  const res = await call("/api/auth/register", {
    method: "POST",
    body: { email: "no@example.ru", phone: "+79990000001", password: "Secret12345", pd_consent: false },
  });
  assert.equal(res.status, 400);
});

test("регистрация требует подтверждения почты и телефона", async () => {
  const email = "manager@example.ru";
  const reg = await call("/api/auth/register", {
    method: "POST",
    body: { email, phone: "+79990000002", full_name: "Менеджер", password: "Secret12345", pd_consent: true },
  });
  assert.equal(reg.status, 201);

  const early = await call("/api/auth/login", { method: "POST", body: { email, password: "Secret12345" } });
  assert.equal(early.status, 403, "до подтверждения вход должен быть запрещён");

  const wrong = await call("/api/auth/verify", { method: "POST", body: { email, channel: "email", code: "000000" } });
  assert.equal(wrong.status, 400);

  assert.equal((await call("/api/auth/verify", { method: "POST", body: { email, channel: "email", code: codes.email } })).status, 200);
  const done = await call("/api/auth/verify", { method: "POST", body: { email, channel: "phone", code: codes.sms } });
  assert.equal(done.data.completed, true);

  const ok = await call("/api/auth/login", { method: "POST", body: { email, password: "Secret12345" } });
  assert.equal(ok.status, 200);
});

test("защищённые маршруты закрыты без токена", async () => {
  assert.equal((await call("/api/contacts")).status, 401);
});

test("клиенты, сделки и заказы создаются", async () => {
  const contact = await call("/api/contacts", {
    method: "POST", token: adminToken,
    body: { full_name: "Иванов Иван", phone: "+79161234567", pd_consent: true },
  });
  assert.equal(contact.status, 201);
  assert.equal(contact.data.pd_consent, 1);

  const deal = await call("/api/deals", { method: "POST", token: adminToken, body: { title: "Пилот", amount: 150000, contact_id: contact.data.id } });
  const moved = await call(`/api/deals/${deal.data.id}`, { method: "PATCH", token: adminToken, body: { stage: "won" } });
  assert.equal(moved.data.stage, "won");

  const order = await call("/api/orders", {
    method: "POST", token: adminToken,
    body: { contact_id: contact.data.id, items: [{ name: "Час работ", quantity: 10, price: 4500 }] },
  });
  assert.equal(order.data.total, 45000);
  assert.equal(order.data.items.length, 1);

  const found = await call("/api/search?q=Иванов", { token: adminToken });
  assert.ok(found.data.contacts.length >= 1);
});

test("клиент пишет в Telegram — сотрудник отвечает из CRM", async () => {
  const hook = await call("/api/webhooks/telegram/telegram-secret", {
    method: "POST",
    body: { message: { message_id: 10, chat: { id: 4242 }, from: { first_name: "Мария", last_name: "Петрова" }, text: "Здравствуйте!" } },
  });
  assert.equal(hook.data.ingested, 1);

  const list = await call("/api/inbox/conversations?channel=telegram", { token: adminToken });
  const conv = list.data.find((c) => c.external_chat_id === "4242");
  assert.equal(conv.unread_count, 1);
  assert.equal(conv.contact_name, "Мария Петрова");

  const reply = await call(`/api/inbox/conversations/${conv.id}/reply`, {
    method: "POST", token: adminToken, body: { body: "Здравствуйте! Отправлю КП сегодня." },
  });
  assert.equal(reply.data.direction, "outbound");

  const detail = await call(`/api/inbox/conversations/${conv.id}`, { token: adminToken });
  assert.equal(detail.data.messages.length, 2);
  assert.equal(detail.data.unread_count, 0);
});

test("повторное сообщение попадает в тот же диалог", async () => {
  await call("/api/webhooks/telegram/telegram-secret", {
    method: "POST",
    body: { message: { message_id: 11, chat: { id: 4242 }, from: { first_name: "Мария" }, text: "Жду!" } },
  });
  const list = await call("/api/inbox/conversations?channel=telegram", { token: adminToken });
  assert.equal(list.data.filter((c) => c.external_chat_id === "4242").length, 1);
});

test("вебхук с неверным секретом отклоняется", async () => {
  assert.equal((await call("/api/webhooks/telegram/wrong-secret", { method: "POST", body: {} })).status, 403);
});

test("журнал действий фиксирует доступ к персональным данным", async () => {
  const log = await call("/api/audit", { token: adminToken });
  assert.equal(log.status, 200);
  assert.ok(log.data.some((r) => r.entity === "contact"));
});

test("подписанный заказ CloudStuff создаётся в CRM и не дублируется при повторной доставке", async () => {
  const payload = {
    event_id: "evt-cloudstuff-order-001",
    event_type: "order.created",
    source: "cloudstuff",
    occurred_at: new Date().toISOString(),
    lead: {
      id: "store-order-001",
      kind: "order",
      name: "Проверка CloudStuff",
      phone: "+7 (999) 123-45-67",
      email: "cloudstuff-test@example.ru",
      address: "Тестовый адрес",
      comment: "Тест интеграции",
      total: 1234.5,
      items: [{ product_id: "store-prod-1", sku: "SKU-1", name: "Тестовый товар", quantity: 2, unit_price: 617.25, line_total: 1234.5 }],
    },
  };

  const first = await callCloudStuff(payload);
  assert.equal(first.status, 200);
  assert.equal(first.data.entity_type, "order");
  assert.equal(first.data.duplicate, false);

  const retry = await callCloudStuff(payload);
  assert.equal(retry.status, 200);
  assert.equal(retry.data.duplicate, true);

  const orders = await call("/api/orders", { token: adminToken });
  const imported = orders.data.filter((order) => order.source_system === "cloudstuff" && order.source_order_id === "store-order-001");
  assert.equal(imported.length, 1);
  assert.equal(imported[0].total, 1234.5);
  assert.equal(imported[0].items.length, 1);
  assert.equal(imported[0].items[0].name, "Тестовый товар · SKU-1");
});

test("быстрый заказ и callback CloudStuff попадают во входящие и проходят idempotency", async () => {
  const quickOrder = {
    event_id: "evt-cloudstuff-quick-001",
    event_type: "quick_order.created",
    source: "cloudstuff",
    occurred_at: new Date().toISOString(),
    lead: {
      id: "quick-001", kind: "quick_order", name: "Клиент быстрого заказа",
      phone: "+7 (999) 123-45-68", email: "quick@example.ru",
      items: [{ product_id: "store-prod-2", sku: "SKU-2", name: "Товар для быстрого заказа", quantity: 1, unit_price: 150, line_total: 150 }],
    },
  };
  const quickFirst = await callCloudStuff(quickOrder);
  assert.equal(quickFirst.status, 200);
  assert.equal(quickFirst.data.entity_type, "conversation");
  assert.equal(quickFirst.data.duplicate, false);
  const quickRetry = await callCloudStuff(quickOrder);
  assert.equal(quickRetry.status, 200);
  assert.equal(quickRetry.data.duplicate, true);

  const callback = {
    event_id: "evt-cloudstuff-callback-001",
    event_type: "callback.created",
    source: "cloudstuff",
    occurred_at: new Date().toISOString(),
    lead: { id: "callback-001", kind: "callback", name: "Клиент для звонка", phone: "8 (999) 123-45-68" },
  };
  const callbackFirst = await callCloudStuff(callback);
  assert.equal(callbackFirst.status, 200);
  assert.equal(callbackFirst.data.entity_type, "conversation");
  assert.equal(callbackFirst.data.duplicate, false);

  const inbox = await call("/api/inbox/conversations?channel=webform", { token: adminToken });
  const quickMatches = inbox.data.filter((conversation) => conversation.external_chat_id === "cloudstuff:quick-001");
  const callbackMatches = inbox.data.filter((conversation) => conversation.external_chat_id === "cloudstuff:callback-001");
  assert.equal(quickMatches.length, 1);
  assert.equal(callbackMatches.length, 1);
  assert.equal(quickMatches[0].unread_count, 1);
  assert.equal(callbackMatches[0].unread_count, 1);
  assert.equal(quickMatches[0].contact_id, callbackMatches[0].contact_id, "телефоны +7 и 8 должны разрешаться в один контакт");
});

test("webhook CloudStuff отвергает неверную подпись и устаревший timestamp", async () => {
  const payload = {
    event_id: "evt-cloudstuff-invalid-001", event_type: "callback.created", source: "cloudstuff",
    occurred_at: new Date().toISOString(),
    lead: { id: "callback-invalid-001", kind: "callback", name: "Тест", phone: "+79991234569" },
  };
  assert.equal((await callCloudStuff(payload, { signatureOverride: "00".repeat(32) })).status, 401);
  const staleTimestamp = String(Math.floor(Date.now() / 1000) - 600);
  assert.equal((await callCloudStuff(payload, { timestamp: staleTimestamp })).status, 401);
  const mismatchedType = { ...payload, event_id: "evt-cloudstuff-invalid-kind", event_type: "order.created" };
  assert.equal((await callCloudStuff(mismatchedType)).status, 400);
});

