import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import test, { after } from "node:test";

const dataDir = "./data-test-cloudstuff-sso";
const sharedSecret = "cloudstuff-sso-test-secret-with-adequate-length";
const adminEmail = "cloudstuff-admin@example.test";

process.env.DATA_DIR = dataDir;
process.env.SECRET_KEY = "rucrm-test-secret-for-cloudstuff-sso";
process.env.CLOUDSTUFF_INTEGRATION_SECRET = sharedSecret;
process.env.CLOUDSTUFF_EMBEDDED = "1";
process.env.ADMIN_EMAIL = adminEmail;
process.env.ADMIN_PASSWORD = "CloudStuff-Test-Admin-Password-2026";
process.env.NODE_ENV = "test";
// Этот тест использует собственный локальный SMTP mock.
process.env.CRM_TEST_ALLOW_MAIL_MOCK = "1";

const receivedMail = [];
const mailServer = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  receivedMail.push({
    method: req.method,
    url: req.url,
    authorization: req.headers.authorization,
    body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
  });
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
});
await new Promise((resolve) => mailServer.listen(0, "127.0.0.1", resolve));
process.env.SMTP_URL = `http://127.0.0.1:${mailServer.address().port}`;
process.env.SMTP_API_KEY = "cloudstuff-mail-test-key";
process.env.MAIL_FROM = "CloudStuff Test <noreply@example.test>";
fs.rmSync(dataDir, { recursive: true, force: true });

const { createServer, shutdown } = await import("../server/index.js");
const { sendEmail } = await import("../server/notify.js");
const server = await createServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

after(async () => {
  await shutdown(server, "test");
  await new Promise((resolve) => mailServer.close(resolve));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function createAssertion(nonce = crypto.randomUUID()) {
  const now = Date.now();
  const payload = {
    iss: "cloudstuff",
    aud: "cloudstuff-crm",
    sub: "cloudstuff-admin-id",
    username: "admin",
    email: adminEmail,
    role: "admin",
    iat: now,
    exp: now + 30_000,
    nonce,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", sharedSecret).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

async function call(path, body) {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

test("CloudStuff SSO accepts a signed one-time assertion", async () => {
  const assertion = createAssertion();
  const first = await call("/api/auth/cloudstuff-sso", { assertion });
  assert.equal(first.status, 200);
  assert.ok(first.data.access_token);
  assert.equal(first.data.user.email, adminEmail);

  const replay = await call("/api/auth/cloudstuff-sso", { assertion });
  assert.equal(replay.status, 401);
});

test("embedded CRM rejects standalone login and registration", async () => {
  const login = await call("/api/auth/login", { email: adminEmail, password: process.env.ADMIN_PASSWORD });
  assert.equal(login.status, 404);

  const register = await call("/api/auth/register", {
    email: "other@example.test",
    phone: "+79990000001",
    password: "Test-Password-2026",
    pd_consent: true,
  });
  assert.equal(register.status, 404);
});

test("CloudStuff SSO rejects a tampered assertion", async () => {
  const assertion = `${createAssertion()}x`;
  const response = await call("/api/auth/cloudstuff-sso", { assertion });
  assert.equal(response.status, 401);
});

test("CRM email uses the same authenticated CloudStuff mail API", async () => {
  await sendEmail("manager@example.test", "CRM reminder", `Перезвонить клиенту\nСрок сегодня`);
  assert.equal(receivedMail.length, 1);
  assert.equal(receivedMail[0].method, "POST");
  assert.equal(receivedMail[0].url, "/api/emails");
  assert.equal(receivedMail[0].authorization, "Bearer cloudstuff-mail-test-key");
  assert.equal(receivedMail[0].body.from_email, "CloudStuff Test <noreply@example.test>");
  assert.equal(receivedMail[0].body.to, "manager@example.test");
  assert.match(receivedMail[0].body.html, /Перезвонить клиенту/);
});
