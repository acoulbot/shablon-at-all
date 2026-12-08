-- Добавляет отдельный журнал доставки заявок, не меняя существующие записи.
ALTER TABLE "QuickOrder" ADD COLUMN "email" TEXT NOT NULL DEFAULT '';

ALTER TABLE "OrderItem" ADD COLUMN "productName" TEXT NOT NULL DEFAULT '';
ALTER TABLE "OrderItem" ADD COLUMN "productSku" TEXT NOT NULL DEFAULT '';
ALTER TABLE "OrderItem" ADD COLUMN "isPack" BOOLEAN NOT NULL DEFAULT false;

-- Исторические названия и SKU остаются в позиции заказа даже после изменения карточки товара.
UPDATE "OrderItem"
SET "productName" = COALESCE((SELECT "name" FROM "Product" WHERE "Product"."id" = "OrderItem"."productId"), '')
WHERE "productName" = '';
UPDATE "OrderItem"
SET "productSku" = COALESCE((SELECT "code" FROM "Product" WHERE "Product"."id" = "OrderItem"."productId"), '')
WHERE "productSku" = '';

CREATE TABLE "DeliveryOutbox" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "channel" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "payload" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastError" TEXT NOT NULL DEFAULT '',
  "deliveredAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "DeliveryOutbox_status_nextAttemptAt_idx" ON "DeliveryOutbox"("status", "nextAttemptAt");
CREATE INDEX "DeliveryOutbox_entityType_entityId_idx" ON "DeliveryOutbox"("entityType", "entityId");
CREATE INDEX "DeliveryOutbox_eventId_idx" ON "DeliveryOutbox"("eventId");
