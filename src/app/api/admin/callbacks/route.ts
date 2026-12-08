import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { getTokenFromRequest, verifyToken } from "@/lib/auth";

function checkAdmin(req: NextRequest) {
  const token = getTokenFromRequest(req);
  const payload = token ? verifyToken(token) : null;
  return payload?.role === "admin";
}

export async function GET(req: NextRequest) {
  if (!checkAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const callbacks = await prisma.callbackRequest.findMany({ orderBy: { createdAt: "desc" } });
  return NextResponse.json(callbacks);
}

export async function PATCH(req: NextRequest) {
  if (!checkAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, status } = await req.json();
  if (!id || !["new", "processing", "done", "cancelled"].includes(status)) {
    return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
  }
  const updated = await prisma.callbackRequest.update({ where: { id }, data: { status } });
  return NextResponse.json(updated);
}

export async function DELETE(req: NextRequest) {
  if (!checkAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({
    error: "Физическое удаление заявок отключено: история обращений должна сохраняться. Используйте смену статуса.",
  }, { status: 409 });
}
