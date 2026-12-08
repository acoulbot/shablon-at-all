/**
 * RuCRM — единая точка входа: сайт и API на одном порту, без внешних зависимостей.
 * Запуск: npm start
 *
 * Что делает старт по порядку:
 *   1. проверяет конфигурацию и падает сразу, если в продакшене остались умолчания;
 *   2. подключает хранилище данных (SQLite или PostgreSQL) и накатывает миграции;
 *   3. поднимает файловое хранилище вложений;
 *   4. регистрирует расписание резервного копирования;
 *   5. открывает порт и включает корректную остановку по сигналу.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { config, validateConfig } from "./config.js";
import { db, initDb } from "./db.js";
import { ensureAdmin } from "./auth.js";
import { HttpError, currentUser, readJson, routes, sendJson } from "./http.js";
import { registerTelegramWebhook } from "./channels.js";
import { log, newRequestId, setContextUser, withRequestContext } from "./logger.js";
import { observeHttp, renderMetrics, routeLabel } from "./metrics.js";
import { initStorage, storage } from "./storage.js";
import { schedule, stopAll } from "./scheduler.js";
import { lastBackupInfo, runBackupCycle } from "./backup.js";
import { currentVersion, loadMigrations } from "./migrate.js";
import { ensureTemplates } from "./documents.js";
import { runReminders } from "./tasks.js";

import "./routes/auth.js";
import "./routes/crm.js";
import "./routes/tasks.js";
import "./routes/pipelines.js";
import "./routes/inbox.js";
import "./routes/quick-replies.js";
import "./routes/import.js";
import "./routes/documents.js";
import "./routes/webhooks.js";
import "./routes/files.js";

export const VERSION = "2.2.0";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = path.join(ROOT, "public");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/** Состояние готовности: балансировщик не должен слать трафик в неготовый процесс. */
const state = { ready: false, shuttingDown: false, schemaVersion: 0 };

function serveStatic(req, res, pathname) {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = path.join(PUBLIC_DIR, rel);
  // Защита от выхода за пределы каталога
  if (!file.startsWith(PUBLIC_DIR)) return notFound(res);

  const target = fs.existsSync(file) && fs.statSync(file).isFile()
    ? file
    : path.join(PUBLIC_DIR, "index.html"); // SPA-роутинг: любой путь отдаёт приложение

  const ext = path.extname(target);
  const body = fs.readFileSync(target);
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Content-Length": body.length,
    "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
  });
  res.end(body);
}

const notFound = (res) => sendJson(res, 404, { detail: "Не найдено" });

/* ------------------------------------------------------------------ */
/*  Служебные эндпоинты                                                */
/* ------------------------------------------------------------------ */

/** Живость: процесс отвечает. Отдельно от готовности — этого требует Kubernetes и любой балансировщик. */
function handleHealth(res) {
  sendJson(res, 200, { status: "ok", version: VERSION, uptime_seconds: Math.round(process.uptime()) });
}

/**
 * Готовность: можно ли слать боевой трафик.
 * Проверяем базу, схему и файловое хранилище. При остановке сразу отвечаем 503,
 * чтобы балансировщик увёл трафик до закрытия сокета.
 */
async function handleReady(res) {
  if (state.shuttingDown) {
    return sendJson(res, 503, { status: "shutting_down", checks: {} });
  }

  const checks = {};
  let ok = true;

  const started = Date.now();
  try {
    await db.get("SELECT 1 AS ok");
    checks.database = { ok: true, kind: db.kind, latency_ms: Date.now() - started };
  } catch (err) {
    ok = false;
    checks.database = { ok: false, kind: db.kind, error: err.message };
  }

  const expected = loadMigrations().at(-1)?.version ?? 0;
  checks.schema = { ok: state.schemaVersion >= expected, applied: state.schemaVersion, expected };
  if (!checks.schema.ok) ok = false;

  const storageCheck = await storage.healthy();
  checks.storage = { ...storageCheck, backend: storage.backend };
  // Недоступность S3 не выводит узел из ротации: запись падает на локальный диск
  if (!storageCheck.ok) log.warn("ready.storage-degraded", { error: storageCheck.error });

  if (config.backup.enabled) {
    const last = await lastBackupInfo();
    checks.backup = last
      ? { ok: true, ...last }
      : { ok: true, detail: "копий пока нет, первая будет по расписанию" };
  }

  sendJson(res, ok ? 200 : 503, { status: ok ? "ready" : "not_ready", version: VERSION, checks });
}

/* ------------------------------------------------------------------ */
/*  Основной обработчик                                                */
/* ------------------------------------------------------------------ */

