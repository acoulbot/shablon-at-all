#!/usr/bin/env node
import process from "node:process";

const base = process.env.STAGING_BASE_URL;
if (!base) {
  console.error("Set STAGING_BASE_URL, for example https://stage.example.net");
  process.exit(2);
}

const baseUrl = new URL(base);
if (baseUrl.hostname === "cloudstuff.ru" || baseUrl.hostname === "www.cloudstuff.ru") {
  console.error("Refusing to run against the production CloudStuff host");
  process.exit(2);
}
const localTest = ["1", "true"].includes((process.env.STAGING_ALLOW_LOCALHOST_TEST || "").toLowerCase())
  && ["127.0.0.1", "localhost", "::1"].includes(baseUrl.hostname);
if (!localTest && !/(^|[.-])(stage|staging)([.-]|$)/i.test(baseUrl.hostname)) {
  console.error("STAGING_BASE_URL hostname must contain a 'stage' or 'staging' label (or explicitly allow localhost tests)");
  process.exit(2);
}

const basicAuth = process.env.STAGING_BASIC_AUTH;
const headers = basicAuth
  ? { Authorization: `Basic ${Buffer.from(basicAuth).toString("base64")}` }
  : {};
const failures = [];
let passed = 0;

async function check(name, path, expectedStatus = 200, extra = {}) {
  const url = new URL(path, baseUrl);
  try {
    const response = await fetch(url, { redirect: "manual", headers: { ...headers, ...(extra.headers || {}) }, method: extra.method || "GET", body: extra.body, signal: AbortSignal.timeout(8_000) });
    if (response.status !== expectedStatus) {
      failures.push(`${name}: expected HTTP ${expectedStatus}, got ${response.status}`);
      console.error(`FAIL ${name}: HTTP ${response.status}`);
      return null;
    }
    passed += 1;
    console.log(`PASS ${name}: HTTP ${response.status}`);
    return response;
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    console.error(`FAIL ${name}: network error`);
    return null;
  }
}

const home = await check("Главная", "/");
if (home) {
  const html = await home.text();
  const robotsMeta = /<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(html)
    || /<meta[^>]+content=["'][^"']*noindex[^"']*["'][^>]+name=["']robots["']/i.test(html);
  if (robotsMeta) { passed += 1; console.log("PASS Метатег noindex найден"); }
  else { failures.push("Staging homepage does not contain a noindex robots meta tag"); console.error("FAIL Метатег noindex не найден"); }

  const canonicalMatch = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)
    || html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i);
  if (canonicalMatch) {
    try {
      const canonicalUrl = new URL(canonicalMatch[1], baseUrl);
      if (canonicalUrl.origin === baseUrl.origin) { passed += 1; console.log("PASS canonical указывает на staging host"); }
      else { failures.push(`Canonical points outside the staging host: ${canonicalUrl.origin}`); console.error("FAIL canonical ведёт не на staging host"); }
    } catch { failures.push("Canonical URL is invalid"); console.error("FAIL некорректный canonical"); }
  } else {
    failures.push("Staging homepage does not contain a canonical link");
    console.error("FAIL canonical не найден");
  }
}

for (const [name, path] of [
  ["Каталог", "/catalog"],
  ["Новости", "/news"],
  ["Админка", "/admin"],
  ["robots.txt", "/robots.txt"],
  ["sitemap.xml", "/sitemap.xml"],
  ["API товаров", "/api/products"],
  ["API категорий", "/api/categories"],
]) {
  await check(name, path);
}

const sitemapResponse = await check("Проверка sitemap host", "/sitemap.xml");
if (sitemapResponse) {
  const sitemap = await sitemapResponse.text();
  const locations = [...sitemap.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)].map((match) => match[1]);
  const wrongHost = locations.find((location) => {
    try { return new URL(location).origin !== baseUrl.origin; } catch { return true; }
  });
  if (!wrongHost) { passed += 1; console.log(`PASS sitemap не содержит ссылок на другой host (${locations.length} URL)`); }
  else { failures.push(`Sitemap contains a non-staging URL: ${wrongHost}`); console.error("FAIL sitemap содержит ссылки не на staging host"); }
}

const robotsResponse = await check("Проверка staging robots", "/robots.txt");
if (robotsResponse) {
  const robots = await robotsResponse.text();
  if (/Disallow:\s*\//i.test(robots)) { passed += 1; console.log("PASS robots.txt запрещает обход staging"); }
  else { failures.push("Staging robots.txt must disallow all paths"); console.error("FAIL robots.txt должен запрещать обход staging"); }
}

const homeHeaders = await check("Проверка X-Robots-Tag", "/");
if (homeHeaders) {
  const tag = homeHeaders.headers.get("x-robots-tag") || "";
  if (/noindex/i.test(tag)) { passed += 1; console.log("PASS X-Robots-Tag noindex найден"); }
  else { failures.push("Missing X-Robots-Tag: noindex response header"); console.error("FAIL X-Robots-Tag noindex не найден"); }
}

for (const [name, path] of [
  ["Защита списка заявок", "/api/admin/leads"],
  ["Защита быстрых заказов", "/api/admin/quick-orders"],
  ["Защита обратных звонков", "/api/admin/callbacks"],
  ["Защита клиентских данных", "/api/admin/clients"],
]) {
  await check(name, path, 401);
}

await check("Защита outbox dispatcher без токена", "/api/internal/outbox/dispatch", 401, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: "{}",
});

for (const [key, name] of [["STAGING_PRODUCT_SLUG", "Карточка товара"], ["STAGING_CATEGORY_SLUG", "Страница категории"]]) {
  const slug = process.env[key];
  if (slug) {
    const prefix = key === "STAGING_PRODUCT_SLUG" ? "/product/" : "/catalog/";
    await check(name, `${prefix}${encodeURIComponent(slug)}`);
  }
}

console.log(`\nStaging smoke checks: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
