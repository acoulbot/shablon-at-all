import { prisma } from "@/lib/prisma";
import { verifyToken, getTokenFromRequest } from "@/lib/auth";
import { revalidatePath } from "next/cache";

function checkAdmin(request: Request): boolean {
  const token = getTokenFromRequest(request);
  if (!token) return false;
  const payload = verifyToken(token);
  return !!payload && payload.role === "admin";
}

export async function GET(request: Request) {
  if (checkAdmin(request)) {
    const slides = await prisma.sliderImage.findMany({ orderBy: [{ order: "asc" }, { id: "asc" }] });
    return Response.json(slides, { headers: { "Cache-Control": "no-store" } });
  }

  const slides = await prisma.sliderImage.findMany({
    where: { active: true },
    orderBy: { order: "asc" },
  });
  return Response.json(slides);
}

export async function POST(request: Request) {
  if (!checkAdmin(request)) return Response.json({ error: "Нет доступа" }, { status: 401 });

  const { title, subtitle, imageUrl, link, order, active } = await request.json();
  if (typeof imageUrl !== "string" || !imageUrl.trim()) {
    return Response.json({ error: "URL изображения обязателен" }, { status: 400 });
  }

  const slide = await prisma.sliderImage.create({
    data: {
      title: title || "", subtitle: subtitle || "", imageUrl: imageUrl.trim(),
      link: link || "", order: order || 0, active: active !== false,
    },
  });
  revalidatePath("/");
  return Response.json(slide, { status: 201 });
}

export async function PUT(request: Request) {
  if (!checkAdmin(request)) return Response.json({ error: "Нет доступа" }, { status: 401 });

  const { id, title, subtitle, imageUrl, link, order, active } = await request.json();
  if (!id) {
    return Response.json({ error: "ID обязателен" }, { status: 400 });
  }
  if (typeof imageUrl !== "string" || !imageUrl.trim()) {
    return Response.json({ error: "URL изображения обязателен" }, { status: 400 });
  }

  const slide = await prisma.sliderImage.update({
    where: { id },
    data: {
      title: title || "", subtitle: subtitle || "", imageUrl: imageUrl.trim(),
      link: link || "", order: order || 0, active: active !== false,
    },
  });
  revalidatePath("/");
  return Response.json(slide);
}

export async function PATCH(request: Request) {
  if (!checkAdmin(request)) return Response.json({ error: "Нет доступа" }, { status: 401 });

  const { orderedIds } = await request.json();
  if (!Array.isArray(orderedIds) || orderedIds.some((id) => typeof id !== "string") || new Set(orderedIds).size !== orderedIds.length) {
    return Response.json({ error: "orderedIds обязателен" }, { status: 400 });
  }

  await prisma.$transaction(
    orderedIds.map((id: string, index: number) =>
      prisma.sliderImage.update({ where: { id }, data: { order: index } })
    )
  );

  revalidatePath("/");
  const slides = await prisma.sliderImage.findMany({ orderBy: { order: "asc" } });
  return Response.json(slides);
}

export async function DELETE(request: Request) {
  if (!checkAdmin(request)) return Response.json({ error: "Нет доступа" }, { status: 401 });

  const { id } = await request.json();
  if (!id) {
    return Response.json({ error: "ID обязателен" }, { status: 400 });
  }

  await prisma.sliderImage.delete({ where: { id } });
  revalidatePath("/");
  return Response.json({ success: true });
}
