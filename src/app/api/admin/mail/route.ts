import { getTokenFromRequest, verifyToken } from "@/lib/auth";
import { getAdminMailSettings, sendAdminMessage } from "@/lib/email";
import { prisma } from "@/lib/prisma";
import { isInboxConfigured, readAdminInbox } from "@/lib/admin-inbox";

const MAX_REQUEST_BYTES = 64 * 1024;
const headers = { "Cache-Control": "no-store" };

async function isAdmin(request: Request) {
  const token = getTokenFromRequest(request);
  const session = token && verifyToken(token);
  if (!session || session.role !== "admin") return false;
  return Boolean(await prisma.admin.findUnique({ where: { id: session.id }, select: { id: true } }));
}

function error(message: string, status: number) {
  return Response.json({ error: message }, { status, headers });
}

export async function GET(request: Request) {
  if (!await isAdmin(request)) return error("Нет доступа", 401);
  const query = new URL(request.url).searchParams;
  if (query.get("view") !== "inbox") {
    return Response.json({ ...getAdminMailSettings(), inboxConfigured: isInboxConfigured() }, { headers });
  }

  const uid = query.get("uid");
  const uidValidity = query.get("uidValidity");
  const before = query.get("before");
  const validNumber = (value: string) => /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 0xffffffff;
  if ((uid !== null && (!validNumber(uid) || !uidValidity || !validNumber(uidValidity))) ||
      (before !== null && (!validNumber(before) || uid !== null))) {
    return error("Некорректный запрос к ящику", 400);
  }

  try {
    const result = await readAdminInbox({
      uid: uid === null ? undefined : Number(uid),
      uidValidity: uidValidity || undefined,
      before: before === null ? undefined : Number(before),
    });
    if ("stale" in result) return error("Ящик изменился. Обновите список входящих.", 409);
    if ("missing" in result) return error("Письмо не найдено", 404);
    return Response.json(result, { headers });
  } catch {
    return error("Не удалось прочитать входящие. Проверьте подключение к IMAP.", 502);
  }
}

export async function POST(request: Request) {
  if (!await isAdmin(request)) return error("Нет доступа", 401);
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_BYTES) {
    return error("Письмо слишком большое", 413);
  }

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (Buffer.byteLength(text) > MAX_REQUEST_BYTES) return error("Письмо слишком большое", 413);
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return error("Некорректные данные письма", 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return error("Некорректные данные письма", 400);
  }

  const to = typeof body.to === "string" ? body.to.trim() : "";
  const subject = typeof body.subject === "string" ? body.subject.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (to.length > 254 || !/^[\p{L}\p{N}._+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u.test(to)) {
    return error("Укажите один корректный адрес получателя", 400);
  }
  if (!subject || subject.length > 200 || /[\r\n]/.test(subject) || !message || message.length > 10_000) {
    return error("Укажите тему (до 200 символов) и текст (до 10 000 символов)", 400);
  }
  if (!getAdminMailSettings().configured) return error("Почтовый сервис не настроен", 503);

  try {
    await sendAdminMessage(to, subject, message);
    return Response.json({ success: true }, { headers });
  } catch {
    return error("Почтовый сервис не подтвердил отправку. Проверьте доставку перед повтором.", 502);
  }
}
