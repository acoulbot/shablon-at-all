import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enqueueLeadDeliveries, dispatchOutboxEvents } from "@/lib/delivery-outbox";
import { buildLeadPayload } from "@/lib/lead-payload";
import { meetsOrderMinimum, MINIMUM_ORDER_MESSAGE, orderLineTotal } from "@/lib/order-minimum";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const productId = typeof body.productId === "string" ? body.productId.trim() : "";
    const quantity = Number(body.quantity ?? 1);

    if (!name || !phone || !productId) {
      return NextResponse.json({ error: "Имя, телефон и товар обязательны" }, { status: 400 });
    }
    if (name.length > 120 || phone.replace(/\D/g, "").length < 10 || phone.length > 32) {
      return NextResponse.json({ error: "Проверьте имя и телефон" }, { status: 400 });
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Некорректный email" }, { status: 400 });
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      return NextResponse.json({ error: "Некорректное количество" }, { status: 400 });
    }

    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product) return NextResponse.json({ error: "Товар не найден или недоступен" }, { status: 404 });
    const total = orderLineTotal(product.price, quantity);
    if (!meetsOrderMinimum(total)) {
      return NextResponse.json({ error: MINIMUM_ORDER_MESSAGE }, { status: 400 });
    }

    const result = await prisma.$transaction(async (tx) => {
      const quickOrder = await tx.quickOrder.create({
        data: { name, phone, email, productId, productName: product.name, quantity },
      });
      const outboxIds = await enqueueLeadDeliveries(
        tx,
        "quick_order",
        quickOrder.id,
        "quick_order.created",
        buildLeadPayload({
          id: quickOrder.id,
          kind: "quick_order",
          name,
          phone,
          email,
          total,
          items: [{
            product_id: product.id,
            sku: product.code || "",
            name: product.name,
            quantity,
            unit_price: product.price,
            line_total: total,
          }],
        }),
      );
      return { id: quickOrder.id, outboxIds };
    });

    await dispatchOutboxEvents(result.outboxIds);
    return NextResponse.json({ success: true, orderId: result.id, accepted: true });
  } catch (error) {
    console.error("Quick order processing failed:", error);
    return NextResponse.json({ error: "Не удалось отправить заявку. Попробуйте ещё раз." }, { status: 500 });
  }
}
