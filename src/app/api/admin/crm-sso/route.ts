import { createHmac, randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getTokenFromRequest, verifyToken } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const bearer = getTokenFromRequest(request);
  if (!bearer) return Response.json({ error: "Не авторизован" }, { status: 401 });
  const session = verifyToken(bearer);
  if (!session || session.role !== "admin") return Response.json({ error: "Доступ только для администратора" }, { status: 403 });
  const admin = await prisma.admin.findUnique({ where: { id: session.id } });
  if (!admin) return Response.json({ error: "Администратор не найден" }, { status: 401 });
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const secret = process.env.CLOUDSTUFF_INTEGRATION_SECRET;
  if (!email || !secret || secret.length < 32) return Response.json({ error: "Не настроена единая авторизация CRM" }, { status: 503 });
  const now = Date.now();
  const payload = { iss: "cloudstuff", aud: "cloudstuff-crm", sub: admin.id, username: admin.username, email, role: "admin", iat: now, exp: now + 30_000, nonce: randomUUID() };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", secret).update(encoded).digest("base64url");
  return Response.json({ assertion: `${encoded}.${signature}` }, { headers: { "Cache-Control": "no-store, private" } });
}
