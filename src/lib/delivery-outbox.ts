import { createHmac, randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { sendAdminLeadNotification } from "@/lib/email";

type Channel = "admin_email" | "rucrm";
type EntityType = "order" | "quick_order" | "callback";

export interface LeadEventPayload {
  event_id: string;
  event_type: string;
  source: "cloudstuff";
  occurred_at: string;
  lead: {
    id: string;
    kind: EntityType;
    name: string;
    phone: string;
    email?: string;
    address?: string;
    comment?: string;
    total?: number;
    items?: Array<{
      product_id: string;
      sku?: string;
      name: string;
      quantity: number;
      unit_price: number;
      line_total: number;
      is_pack?: boolean;
    }>;
  };
}

const RETRY_MINUTES = [1, 5, 15, 60, 360, 1440];
const REQUEST_TIMEOUT_MS = 8_000;

function nextRetryAt(attempts: number): Date {
  const minutes = RETRY_MINUTES[Math.min(Math.max(attempts - 1, 0), RETRY_MINUTES.length - 1)];
  return new Date(Date.now() + minutes * 60_000);
}

type OutboxWriter = {
  deliveryOutbox: {
    createMany: (args: { data: Array<{
      id: string; eventId: string; eventType: string; channel: Channel;
      entityType: EntityType; entityId: string; payload: string; createdAt: Date; updatedAt: Date;
    }> }) => Promise<unknown>;
  };
};

export async function enqueueLeadDeliveries(
  tx: OutboxWriter,
  entityType: EntityType,
  entityId: string,
  eventType: string,
  lead: LeadEventPayload["lead"],
): Promise<string[]> {
  const eventId = randomUUID();
  const payload: LeadEventPayload = {
    event_id: eventId,
    event_type: eventType,
    source: "cloudstuff",
    occurred_at: new Date().toISOString(),
    lead,
  };
  const serialized = JSON.stringify(payload);
  const createdAt = new Date();
  const rows: Array<{ id: string; eventId: string; eventType: string; channel: Channel; entityType: EntityType; entityId: string; payload: string; createdAt: Date; updatedAt: Date }> =
    (["admin_email", "rucrm"] as Channel[]).map((channel) => ({
      id: randomUUID(),
      eventId,
      eventType,
      channel,
      entityType,
      entityId,
      payload: serialized,
      createdAt,
      updatedAt: createdAt,
    }));

  await tx.deliveryOutbox.createMany({ data: rows });
  return rows.map((row) => row.id);
}

async function deliverToCrm(payload: LeadEventPayload): Promise<void> {
  const baseUrl = process.env.RUCRM_API_URL?.trim().replace(/\/$/, "");
  const secret = process.env.CLOUDSTUFF_INTEGRATION_SECRET;
  if (!baseUrl || !secret) {
    throw new Error("Не настроены RUCRM_API_URL и CLOUDSTUFF_INTEGRATION_SECRET");
  }

  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secret).update(timestamp).update(".").update(body).digest("hex");
  const response = await fetch(`${baseUrl}/api/webhooks/cloudstuff/event`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CloudStuff-Timestamp": timestamp,
      "X-CloudStuff-Signature": signature,
      "X-CloudStuff-Event-Id": payload.event_id,
    },
    body,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 500);
    throw new Error(`RuCRM вернула HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
  }
}

export async function dispatchOutboxEvent(outboxId: string): Promise<{ ok: boolean; status: string; error?: string }> {
  const now = new Date();
  const event = await prisma.deliveryOutbox.findUnique({ where: { id: outboxId } });
  if (!event) return { ok: false, status: "missing", error: "Событие не найдено" };
  if (event.status === "delivered") return { ok: true, status: "delivered" };
  if (event.status === "processing" && now.getTime() - event.updatedAt.getTime() < 5 * 60_000) {
    return { ok: false, status: "processing" };
  }
  if (event.nextAttemptAt > now && event.status !== "processing") {
    return { ok: false, status: event.status, error: "Повторная отправка ещё не наступила" };
  }

  const claimed = await prisma.deliveryOutbox.updateMany({
    where: {
      id: outboxId,
      OR: [
        { status: { in: ["pending", "failed"] }, nextAttemptAt: { lte: now } },
        { status: "processing", updatedAt: { lt: new Date(now.getTime() - 5 * 60_000) } },
      ],
    },
    data: { status: "processing", attempts: { increment: 1 }, lastError: "" },
  });
  if (claimed.count !== 1) {
    const latest = await prisma.deliveryOutbox.findUnique({ where: { id: outboxId } });
    return { ok: latest?.status === "delivered", status: latest?.status || "missing" };
  }

  const claimedEvent = await prisma.deliveryOutbox.findUnique({ where: { id: outboxId } });
  if (!claimedEvent) return { ok: false, status: "missing" };

  try {
    const payload = JSON.parse(claimedEvent.payload) as LeadEventPayload;
    if (claimedEvent.channel === "admin_email") {
      await sendAdminLeadNotification(payload);
    } else if (claimedEvent.channel === "rucrm") {
      await deliverToCrm(payload);
    } else {
      throw new Error(`Неизвестный канал доставки: ${claimedEvent.channel}`);
    }

    await prisma.deliveryOutbox.update({
      where: { id: outboxId },
      data: { status: "delivered", deliveredAt: new Date(), lastError: "" },
    });
    return { ok: true, status: "delivered" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Неизвестная ошибка доставки";
    const safeMessage = message.replace(/[\r\n\t]/g, " ").slice(0, 1000);
    const attempts = claimedEvent.attempts;
    await prisma.deliveryOutbox.update({
      where: { id: outboxId },
      data: { status: "failed", lastError: safeMessage, nextAttemptAt: nextRetryAt(attempts) },
    });
    console.error("Lead delivery failed", { outboxId, channel: claimedEvent.channel, attempts, error: safeMessage });
    return { ok: false, status: "failed", error: safeMessage };
  }
}

export async function dispatchOutboxEvents(ids: string[]): Promise<void> {
  await Promise.all(ids.map((id) => dispatchOutboxEvent(id)));
}

export async function dispatchDueOutboxBatch(limit = 25): Promise<{ processed: number }> {
  const now = new Date();
  const staleProcessing = new Date(now.getTime() - 5 * 60_000);
  const due = await prisma.deliveryOutbox.findMany({
    where: {
      OR: [
        { status: { in: ["pending", "failed"] }, nextAttemptAt: { lte: now } },
        { status: "processing", updatedAt: { lt: staleProcessing } },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: Math.max(1, Math.min(limit, 100)),
    select: { id: true },
  });
  await dispatchOutboxEvents(due.map((row) => row.id));
  return { processed: due.length };
}
