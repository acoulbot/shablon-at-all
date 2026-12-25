import { prisma } from "@/lib/prisma";
import { verifyToken, getTokenFromRequest } from "@/lib/auth";
import { meetsOrderMinimum, MINIMUM_ORDER_MESSAGE, orderLineTotal, orderTotal } from "@/lib/order-minimum";

function getUserId(request: Request): string | null {
  const token = getTokenFromRequest(request);
  if (!token) return null;
  const payload = verifyToken(token);
  if (!payload || payload.role !== "user") return null;
  return payload.id;
}

export async function GET(request: Request) {
  const userId = getUserId(request);
  if (!userId) return Response.json({ error: "Не авторизован" }, { status: 401 });

  const orders = await prisma.order.findMany({
    where: { userId },
    include: { items: { include: { product: true } } },
    orderBy: { createdAt: "desc" },
  });
  return Response.json(orders);
}

export async function POST(request: Request) {
  const userId = getUserId(request);
  if (!userId) return Response.json({ error: "Не авторизован" }, { status: 401 });

  const { name, phone, address, comment } = await request.json();
  if (!name || !phone || !address) {
    return Response.json({ error: "Заполните имя, телефон и адрес" }, { status: 400 });
  }

  const cartItems = await prisma.cartItem.findMany({
    where: { userId },
    include: { product: true },
  });

  if (cartItems.length === 0) {
    return Response.json({ error: "Корзина пуста" }, { status: 400 });
  }

  const total = orderTotal(cartItems.map((item) => orderLineTotal(item.product.price, item.quantity, item.isPack)));
  if (!meetsOrderMinimum(total)) {
    return Response.json({ error: MINIMUM_ORDER_MESSAGE }, { status: 400 });
  }

  const order = await prisma.order.create({
    data: {
      userId,
      total,
      name,
      phone,
      address,
      comment: comment || "",
      items: {
        create: cartItems.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          price: item.product.price,
          isPack: item.isPack,
        })),
      },
    },
    include: { items: { include: { product: true } } },
  });

  await prisma.cartItem.deleteMany({ where: { userId } });

  return Response.json(order);
}
