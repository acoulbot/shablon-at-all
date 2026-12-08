import { prisma } from "@/lib/prisma";
import { enqueueLeadDeliveries, dispatchOutboxEvents } from "@/lib/delivery-outbox";
import { buildLeadPayload } from "@/lib/lead-payload";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const digits = phone.replace(/\D/g, "");

    if (!name || name.length > 120) return Response.json({ error: "Укажите корректное имя" }, { status: 400 });
    if (digits.length < 10 || digits.length > 15) return Response.json({ error: "Укажите корректный номер телефона" }, { status: 400 });

    const result = await prisma.$transaction(async (tx) => {
      const callback = await tx.callbackRequest.create({ data: { name, phone } });
      const outboxIds = await enqueueLeadDeliveries(
        tx,
        "callback",
        callback.id,
        "callback.created",
        buildLeadPayload({ id: callback.id, kind: "callback", name, phone }),
      );
      return { id: callback.id, outboxIds };
    });

    await dispatchOutboxEvents(result.outboxIds);
    return Response.json({ success: true, requestId: result.id, accepted: true });
  } catch (error) {
    console.error("Callback request processing failed:", error);
    return Response.json({ error: "Не удалось отправить заявку. Попробуйте ещё раз." }, { status: 500 });
  }
}
