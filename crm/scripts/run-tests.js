#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const crmRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const testRoot = path.join(crmRoot, "test");

// Запускаем CRM-тесты в изолированном окружении.
// Не загружаем crm/.env и не используем реальные почтовые/SMS-провайдеры.
const env = { ...process.env, NODE_ENV: "test", CLOUDSTUFF_EMBEDDED: "0" };

for (const key of [
  "SMTP_URL", "SMTP_API_KEY", "MAIL_FROM", "SMS_URL",
  "TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET",
  "WAZZUP_API_KEY", "WAZZUP_WEBHOOK_SECRET",
  "CRM_TEST_ALLOW_MAIL_MOCK",
]) {
  delete env[key];
}

env.ADMIN_EMAIL = "admin@example.ru";
env.ADMIN_PASSWORD = "Admin12345!";
env.SECRET_KEY = "cloudstuff-hermetic-crm-test-secret";
env.CLOUDSTUFF_INTEGRATION_SECRET = "cloudstuff-test-shared-secret";

const files = readdirSync(testRoot)
  .filter((name) => name.endsWith(".test.js"))
  .sort()
  .map((name) => path.join(testRoot, name));

const result = spawnSync(process.execPath, ["--test", ...files], {
  cwd: crmRoot,
  env,
  stdio: "inherit",
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
