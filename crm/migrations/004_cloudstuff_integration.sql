-- Сквозная интеграция заказов и заявок CloudStuff. Новые поля не затрагивают старые данные.
ALTER TABLE orders ADD COLUMN source_system TEXT DEFAULT '';
ALTER TABLE orders ADD COLUMN source_order_id TEXT DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_source_external
  ON orders(source_system, source_order_id)
  WHERE source_order_id <> '';

CREATE TABLE IF NOT EXISTS cloudstuff_webhook_events (
  id {{PK}},
  event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  source_entity_id TEXT NOT NULL,
  crm_entity_type TEXT NOT NULL,
  crm_entity_id INTEGER,
  contact_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cloudstuff_events_source_entity
  ON cloudstuff_webhook_events(source_entity_id);
