import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";

function requireStagingConfiguration(): string {
  const enabled = ["1", "true"].includes((process.env.STAGING_MODE || "").toLowerCase());
  if (!enabled) throw new Error("Refusing to run: STAGING_MODE must be 1");

  const dbUrl = process.env.DATABASE_URL || "";
  if (!dbUrl.startsWith("file:") || !/stage/i.test(dbUrl)) {
    throw new Error("DATABASE_URL must reference a dedicated staging database path containing 'stage'");
  }

  const shopUrl = new URL(process.env.NEXT_PUBLIC_BASE_URL || "");
  if (!/(^|[.-])(stage|staging)([.-]|$)/i.test(shopUrl.hostname) || shopUrl.hostname === "cloudstuff.ru" || shopUrl.hostname === "www.cloudstuff.ru") {
    throw new Error("NEXT_PUBLIC_BASE_URL must use a staging hostname, never the production host");
  }

  const crmUrl = process.env.CLOUDSTUFF_STAGING_RUCRM_URL || "";
  const crm = new URL(crmUrl);
  if (!/(^|[.-])(stage|staging)([.-]|$)/i.test(crm.hostname)) {
    throw new Error("CLOUDSTUFF_STAGING_RUCRM_URL must use a staging hostname");
  }
  if (!process.env.CLOUDSTUFF_INTEGRATION_SECRET || process.env.CLOUDSTUFF_INTEGRATION_SECRET.length < 32) {
    throw new Error("Set a staging-only CLOUDSTUFF_INTEGRATION_SECRET of at least 32 characters");
  }
  return crmUrl.replace(/\/$/, "");
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Unable to resolve the local mail sink port");
  return address.port;
}

async function main() {
  const crmStagingUrl = requireStagingConfiguration();
  let capturedEmails = 0;
  const mailSink = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString("utf8");

    if (request.method !== "POST" || request.url !== "/api/emails" || request.headers.authorization !== "Bearer cloudstuff-staging-mail-sink") {
      response.writeHead(401, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    try {
      const message = JSON.parse(body) as { to?: string; subject?: string; html?: string };
      if (!message.to?.endsWith("@example.invalid") || !message.subject || !message.html) {
        response.writeHead(400, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: "invalid staging email" }));
        return;
      }
      capturedEmails += 1;
      response.writeHead(202, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ accepted: true }));
    } catch {
      response.writeHead(400, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "invalid json" }));
    }
  });

  const port = await listen(mailSink);
  process.env.SMTP_SERVICE_URL = `http://127.0.0.1:${port}`;
  process.env.SMTP_API_KEY = "cloudstuff-staging-mail-sink";
  process.env.SMTP_FROM_EMAIL = "qa@cloudstuff.example.invalid";
  process.env.ADMIN_EMAIL = "qa-admin@example.invalid";

  let callbackId = "";
  try {
    const { enqueueLeadDeliveries, dispatchOutboxEvents, dispatchOutboxEvent } = await import("../src/lib/delivery-outbox");
    const suffix = randomUUID().replace(/-/g, "");
    const name = `CloudStuff staging QA ${suffix.slice(0, 8)}`;
    const phone = `+7999${String(Date.now()).slice(-7)}`;
    const email = `qa-${suffix.slice(0, 12)}@example.invalid`;

    callbackId = await prisma.$transaction(async (tx) => {
      const callback = await tx.callbackRequest.create({ data: { name, phone, status: "new" } });
      await enqueueLeadDeliveries(tx, "callback", callback.id, "callback.created", {
        id: callback.id,
        kind: "callback",
        name,
        phone,
        email,
        comment: "Automated staging integration test; not a real customer request.",
      });
      return callback.id;
    });

    const events = await prisma.deliveryOutbox.findMany({
      where: { entityType: "callback", entityId: callbackId },
      orderBy: { channel: "asc" },
    });
    const emailEvent = events.find((event) => event.channel === "admin_email");
    const crmEvent = events.find((event) => event.channel === "rucrm");
    if (!emailEvent || !crmEvent) throw new Error("Outbox did not create both expected delivery channels");

    // First pass: email must be accepted by the local sink, CRM must fail while deliberately unavailable.
    process.env.RUCRM_API_URL = "http://127.0.0.1:1";
    await dispatchOutboxEvents([emailEvent.id, crmEvent.id]);

    let currentEmail = await prisma.deliveryOutbox.findUniqueOrThrow({ where: { id: emailEvent.id } });
    let currentCrm = await prisma.deliveryOutbox.findUniqueOrThrow({ where: { id: crmEvent.id } });
    if (currentEmail.status !== "delivered") throw new Error(`Mail sink delivery status is ${currentEmail.status}, expected delivered`);
    if (currentCrm.status !== "failed") throw new Error(`Unavailable CRM delivery status is ${currentCrm.status}, expected failed`);
    if (capturedEmails !== 1) throw new Error(`Expected one captured email, got ${capturedEmails}`);

    // Second pass: restore the staging CRM and force the failed event due now.
    process.env.RUCRM_API_URL = crmStagingUrl;
    await prisma.deliveryOutbox.update({ where: { id: crmEvent.id }, data: { nextAttemptAt: new Date(0) } });
    const retry = await dispatchOutboxEvent(crmEvent.id);
    if (!retry.ok || retry.status !== "delivered") throw new Error(`CRM retry did not deliver: ${retry.status}`);

    // Re-dispatching already-delivered events must not send another email.
    await dispatchOutboxEvent(emailEvent.id);
    currentEmail = await prisma.deliveryOutbox.findUniqueOrThrow({ where: { id: emailEvent.id } });
    currentCrm = await prisma.deliveryOutbox.findUniqueOrThrow({ where: { id: crmEvent.id } });
    if (currentEmail.status !== "delivered" || currentCrm.status !== "delivered") {
      throw new Error("Both outbox channels must finish in delivered state");
    }
    if (capturedEmails !== 1) throw new Error(`Duplicate email detected: ${capturedEmails} messages captured`);

    await prisma.callbackRequest.update({ where: { id: callbackId }, data: { status: "done" } });
    console.log("STAGING INTEGRATION TEST PASSED");
    console.log("  Store transaction + outbox rows: OK");
    console.log("  Email delivery to local sink: OK (1 message, no external email sent)");
    console.log("  CRM unavailable -> failed state: OK");
    console.log("  Retry to staging CRM -> delivered: OK");
    console.log("  Re-dispatch does not duplicate email: OK");
    console.log("  QA callback is marked done; event history is retained in staging.");
  } finally {
    await new Promise<void>((resolve, reject) => mailSink.close((error) => error ? reject(error) : resolve()));
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Staging integration test failed");
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