async function dispatch(req, res, url) {
  const { pathname } = url;

  if (!pathname.startsWith("/api/")) {
    if (req.method !== "GET") return notFound(res);
    return serveStatic(req, res, pathname);
  }

  if (pathname === "/api/health") return handleHealth(res);
  if (pathname === "/api/ready") return handleReady(res);
  if (pathname === "/api/metrics") {
    const body = renderMetrics({ app_ready: state.ready ? 1 : 0, schema_version: state.schemaVersion });
    res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" });
    return res.end(body);
  }

  const match = routes
    .map((r) => ({ r, m: r.method === req.method ? pathname.match(r.regex) : null }))
    .find((x) => x.m);

  if (!match) return notFound(res);

  const { r, m } = match;
  const user = await currentUser(req);
  if (user) setContextUser(user.id);

  if (r.auth) {
    if (!user) throw new HttpError(401, "Требуется авторизация");
    if (!user.email_verified || !user.phone_verified) throw new HttpError(403, "Аккаунт не подтверждён");
  }

  const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
  // Загрузка файлов читает тело сама: разбирать его как JSON нельзя
  const body = !r.rawBody && ["POST", "PUT", "PATCH"].includes(req.method) ? await readJson(req) : {};

  const result = (await r.handler({ req, res, params, body, query: url.searchParams, user })) || {};
  if (result.handled) return; // обработчик уже записал ответ сам (выдача файла)
  if (result.status === 204) {
    res.writeHead(204);
    return res.end();
  }
  sendJson(res, result.status || 200, result.data ?? {});
}

async function handler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const started = process.hrtime.bigint();
  const requestId = String(req.headers["x-request-id"] || newRequestId());

  await withRequestContext({ requestId }, async () => {
    res.setHeader("X-Request-Id", requestId);
    try {
      await dispatch(req, res, url);
    } catch (err) {
      if (err instanceof HttpError) {
        log.warn("http.rejected", { path: url.pathname, status: err.status, reason: err.message });
        sendJson(res, err.status, { detail: err.message });
      } else {
        log.exception("http.error", err, { path: url.pathname, method: req.method });
        if (!res.headersSent) sendJson(res, 500, { detail: "Внутренняя ошибка сервера" });
      }
    } finally {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      const route = routeLabel(url.pathname);
      observeHttp({ method: req.method, route, status: res.statusCode, seconds });
      // Служебные опросы не засоряют лог: балансировщик стучится каждые несколько секунд
      const noisy = ["/api/health", "/api/ready", "/api/metrics"].includes(url.pathname);
      if (!noisy && url.pathname.startsWith("/api/")) {
        log.info("http.request", {
          method: req.method,
          route,
          status: res.statusCode,
          duration_ms: Number((seconds * 1000).toFixed(1)),
        });
      }
    }
  });
}

/* ------------------------------------------------------------------ */
/*  Сборка сервера                                                     */
/* ------------------------------------------------------------------ */

export async function createServer({ withScheduler = false } = {}) {
  const problems = validateConfig();
  if (problems.length) {
    if (config.isProd) throw new Error(`Конфигурация непригодна для продакшена:\n  — ${problems.join("\n  — ")}`);
    for (const problem of problems) log.warn("config.warning", { problem });
  }

  await initDb();
  state.schemaVersion = await currentVersion(db.driver);
  await ensureAdmin();
  await ensureTemplates();
  initStorage();

  if (withScheduler) {
    // Напоминания о задачах — единственная фоновая работа, которая нужна всегда:
    // без неё «перезвонить в четверг» так и останется строкой в базе.
    // Ноль в переменной выключает рассылку: так гасят фоновые задачи на лишних узлах
    if (config.tasks.reminderIntervalMinutes > 0) {
      schedule("task-reminders", config.tasks.reminderIntervalMinutes * 60_000, () => runReminders());
    }
    if (config.backup.enabled) {
      schedule("backup", config.backup.intervalHours * 3600_000, () => runBackupCycle(), { runOnStart: true });
    }
  }

  state.ready = true;
  return http.createServer(handler);
}

/** Корректная остановка: даём балансировщику увести трафик и дописать текущие ответы. */
export async function shutdown(server, signal) {
  if (state.shuttingDown) return;
  state.shuttingDown = true;
  state.ready = false;
  log.info("server.stopping", { signal });

  stopAll();
  const forced = setTimeout(() => {
    log.warn("server.force-exit");
    process.exit(1);
  }, 15_000);
  forced.unref?.();

  await new Promise((resolve) => server.close(resolve));
  await db.close().catch((err) => log.exception("db.close", err));
  clearTimeout(forced);
  log.info("server.stopped", {});
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const server = await createServer({ withScheduler: true });
  server.listen(config.port, config.host, () => {
    log.info("server.started", {
      url: `http://${config.host}:${config.port}`,
      storage: db.kind,
      files: storage.backend,
      schema_version: state.schemaVersion,
      admin: config.admin.email,
    });
    if (!config.isProd) log.info("server.hint", { detail: "коды подтверждения печатаются в этот же лог" });
  });

  registerTelegramWebhook();

  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.on(signal, () => {
      shutdown(server, signal).then(() => process.exit(0));
    });
  }
  process.on("unhandledRejection", (err) => log.exception("unhandled.rejection", err));
  process.on("uncaughtException", (err) => log.exception("unhandled.exception", err));
}
