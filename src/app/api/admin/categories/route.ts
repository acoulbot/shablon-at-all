import { prisma } from "@/lib/prisma";
import { verifyToken, getTokenFromRequest } from "@/lib/auth";
import { slugify } from "@/lib/slugify";

function checkAdmin(request: Request): boolean {
  const token = getTokenFromRequest(request);
  if (!token) return false;
  const payload = verifyToken(token);
  return !!payload && payload.role === "admin";
}

export async function GET(request: Request) {
  if (!checkAdmin(request)) return Response.json({ error: "Нет доступа" }, { status: 401 });

  const categories = await prisma.category.findMany({
    orderBy: { order: "asc" },
    include: { _count: { select: { products: true } } },
  });
  return Response.json(categories);
}

export async function POST(request: Request) {
  if (!checkAdmin(request)) return Response.json({ error: "Нет доступа" }, { status: 401 });

  const { name, icon, order, parentId, metaTitle, metaDescription, seoText } = await request.json();
  if (!name) {
    return Response.json({ error: "Название обязательно" }, { status: 400 });
  }

  const slug = slugify(name);
  const category = await prisma.category.create({
    data: {
      name, slug, icon: icon || "", order: order || 0, parentId: parentId || null,
      metaTitle: metaTitle || "", metaDescription: metaDescription || "", seoText: seoText || "",
    },
  });
  return Response.json(category, { status: 201 });
}

export async function PUT(request: Request) {
  if (!checkAdmin(request)) return Response.json({ error: "Нет доступа" }, { status: 401 });

  const { id, name, icon, order, parentId, metaTitle, metaDescription, seoText } = await request.json();
  if (!id || !name) {
    return Response.json({ error: "ID и название обязательны" }, { status: 400 });
  }

  const slug = slugify(name);
  const category = await prisma.category.update({
    where: { id },
    data: {
      name, slug, icon: icon || "", order: order || 0, parentId: parentId || null,
      metaTitle: metaTitle || "", metaDescription: metaDescription || "", seoText: seoText || "",
    },
  });
  return Response.json(category);
}

export async function PATCH(request: Request) {
  if (!checkAdmin(request)) return Response.json({ error: "Нет доступа" }, { status: 401 });

  const { orderedIds } = await request.json();
  if (!Array.isArray(orderedIds)) {
    return Response.json({ error: "orderedIds обязателен" }, { status: 400 });
  }

  await Promise.all(
    orderedIds.map((id: string, index: number) =>
      prisma.category.update({ where: { id }, data: { order: index } })
    )
  );

  const categories = await prisma.category.findMany({
    orderBy: { order: "asc" },
    include: { _count: { select: { products: true } } },
  });
  return Response.json(categories);
}

export async function DELETE(request: Request) {
  if (!checkAdmin(request)) return Response.json({ error: "Нет доступа" }, { status: 401 });

  const { id } = await request.json();
  if (!id) {
    return Response.json({ error: "ID обязателен" }, { status: 400 });
  }

  const categoryProducts = await prisma.product.findMany({ where: { categoryId: id }, select: { id: true } });
  const productIds = categoryProducts.map((product) => product.id);
  if (productIds.length) {
    const historicalItems = await prisma.orderItem.count({ where: { productId: { in: productIds } } });
    if (historicalItems > 0) {
      return Response.json({ error: "В категории есть товары из истории заказов. Сначала перенесите товары в другую категорию." }, { status: 409 });
    }
  }
  await prisma.category.delete({ where: { id } });
  return Response.json({ success: true });
}
