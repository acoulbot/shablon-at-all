/** Авторизация CRM: standalone режим и доверенный вход из единой админки CloudStuff. */
import crypto from "node:crypto";
import { config } from "../config.js";
import { db, nowIso, repo } from "../db.js";
import {
  audit, consumeCode, findUserByEmail, hashPassword, isVerified,
  issueCode, signToken, verifyPassword,
} from "../auth.js";
import { HttpError, clientIp, get, post, rateLimit } from "../http.js";
import { sendVerification } from "../notify.js";

const EMAIL_RE = /^[^@\s]+@[^@\s.]+\.[^@\s]+$/;
const publicUser = (u) => ({
  id: u.id, email: u.email, phone: u.phone, full_name: u.full_name, role: u.role,
  email_verified: Boolean(u.email_verified), phone_verified: Boolean(u.phone_verified),
});

const consumedCloudStuffNonces = new Map();
const denyStandaloneAuth = () => {
  if (config.embeddedMode) throw new HttpError(404, "Используйте вход через панель CloudStuff");
};

function verifyCloudStuffAssertion(assertion) {
  if (typeof assertion !== "string") return null;
  const [encoded, supplied, extra] = assertion.split(".");
  if (!encoded || !supplied || extra) return null;
  const secret = config.cloudstuff.integrationSecret;
  if (!secret || secret.length < 32) return null;
  const expected = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    const now = Date.now();
    if (payload.iss !== "cloudstuff" || payload.aud !== "cloudstuff-crm") return null;
    if (payload.role !== "admin" || !payload.sub || !payload.email || !payload.nonce) return null;
    if (!Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)) return null;
    if (payload.iat > now + 5000 || payload.exp < now || payload.exp - payload.iat > 60000) return null;
    return payload;
  } catch { return null; }
}

post("/api/auth/cloudstuff-sso", async ({ body, req }) => {
  if (!config.embeddedMode) throw new HttpError(404, "Единый вход не включён");
  rateLimit(`cloudstuff-sso:${clientIp(req)}`, 30, 60000);
  const assertion = verifyCloudStuffAssertion(body.assertion);
  if (!assertion) throw new HttpError(401, "Недействительное подтверждение CloudStuff");
  for (const [nonce, expires] of consumedCloudStuffNonces) {
    if (expires < Date.now()) consumedCloudStuffNonces.delete(nonce);
  }
  if (consumedCloudStuffNonces.has(assertion.nonce)) throw new HttpError(401, "Подтверждение уже использовано");
  consumedCloudStuffNonces.set(assertion.nonce, assertion.exp);
  const email = String(assertion.email).trim().toLowerCase();
  if (email !== config.admin.email) throw new HttpError(403, "Администратор не сопоставлен с RuCRM");
  const user = await findUserByEmail(email);
  if (!user || user.role !== "admin" || !user.is_active || !isVerified(user)) {
    throw new HttpError(403, "Учётная запись CRM администратора не готова");
  }
  await audit(user.id, "cloudstuff_sso", "user", user.id, { source: "cloudstuff_admin" }, clientIp(req));
  return { data: { access_token: signToken({ uid: user.id, role: user.role }), user: publicUser(user) } };
});

post("/api/auth/register", async ({ body, req }) => {
  denyStandaloneAuth();
  rateLimit(`register:${clientIp(req)}`, 10, 60_000);

  const email = String(body.email || "").trim().toLowerCase();
  const phone = String(body.phone || "").trim();
  const password = String(body.password || "");

  if (!EMAIL_RE.test(email)) throw new HttpError(400, "Некорректный e-mail");
  if (phone.replace(/\D/g, "").length < 10) throw new HttpError(400, "Некорректный номер телефона");
  if (password.length < 8) throw new HttpError(400, "Пароль должен быть не короче 8 символов");
  if (!body.pd_consent) throw new HttpError(400, "Без согласия на обработку персональных данных регистрация невозможна");
  if (await findUserByEmail(email)) throw new HttpError(409, "Пользователь с таким e-mail уже зарегистрирован");
  if (await db.get("SELECT id FROM users WHERE phone = ?", [phone])) throw new HttpError(409, "Пользователь с таким телефоном уже зарегистрирован");

  const user = await repo.insert("users", {
    email, phone,
    full_name: String(body.full_name || "").slice(0, 200),
    password_hash: hashPassword(password),
    role: "agent",
    email_verified: config.requireEmailVerification ? 0 : 1,
    phone_verified: config.requirePhoneVerification ? 0 : 1,
    pd_consent_at: nowIso(),
  });

  if (config.requireEmailVerification) await sendVerification("email", email, await issueCode(user.id, "email"));
  if (config.requirePhoneVerification) await sendVerification("phone", phone, await issueCode(user.id, "phone"));

  await audit(user.id, "register", "user", user.id, null, clientIp(req));
  return {
    status: 201,
    data: {
      detail: "Коды подтверждения отправлены",
      email_required: config.requireEmailVerification,
      phone_required: config.requirePhoneVerification,
    },
  };
});

post("/api/auth/verify", async ({ body, req }) => {
  denyStandaloneAuth();
  rateLimit(`verify:${clientIp(req)}`, 30, 60_000);
  const user = await findUserByEmail(body.email);
  if (!user) throw new HttpError(404, "Пользователь не найден");
  const channel = body.channel === "phone" ? "phone" : "email";

  const result = await consumeCode(user.id, channel, String(body.code || ""));
  if (!result.ok) throw new HttpError(400, result.error);

  await repo.update("users", user.id, channel === "email" ? { email_verified: 1 } : { phone_verified: 1 });
  const fresh = await repo.byId("users", user.id);
  return {
    data: {
      email_verified: Boolean(fresh.email_verified),
      phone_verified: Boolean(fresh.phone_verified),
      completed: isVerified(fresh),
    },
  };
});

post("/api/auth/resend", async ({ body, req }) => {
  denyStandaloneAuth();
  rateLimit(`resend:${clientIp(req)}`, 5, 60_000);
  const user = await findUserByEmail(body.email);
  if (!user) throw new HttpError(404, "Пользователь не найден");
  const channel = body.channel === "phone" ? "phone" : "email";
  const code = await issueCode(user.id, channel);
  await sendVerification(channel, channel === "email" ? user.email : user.phone, code);
  return { data: { detail: "Код отправлен повторно" } };
});

post("/api/auth/login", async ({ body, req }) => {
  denyStandaloneAuth();
  rateLimit(`login:${clientIp(req)}`, 10, 60_000);
  const user = await findUserByEmail(body.email);
  if (!user || !verifyPassword(String(body.password || ""), user.password_hash)) {
    throw new HttpError(401, "Неверный e-mail или пароль");
  }
  if (!user.is_active) throw new HttpError(403, "Учётная запись заблокирована");
  if (!isVerified(user)) {
    throw new HttpError(403, "Подтвердите e-mail и телефон, чтобы войти");
  }
  await audit(user.id, "login", "user", user.id, null, clientIp(req));
  return { data: { access_token: signToken({ uid: user.id, role: user.role }), user: publicUser(user) } };
});

get("/api/auth/me", async ({ user }) => ({ data: publicUser(user) }), { auth: true });
