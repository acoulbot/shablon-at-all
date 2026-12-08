/** Пароли (scrypt), сессионные токены (HMAC), коды подтверждения. */
import crypto from "node:crypto";
import { config } from "./config.js";
import { db, nowIso, repo } from "./db.js";
import { log } from "./logger.js";

/* ---------- Пароли ---------- */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  try {
    const [, salt, hash] = String(stored).split("$");
    const candidate = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, "hex");
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

/* ---------- Токены сессии (compact JWS, HS256) ---------- */
const b64 = (buf) => Buffer.from(buf).toString("base64url");

export function signToken(payload, ttlHours = config.sessionTtlHours) {
  const body = { ...payload, exp: Date.now() + ttlHours * 3600_000 };
  const data = b64(JSON.stringify(body));
  const sig = crypto.createHmac("sha256", config.secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export function verifyToken(token) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const [data, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", config.secret).update(data).digest("base64url");
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    return payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

/* ---------- Коды подтверждения ---------- */
export const generateCode = () => String(crypto.randomInt(100000, 999999));

export const hashCode = (code) =>
  crypto.createHmac("sha256", config.secret).update(String(code)).digest("hex");

export async function issueCode(userId, channel) {
  const code = generateCode();
  await repo.insert("verification_codes", {
    user_id: userId,
    channel,
    code_hash: hashCode(code),
    expires_at: new Date(Date.now() + config.codeTtlMinutes * 60_000).toISOString(),
  });
  return code;
}

export const MAX_CODE_ATTEMPTS = 5;

export async function consumeCode(userId, channel, code) {
  const row = await db.get(
    `SELECT * FROM verification_codes
     WHERE user_id = ? AND channel = ? AND used = 0
     ORDER BY id DESC LIMIT 1`,
    [userId, channel]
  );
  if (!row) return { ok: false, error: "Код не запрашивался" };
  if (row.attempts >= MAX_CODE_ATTEMPTS) return { ok: false, error: "Превышено число попыток, запросите новый код" };
  if (new Date(row.expires_at).getTime() < Date.now()) return { ok: false, error: "Срок действия кода истёк" };

  await repo.update("verification_codes", row.id, { attempts: row.attempts + 1 });
  if (row.code_hash !== hashCode(code)) return { ok: false, error: "Неверный код" };

  await repo.update("verification_codes", row.id, { used: 1 });
  return { ok: true };
}

/* ---------- Пользователи ---------- */
export const findUserByEmail = (email) =>
  db.get("SELECT * FROM users WHERE email = ?", [String(email).toLowerCase()]);


export const isVerified = (user) => Boolean(user.email_verified && user.phone_verified);

export async function ensureAdmin() {
  if (await findUserByEmail(config.admin.email)) return;
  await repo.insert("users", {
    email: config.admin.email,
    phone: "+70000000000",
    full_name: "Администратор",
    password_hash: hashPassword(config.admin.password),
    role: "admin",
    email_verified: 1,
    phone_verified: 1,
    pd_consent_at: nowIso(),
  });
  log.info("auth.admin-created", { email: config.admin.email });
}

export async function audit(userId, action, entity, entityId = "", payload = null, ip = "") {
  await repo.insert("audit_log", {
    user_id: userId ?? null,
    action,
    entity,
    entity_id: String(entityId),
    payload: payload ? JSON.stringify(payload).slice(0, 4000) : "",
    ip,
  });
}
