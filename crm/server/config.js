/** Конфигурация из окружения. Файл .env читается вручную — без зависимостей. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CRM_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadDotEnv() {
  const file = path.join(CRM_ROOT, ".env");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    // Blank CRM template values must not shadow the root CloudStuff .env.
    if (!(key in process.env) && value !== "") process.env[key] = value;
  }
}
loadDotEnv();

const bool = (v, fallback) => (v === undefined ? fallback : /^(1|true|yes|да)$/i.test(v));

const configuredDataDir = process.env.DATA_DIR || "./data";

export const config = {
  port: Number(process.env.CRM_PORT || process.env.PORT || 3101),
  host: process.env.CRM_HOST || "127.0.0.1",
  embeddedMode: bool(process.env.CLOUDSTUFF_EMBEDDED, false),
  secret: process.env.SECRET_KEY || "dev-secret-change-me",
  dataDir: path.isAbsolute(configuredDataDir) ? configuredDataDir : path.resolve(CRM_ROOT, configuredDataDir),
  publicUrl: process.env.PUBLIC_URL || "",

  admin: {
    email: (process.env.ADMIN_EMAIL || "admin@example.ru").toLowerCase(),
    password: process.env.ADMIN_PASSWORD || "Admin12345!",
  },

  /* --- Реквизиты своей организации: подставляются в печатные формы --- */
  org: {
    name: process.env.ORG_NAME || "ООО «Ваша компания»",
    inn: process.env.ORG_INN || "",
    kpp: process.env.ORG_KPP || "",
    ogrn: process.env.ORG_OGRN || "",
    address: process.env.ORG_ADDRESS || "",
    city: process.env.ORG_CITY || "Москва",
    phone: process.env.ORG_PHONE || "",
    email: process.env.ORG_EMAIL || "",
    bank: process.env.ORG_BANK || "",
    bik: process.env.ORG_BIK || "",
    account: process.env.ORG_ACCOUNT || "",
    corr_account: process.env.ORG_CORR_ACCOUNT || "",
    director: process.env.ORG_DIRECTOR || "",
    accountant: process.env.ORG_ACCOUNTANT || "",
  },

  /* --- Задачи и напоминания --- */
  tasks: {
    reminderIntervalMinutes: Number(process.env.TASK_REMINDER_INTERVAL_MINUTES || 5),
    defaultDueHours: Number(process.env.TASK_DEFAULT_DUE_HOURS || 24),
  },

  /* --- Хранилище данных: пусто → SQLite, postgres:// → PostgreSQL --- */
  databaseUrl: process.env.DATABASE_URL || "",
  dbPoolSize: Number(process.env.DB_POOL_SIZE || 10),

  /* --- Файловое хранилище вложений --- */
  storage: {
    // "local" — каталог на диске, "s3" — S3-совместимое хранилище в РФ
    backend: (process.env.STORAGE_BACKEND || (process.env.S3_BUCKET ? "s3" : "local")).toLowerCase(),
    localDir: process.env.STORAGE_DIR || "",
    maxFileSize: Number(process.env.MAX_FILE_SIZE || 25 * 1024 * 1024),
    s3: {
      endpoint: process.env.S3_ENDPOINT || "https://storage.yandexcloud.net",
      region: process.env.S3_REGION || "ru-central1",
      bucket: process.env.S3_BUCKET || "",
      accessKeyId: process.env.S3_ACCESS_KEY_ID || "",
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || "",
      // path-style адресация нужна большинству российских провайдеров
      forcePathStyle: bool(process.env.S3_FORCE_PATH_STYLE, true),
    },
  },

  /* --- Резервное копирование --- */
  backup: {
    enabled: bool(process.env.BACKUP_ENABLED, false),
    dir: process.env.BACKUP_DIR || "",
    intervalHours: Number(process.env.BACKUP_INTERVAL_HOURS || 24),
    keep: Number(process.env.BACKUP_KEEP || 7),
    uploadToS3: bool(process.env.BACKUP_UPLOAD_S3, false),
    // Проверять восстановление сразу после снятия копии
    verify: bool(process.env.BACKUP_VERIFY, true),
  },

  requireEmailVerification: bool(process.env.REQUIRE_EMAIL_VERIFICATION, true),
  requirePhoneVerification: bool(process.env.REQUIRE_PHONE_VERIFICATION, true),
  codeTtlMinutes: Number(process.env.CODE_TTL_MINUTES || 15),
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 12),

  smtpUrl: process.env.SMTP_URL || "",
  smtpApiKey: process.env.SMTP_API_KEY || "",
  mailFrom: process.env.MAIL_FROM || process.env.SMTP_FROM_EMAIL || "noreply@example.ru",
  smsUrl: process.env.SMS_URL || "",

  telegram: {
    token: process.env.TELEGRAM_BOT_TOKEN || "",
    secret: process.env.TELEGRAM_WEBHOOK_SECRET || "telegram-secret",
  },
  wazzup: {
    key: process.env.WAZZUP_API_KEY || "",
    secret: process.env.WAZZUP_WEBHOOK_SECRET || "wazzup-secret",
  },

  cloudstuff: {
    integrationSecret: process.env.CLOUDSTUFF_INTEGRATION_SECRET || "",
  },

  isProd: process.env.NODE_ENV === "production",
};

