import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getTokenFromRequest, verifyToken } from "@/lib/auth";

export async function GET(request: NextRequest) {
  const token = getTokenFromRequest(request);
  const payload = token ? verifyToken(token) : null;
  if (payload?.role !== "admin") return NextResponse.json({ error: "Нет доступа" }, { status: 401 });
  const orders = await prisma.quickOrder.findMany({ orderBy: { createdAt: "desc" } });
  return NextResponse.json(orders);
}
