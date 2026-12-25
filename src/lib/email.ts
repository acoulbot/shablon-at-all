const SMTP_URL = process.env.SMTP_SERVICE_URL || "";
const SMTP_KEY = process.env.SMTP_API_KEY || "";
const FROM_EMAIL = process.env.SMTP_FROM_EMAIL || "noreply@cloudstuff.ru";
function orderNotificationRecipients() {
  const configured = process.env.CLOUDSTUFF_ORDER_NOTIFICATION_EMAILS?.trim() ||
    process.env.CLOUDSTUFF_ORDER_NOTIFICATION_EMAIL?.trim() || process.env.ADMIN_EMAIL || "";
  return [...new Set(configured.split(",").map((address) => address.trim()).filter(Boolean))];
}

async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  if (!SMTP_URL || !SMTP_KEY || !to) {
    throw new Error("Не настроена отправка почты: проверьте SMTP_SERVICE_URL, SMTP_API_KEY и получателя");
  }
  const res = await fetch(`${SMTP_URL.replace(/\/$/, "")}/api/emails`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SMTP_KEY}`,
    },
    body: JSON.stringify({ from_email: FROM_EMAIL, to, subject, html }),
    signal: AbortSignal.timeout(8_000),
  });

  if (!res.ok) {
    const err = await res.text();
    console.error("SMTP send error:", err);
    throw new Error("Ошибка отправки email");
  }
}

function wrapHtml(content: string): string {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px; background: #f8fafc; border-radius: 12px;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h1 style="color: #7BA3B8; font-size: 24px; margin: 0;">CloudStuff</h1>
        <p style="color: #64748b; font-size: 14px; margin-top: 4px;">Интернет-магазин</p>
      </div>
      <div style="background: white; border-radius: 8px; padding: 24px;">
        ${content}
      </div>
      <p style="text-align: center; color: #94a3b8; font-size: 12px; margin-top: 16px;">&copy; CloudStuff &mdash; cloudstuff.ru</p>
    </div>
  `;
}


function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  })[char] || char);
}

export function getAdminMailSettings() {
  return {
    configured: Boolean(SMTP_URL && SMTP_KEY && FROM_EMAIL),
    senderEmail: FROM_EMAIL,
    notificationEmail: orderNotificationRecipients().join(", "),
  };
}

async function notifyAdministration(subject: string, html: string): Promise<void> {
  const recipients = orderNotificationRecipients();
  if (!recipients.length) throw new Error("Не задан адрес уведомлений администрации");
  await Promise.all(recipients.map((address) => sendEmail(address, subject, html)));
}

export async function sendAdminMessage(to: string, subject: string, message: string): Promise<void> {
  const content = escapeHtml(message).replace(/\r?\n/g, "<br>");
  await sendEmail(to, subject, wrapHtml(`<p style="overflow-wrap:anywhere">${content}</p>`));
}

interface LeadNotificationPayload {
  event_id: string;
  event_type: string;
  lead: {
    id: string;
    kind: "order" | "quick_order" | "callback";
    name: string;
    phone: string;
    email?: string;
    address?: string;
    comment?: string;
    total?: number;
    items?: Array<{ name: string; sku?: string; quantity: number; unit_price: number; line_total: number }>;
  };
}

export async function sendAdminLeadNotification(payload: LeadNotificationPayload): Promise<void> {
  const lead = payload.lead;
  const kindLabels: Record<string, string> = {
    order: "Новый заказ",
    quick_order: "Быстрый заказ",
    callback: "Запрос обратного звонка",
  };
  const title = kindLabels[lead.kind] || "Новая заявка";
  const itemsHtml = (lead.items || []).map((item) => `
    <tr>
      <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(item.name)}</td>
      <td style="padding:8px;text-align:center;border-bottom:1px solid #e2e8f0;">${item.quantity}</td>
      <td style="padding:8px;text-align:right;border-bottom:1px solid #e2e8f0;">${Number(item.line_total).toLocaleString("ru-RU")} ₽</td>
    </tr>`).join("");
  const html = wrapHtml(`
    <h2 style="color:#334155;font-size:18px;margin-top:0;">${title}</h2>
    <p style="font-size:12px;color:#64748b;">ID заявки: ${escapeHtml(lead.id)} · Событие: ${escapeHtml(payload.event_id)}</p>
    <table style="width:100%;font-size:14px;margin-bottom:16px;">
      <tr><td style="color:#64748b;padding:4px 0;">Имя:</td><td><strong>${escapeHtml(lead.name)}</strong></td></tr>
      <tr><td style="color:#64748b;padding:4px 0;">Телефон:</td><td>${escapeHtml(lead.phone)}</td></tr>
      ${lead.email ? `<tr><td style="color:#64748b;padding:4px 0;">Email:</td><td>${escapeHtml(lead.email)}</td></tr>` : ""}
      ${lead.address ? `<tr><td style="color:#64748b;padding:4px 0;">Адрес:</td><td>${escapeHtml(lead.address)}</td></tr>` : ""}
    </table>
    ${itemsHtml ? `<table style="width:100%;border-collapse:collapse;font-size:14px;"><thead><tr style="background:#f0f4f8;"><th style="padding:8px;text-align:left;">Позиция</th><th style="padding:8px;">Кол-во</th><th style="padding:8px;text-align:right;">Сумма</th></tr></thead><tbody>${itemsHtml}</tbody></table>` : ""}
    ${typeof lead.total === "number" ? `<p style="text-align:right;font-size:16px;"><strong>Итого: ${lead.total.toLocaleString("ru-RU")} ₽</strong></p>` : ""}
    ${lead.comment ? `<p style="font-size:14px;color:#334155;"><strong>Комментарий:</strong><br/>${escapeHtml(lead.comment)}</p>` : ""}
  `);
  await notifyAdministration(`${title} — CloudStuff`, html);
}

