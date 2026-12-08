/** Регистрация с подтверждением e-mail и телефона, вход, профиль. */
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

post("/api/auth/register", async ({ body, req }) => {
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
  rateLimit(`resend:${clientIp(req)}`, 5, 60_000);
  const user = await findUserByEmail(body.email);
  if (!user) throw new HttpError(404, "Пользователь не найден");
  const channel = body.channel === "phone" ? "phone" : "email";
  const code = await issueCode(user.id, channel);
  await sendVerification(channel, channel === "email" ? user.email : user.phone, code);
  return { data: { detail: "Код отправлен повторно" } };
});

post("/api/auth/login", async ({ body, req }) => {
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
