import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getTokenFromRequest, verifyToken } from "@/lib/auth";
import { dispatchOutboxEvent } from "@/lib/delivery-outbox";
import { getAdminMailSettings } from "@/lib/email";

function isAdmin(request: Request): boolean {
  const token = getTokenFromRequest(request);
  if (!token) return false;
  const payload = verifyToken(token);
  return payload?.role === "admin";
}

export async function GET(request: NextRequest) {
  if (!isAdmin(request)) return NextResponse.json({ error: "Нет доступа" }, { status: 401 });

  const [orders, quickOrders, callbacks, deliveries] = await Promise.all([
    prisma.order.findMany({
      take: 150,
      orderBy: { createdAt: "desc" },
      select: {
        id: true, name: true, phone: true, email: true, status: true,
        total: true, createdAt: true, address: true, comment: true,
        user: { select: { email: true } },
        items: { select: { quantity: true, price: true, productName: true, productSku: true, product: { select: { name: true } } } },
      },
    }),
    prisma.quickOrder.findMany({ take: 150, orderBy: { createdAt: "desc" } }),
    prisma.callbackRequest.findMany({ take: 150, orderBy: { createdAt: "desc" } }),
    prisma.deliveryOutbox.findMany({
      take: 1000,
      orderBy: { createdAt: "desc" },
      select: { id: true, entityType: true, entityId: true, channel: true, status: true, attempts: true, lastError: true, nextAttemptAt: true, deliveredAt: true, createdAt: true },
    }),
  ]);

  const latestDelivery = new Map<string, typeof deliveries[number]>();
  for (const delivery of deliveries) {
    const key = `${delivery.entityType}:${delivery.entityId}:${delivery.channel}`;
    if (!latestDelivery.has(key)) latestDelivery.set(key, delivery);
  }
  const deliveryState = (type: string, id: string) => ({
    email: latestDelivery.get(`${type}:${id}:admin_email`) || null,
    rucrm: latestDelivery.get(`${type}:${id}:rucrm`) || null,
  });

  const items = [
    ...orders.map((order) => ({
      id: order.id, kind: "order", title: `Заказ · ${order.items.length} поз.`,
      name: order.name, phone: order.phone, email: order.email?.trim() || order.user?.email || "", status: order.status,
      total: order.total, comment: order.comment, address: order.address,
      items: order.items.map((item) => ({
        name: item.productName || item.product?.name || "Товар из архива",
        sku: item.productSku,
        quantity: item.quantity,
        price: item.price,
      })),
      createdAt: order.createdAt, deliveries: deliveryState("order", order.id),
    })),
    ...quickOrders.map((lead) => ({
      id: lead.id, kind: "quick_order", title: `Быстрый заказ · ${lead.productName || "Товар"}`,
      name: lead.name, phone: lead.phone, email: lead.email, status: lead.status,
      total: null, comment: "", address: "", items: [{ name: lead.productName || "Товар", quantity: lead.quantity, price: null }],
      createdAt: lead.createdAt, deliveries: deliveryState("quick_order", lead.id),
    })),
    ...callbacks.map((lead) => ({
      id: lead.id, kind: "callback", title: "Обратный звонок",
      name: lead.name, phone: lead.phone, email: "", status: lead.status,
      total: null, comment: "", address: "", items: [],
      createdAt: lead.createdAt, deliveries: deliveryState("callback", lead.id),
    })),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const mail = getAdminMailSettings();
  return NextResponse.json({
    items,
    integrationConfigured: Boolean(process.env.RUCRM_API_URL && process.env.CLOUDSTUFF_INTEGRATION_SECRET),
    notificationConfigured: Boolean(mail.notificationEmail && mail.configured),
  });
}

export async function PATCH(request: NextRequest) {
  if (!isAdmin(request)) return NextResponse.json({ error: "Нет доступа" }, { status: 401 });
  const body = await request.json();
  const { id, kind, status } = body;
  if (typeof id !== "string" || typeof status !== "string") {
    return NextResponse.json({ error: "Необходимо указать id и status" }, { status: 400 });
  }

  if (kind === "order") {
    const allowed = ["new", "confirmed", "processing", "shipped", "delivered", "cancelled"];
    if (!allowed.includes(status)) return NextResponse.json({ error: "Недопустимый статус заказа" }, { status: 400 });
    const updated = await prisma.order.update({ where: { id }, data: { status } });
    return NextResponse.json({ success: true, id: updated.id, status: updated.status });
  }
  if (kind === "quick_order") {
    const allowed = ["new", "processing", "done", "cancelled"];
    if (!allowed.includes(status)) return NextResponse.json({ error: "Недопустимый статус заявки" }, { status: 400 });
    const updated = await prisma.quickOrder.update({ where: { id }, data: { status } });
    return NextResponse.json({ success: true, id: updated.id, status: updated.status });
  }
  if (kind === "callback") {
    const allowed = ["new", "processing", "done", "cancelled"];
    if (!allowed.includes(status)) return NextResponse.json({ error: "Недопустимый статус заявки" }, { status: 400 });
    const updated = await prisma.callbackRequest.update({ where: { id }, data: { status } });
    return NextResponse.json({ success: true, id: updated.id, status: updated.status });
  }
  return NextResponse.json({ error: "Неизвестный тип заявки" }, { status: 400 });
}

export async function POST(request: NextRequest) {
  if (!isAdmin(request)) return NextResponse.json({ error: "Нет доступа" }, { status: 401 });
  const { outboxId } = await request.json();
  if (typeof outboxId !== "string") return NextResponse.json({ error: "Укажите outboxId" }, { status: 400 });
  const current = await prisma.deliveryOutbox.findUnique({ where: { id: outboxId } });
  if (!current) return NextResponse.json({ error: "Событие доставки не найдено" }, { status: 404 });
  if (current.status === "delivered") return NextResponse.json({ success: true, status: "delivered" });
  if (current.status === "processing") {
    return NextResponse.json({ error: "Событие уже отправляется. Повторите попытку после завершения текущей отправки." }, { status: 409 });
  }
  await prisma.deliveryOutbox.update({
    where: { id: outboxId },
    data: { status: "pending", nextAttemptAt: new Date(), lastError: "" },
  });
  const result = await dispatchOutboxEvent(outboxId);
  return NextResponse.json({ success: result.ok, ...result });
}