export async function sendVerificationCode(email: string, code: string): Promise<void> {
  const html = wrapHtml(`
    <p style="color: #334155; font-size: 16px; margin-top: 0; text-align: center;">Ваш код подтверждения:</p>
    <div style="background: #f0f4f8; border-radius: 8px; padding: 16px; margin: 16px 0; text-align: center;">
      <span style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #1a2332;">${code}</span>
    </div>
    <p style="color: #64748b; font-size: 13px; text-align: center; margin-bottom: 0;">Код действителен 10 минут.<br/>Если вы не запрашивали код, проигнорируйте это письмо.</p>
  `);
  await sendEmail(email, `Код подтверждения: ${code}`, html);
}

interface OrderItem {
  name: string;
  quantity: number;
  price: number;
}

export async function sendAdminNewOrder(
  orderId: string,
  customerName: string,
  customerPhone: string,
  customerEmail: string,
  address: string,
  items: OrderItem[],
  total: number,
): Promise<void> {
  const itemsHtml = items.map((i) =>
    `<tr>
      <td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">${i.name}</td>
      <td style="padding: 8px; border-bottom: 1px solid #e2e8f0; text-align: center;">${i.quantity}</td>
      <td style="padding: 8px; border-bottom: 1px solid #e2e8f0; text-align: right;">${i.price.toLocaleString("ru-RU")} ₽</td>
    </tr>`
  ).join("");

  const html = wrapHtml(`
    <h2 style="color: #334155; font-size: 18px; margin-top: 0;">Новый заказ #${orderId.slice(0, 8)}</h2>
    <table style="width: 100%; font-size: 14px; margin-bottom: 16px;">
      <tr><td style="color: #64748b; padding: 4px 0;">Клиент:</td><td style="padding: 4px 0;"><strong>${customerName}</strong></td></tr>
      <tr><td style="color: #64748b; padding: 4px 0;">Телефон:</td><td style="padding: 4px 0;">${customerPhone}</td></tr>
      <tr><td style="color: #64748b; padding: 4px 0;">Email:</td><td style="padding: 4px 0;">${customerEmail}</td></tr>
      <tr><td style="color: #64748b; padding: 4px 0;">Адрес:</td><td style="padding: 4px 0;">${address}</td></tr>
    </table>
    <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
      <thead>
        <tr style="background: #f0f4f8;">
          <th style="padding: 8px; text-align: left;">Товар</th>
          <th style="padding: 8px; text-align: center;">Кол-во</th>
          <th style="padding: 8px; text-align: right;">Цена</th>
        </tr>
      </thead>
      <tbody>${itemsHtml}</tbody>
    </table>
    <div style="text-align: right; margin-top: 12px; font-size: 16px;">
      <strong>Итого: ${total.toLocaleString("ru-RU")} ₽</strong>
    </div>
  `);

  await notifyAdministration(`Новый заказ #${orderId.slice(0, 8)} — CloudStuff`, html);
}

const STATUS_LABELS: Record<string, string> = {
  new: "Новый",
  confirmed: "Подтверждён",
  processing: "В обработке",
  shipped: "Отправлен",
  delivered: "Доставлен",
  cancelled: "Отменён",
};

export async function sendOrderStatusUpdate(
  email: string,
  orderId: string,
  status: string,
  trackNumber?: string,
  trackUrl?: string,
): Promise<void> {
  const label = STATUS_LABELS[status] || status;

  let trackingHtml = "";
  if (trackNumber) {
    const link = trackUrl
      ? `<a href="${trackUrl}" style="color: #7BA3B8; text-decoration: underline;">${trackNumber}</a>`
      : trackNumber;
    trackingHtml = `<p style="color: #334155; font-size: 14px;">Трек-номер: ${link}</p>`;
  }

  const html = wrapHtml(`
    <h2 style="color: #334155; font-size: 18px; margin-top: 0; text-align: center;">Обновление заказа</h2>
    <p style="color: #334155; font-size: 14px; text-align: center;">Заказ <strong>#${orderId.slice(0, 8)}</strong></p>
    <div style="background: #f0f4f8; border-radius: 8px; padding: 16px; margin: 16px 0; text-align: center;">
      <span style="font-size: 20px; font-weight: bold; color: #7BA3B8;">Статус: ${label}</span>
    </div>
    ${trackingHtml}
    <p style="color: #64748b; font-size: 13px; text-align: center; margin-bottom: 0;">Если у вас есть вопросы, свяжитесь с нами в <a href="https://t.me/cloudstuff_ru" style="color: #7BA3B8;">Telegram</a>.</p>
  `);

  await sendEmail(email, `Заказ #${orderId.slice(0, 8)} — ${label}`, html);
}
