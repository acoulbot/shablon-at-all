import { NextRequest, NextResponse } from "next/server";
import { dispatchDueOutboxBatch } from "@/lib/delivery-outbox";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  const secret = process.env.OUTBOX_CRON_SECRET;
  const authorization = request.headers.get("authorization") || "";
  if (!secret || authorization !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Нет доступа" }, { status: 401 });
  }

  const result = await dispatchDueOutboxBatch(25);
  return NextResponse.json({ success: true, ...result });
}
