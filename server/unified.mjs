import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import next from "next";
import { createServer as createCrmServer, shutdown as shutdownCrmServer } from "../crm/server/index.js";
import { registerTelegramWebhook } from "../crm/server/channels.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webHost = process.env.HOST || "127.0.0.1";
const webPort = Number(process.env.PORT || 3006);
const crmHost = process.env.CRM_HOST || "127.0.0.1";
const crmPort = Number(process.env.CRM_PORT || 3101);
let crmServer, webServer, nextApp, shuttingDown = false;

function listen(server, port, host, label) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.removeListener("error", reject);
      console.info(`[cloudstuff] ${label} listening on http://${host}:${port}`);
      resolve();
    });
  });
}
function close(server) {
  if (!server?.listening) return Promise.resolve();
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
async function start() {
  crmServer = await createCrmServer({ withScheduler: true });
  await listen(crmServer, crmPort, crmHost, "private CRM API");
  await registerTelegramWebhook();
  nextApp = next({ dev: false, dir: ROOT, hostname: webHost, port: webPort });
  await nextApp.prepare();
  const handle = nextApp.getRequestHandler();
  webServer = http.createServer((request, response) => {
    Promise.resolve(handle(request, response)).catch((error) => {
      console.error("[cloudstuff] Next request failed", error);
      if (!response.headersSent) response.writeHead(500);
      response.end("Internal Server Error");
    });
  });
  await listen(webServer, webPort, webHost, "CloudStuff web");
}
async function stop(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`[cloudstuff] stopping on ${signal}`);
  await close(webServer).catch((error) => console.error("[cloudstuff] web shutdown", error));
  if (crmServer) await shutdownCrmServer(crmServer, signal).catch((error) => console.error("[cloudstuff] CRM shutdown", error));
  if (nextApp?.close) await nextApp.close().catch((error) => console.error("[cloudstuff] Next shutdown", error));
}
try { await start(); }
catch (error) { console.error("[cloudstuff] startup failed", error); await stop("STARTUP_FAILURE"); process.exit(1); }
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => stop(signal).finally(() => process.exit(0)));
process.on("unhandledRejection", (error) => console.error("[cloudstuff] unhandled rejection", error));
process.on("uncaughtException", (error) => { console.error("[cloudstuff] uncaught exception", error); stop("UNCAUGHT_EXCEPTION").finally(() => process.exit(1)); });