// Каталоги по умолчанию считаем от DATA_DIR, чтобы в облаке хватило одного смонтированного диска.
if (!config.storage.localDir) config.storage.localDir = path.join(config.dataDir, "files");
if (!config.backup.dir) config.backup.dir = path.join(config.dataDir, "backups");

/** Проверка конфигурации на старте: молчаливый дефолт в продакшене опаснее падения. */
export function validateConfig() {
  const problems = [];
  if (config.isProd && (config.secret === "dev-secret-change-me" || config.secret.length < 32 || /replace|change-me/i.test(config.secret))) {
    problems.push("SECRET_KEY должен быть уникальным случайным секретом длиной не менее 32 символов");
  }
  if (config.isProd && (config.admin.password === "Admin12345!" || config.admin.password.length < 14 || /replace|change-me/i.test(config.admin.password))) {
    problems.push("ADMIN_PASSWORD должен быть заменён на уникальный пароль длиной не менее 14 символов");
  }
  if (config.isProd && config.admin.email === "admin@example.ru") {
    problems.push("Замените ADMIN_EMAIL на рабочий адрес администратора");
  }
  if (config.isProd && (!config.cloudstuff.integrationSecret || config.cloudstuff.integrationSecret.length < 32 || /replace|change-me/i.test(config.cloudstuff.integrationSecret))) {
    problems.push("CLOUDSTUFF_INTEGRATION_SECRET должен быть одинаковым в магазине и CRM и иметь не менее 32 символов");
  }
  if (config.isProd && config.telegram.token && (config.telegram.secret === "telegram-secret" || config.telegram.secret.length < 32 || /replace|change-me/i.test(config.telegram.secret))) {
    problems.push("Для Telegram задайте TELEGRAM_WEBHOOK_SECRET длиной не менее 32 символов");
  }
  if (config.isProd && config.wazzup.key && (config.wazzup.secret === "wazzup-secret" || config.wazzup.secret.length < 32 || /replace|change-me/i.test(config.wazzup.secret))) {
    problems.push("Для Wazzup задайте WAZZUP_WEBHOOK_SECRET длиной не менее 32 символов");
  }
  if (config.storage.backend === "s3") {
    const { bucket, accessKeyId, secretAccessKey } = config.storage.s3;
    if (!bucket) problems.push("STORAGE_BACKEND=s3, но не задан S3_BUCKET");
    if (!accessKeyId || !secretAccessKey) problems.push("STORAGE_BACKEND=s3, но не заданы ключи доступа");
  }
  if (config.databaseUrl && !/^postgres(ql)?:\/\//.test(config.databaseUrl)) {
    problems.push("DATABASE_URL должен начинаться с postgres://");
  }
  if (config.backup.enabled && config.backup.intervalHours < 1) {
    problems.push("BACKUP_INTERVAL_HOURS не может быть меньше часа");
  }
  return problems;
}
