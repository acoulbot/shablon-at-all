import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enqueueLeadDeliveries, dispatchOutboxEvents } from "@/lib/delivery-outbox";
import { buildLeadPayload } from "@/lib/lead-payload";
import { meetsOrderMinimum, MINIMUM_ORDER_MESSAGE, orderLineTotal, orderTotal } from "@/lib/order-minimum";

interface GuestCartItem {
  productId: string;
  quantity: number;
  isPack?: boolean;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const address = typeof body.address === "string" ? body.address.trim() : "";
    const comment = typeof body.comment === "string" ? body.comment.trim() : "";
    const items = body.items as GuestCartItem[] | undefined;

    if (!name || !phone || !email) {
      return NextResponse.json({ error: "Имя, телефон и email обязательны" }, { status: 400 });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Некорректный email" }, { status: 400 });
    }
    const phoneDigits = phone.replace(/\D/g, "");
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      return NextResponse.json({ error: "Укажите корректный телефон" }, { status: 400 });
    }
    if (/\d/.test(name) || name.length > 120) {
      return NextResponse.json({ error: "Проверьте имя" }, { status: 400 });
    }
    if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
      return NextResponse.json({ error: "Корзина пуста или содержит слишком много позиций" }, { status: 400 });
    }

    for (const item of items) {
      if (!item || typeof item.productId !== "string" || !item.productId.trim() ||
          !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100 ||
          (item.isPack !== undefined && typeof item.isPack !== "boolean")) {
        return NextResponse.json({ error: "Некорректная позиция корзины" }, { status: 400 });
      }
    }

    const productIds = [...new Set(items.map((item) => item.productId))];
    const products = await prisma.product.findMany({ where: { id: { in: productIds } } });
    const productMap = new Map(products.map((product) => [product.id, product]));
    const missingIds = productIds.filter((id) => !productMap.has(id));
    if (missingIds.length) {
      return NextResponse.json({
        error: "Некоторые товары больше недоступны. Обновите корзину перед оформлением.",
        unavailableProductIds: missingIds,
      }, { status: 409 });
    }

    const calculated = items.map((item) => {
      const product = productMap.get(item.productId)!;
      const lineTotal = orderLineTotal(product.price, item.quantity, item.isPack);
      return {
        productId: product.id,
        productName: product.name,
        productSku: product.code || "",
        quantity: item.quantity,
        isPack: Boolean(item.isPack),
        price: product.price,
        lineTotal,
      };
    });
    const total = orderTotal(calculated.map((item) => item.lineTotal));
    if (!meetsOrderMinimum(total)) {
      return NextResponse.json({ error: MINIMUM_ORDER_MESSAGE }, { status: 400 });
    }

    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          name,
          phone,
          email,
          address,
          comment,
          total,
          items: {
            create: calculated.map((item) => ({
              productId: item.productId,
              quantity: item.quantity,
              price: item.price,
              productName: item.productName,
              productSku: item.productSku,
              isPack: item.isPack,
            })),
          },
        },
      });

      const outboxIds = await enqueueLeadDeliveries(
        tx,
        "order",
        order.id,
        "order.created",
        buildLeadPayload({
          id: order.id,
          kind: "order",
          name,
          phone,
          email,
          address,
          comment,
          total,
          items: calculated.map((item) => ({
            product_id: item.productId,
            sku: item.productSku,
            name: item.productName,
            quantity: item.quantity,
            unit_price: item.price,
            line_total: item.lineTotal,
            is_pack: item.isPack,
          })),
        }),
      );
      return { orderId: order.id, outboxIds };
    });

    // Запись заказа и событий доставки уже зафиксирована. Сбой почты/CRM не отменяет заказ.
    await dispatchOutboxEvents(result.outboxIds);
    return NextResponse.json({ success: true, id: result.orderId, accepted: true });
  } catch (error) {
    console.error("Guest order processing failed:", error);
    return NextResponse.json({ error: "Не удалось оформить заказ. Попробуйте ещё раз или свяжитесь с нами." }, { status: 500 });
  }
}
