/**
 * Доставка кодов подтверждения.
 * Без настроенных провайдеров код печатается в лог сервера (режим разработки).
 * Для РФ используйте российских провайдеров и заключите договор поручения на обработку ПДн.
 */
import { config } from "./config.js";
import { log } from "./logger.js";

export async function sendEmail(to, subject, text) {
  // В тестах не обращаемся к реальному почтовому API.
  // Отдельный SSO-тест разрешает только собственный локальный SMTP mock.
  if (process.env.NODE_ENV === "test" && process.env.CRM_TEST_ALLOW_MAIL_MOCK !== "1") {
    log.info("notify.dev", { channel: "email", to, subject, text });
    return { ok: true, dev: true };
  }
  if (!config.smtpUrl || !config.smtpApiKey) {
    if (config.isProd) throw new Error("Для CRM не настроен общий почтовый API CloudStuff");
    log.info("notify.dev", { channel: "email", to, subject, text });
    return { ok: true, dev: true };
  }

  const html = `<div style="font-family:Arial,sans-serif;white-space:pre-wrap">${String(text ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char])}</div>`;
  const response = await fetch(`${config.smtpUrl.replace(/\/$/, "")}/api/emails`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.smtpApiKey}`,
    },
    body: JSON.stringify({ from_email: config.mailFrom, to, subject, html }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    throw new Error(`Почтовый сервис CRM отклонил письмо (HTTP ${response.status})`);
  }
  return { ok: true };
}

export async function sendSms(phone, text) {
  // В тестах SMS всегда имитируется, реальный провайдер не вызывается.
  if (process.env.NODE_ENV === "test") {
    log.info("notify.dev", { channel: "sms", to: phone, text });
    return { ok: true, dev: true };
  }
  if (!config.smsUrl) {
    log.info("notify.dev", { channel: "sms", to: phone, text });
    return { ok: true, dev: true };
  }
  const url = config.smsUrl
    .replace("{phone}", encodeURIComponent(phone))
    .replace("{text}", encodeURIComponent(text));
  const res = await fetch(url).catch((err) => ({ ok: false, statusText: err.message }));
  return { ok: Boolean(res.ok) };
}

export async function sendVerification(channel, destination, code) {
  const text = `Код подтверждения RuCRM: ${code}. Никому его не сообщайте.`;
  return channel === "email"
    ? sendEmail(destination, "Подтверждение регистрации в RuCRM", text)
    : sendSms(destination, text);
}
