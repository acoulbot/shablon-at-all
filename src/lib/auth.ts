import jwt from "jsonwebtoken";
import crypto from "crypto";

const configuredSecret = process.env.JWT_SECRET?.trim();
if (process.env.NODE_ENV === "production" && (!configuredSecret || configuredSecret.length < 32 || /replace|change-me|your-secret/i.test(configuredSecret))) {
  throw new Error("В production необходимо задать JWT_SECRET длиной не менее 32 символов в корневом .env");
}
const JWT_SECRET = configuredSecret || crypto.randomBytes(32).toString("hex");

export function signToken(payload: { id: string; username?: string; email?: string; role: "admin" | "user" }): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "30d" });
}

export function verifyToken(token: string): { id: string; username?: string; email?: string; role: "admin" | "user" } | null {
  try {
    return jwt.verify(token, JWT_SECRET) as { id: string; username?: string; email?: string; role: "admin" | "user" };
  } catch {
    return null;
  }
}

export function getTokenFromRequest(request: Request): string | null {
  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }
  return null;
}
