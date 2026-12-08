/**
 * Доставка кодов подтверждения.
 * Без настроенных провайдеров код печатается в лог сервера (режим разработки).
 * Для РФ используйте российских провайдеров и заключите договор поручения на обработку ПДн.
 */
import { config } from "./config.js";
import { log } from "./logger.js";

export async function sendEmail(to, subject, text) {
  if (!config.smtpUrl) {
    log.info("notify.dev", { channel: "email", to, subject, text });
    return { ok: true, dev: true };
  }
  const res = await fetch(config.smtpUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ from: config.mailFrom, to, subject, text }),
  }).catch((err) => ({ ok: false, statusText: err.message }));
  return { ok: Boolean(res.ok) };
}

export async function sendSms(phone, text) {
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
