import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma";

async function main() {
  const staging = ["1", "true"].includes((process.env.STAGING_MODE || "").toLowerCase());
  const databaseUrl = process.env.DATABASE_URL || "";
  if (!staging) throw new Error("Refusing to create a staging admin unless STAGING_MODE=1");
  if (!databaseUrl.startsWith("file:") || !/stage/i.test(databaseUrl)) {
    throw new Error("DATABASE_URL must point to a dedicated staging SQLite file whose path contains 'stage'");
  }

  const username = process.env.STAGING_ADMIN_USERNAME?.trim();
  const password = process.env.STAGING_ADMIN_PASSWORD || "";
  if (!username || username.length < 4) throw new Error("Set STAGING_ADMIN_USERNAME (at least 4 characters)");
  if (password.length < 16) throw new Error("Set STAGING_ADMIN_PASSWORD (at least 16 characters)");
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error("Staging admin password must contain uppercase, lowercase letters and digits");
  }

  const existing = await prisma.admin.findUnique({ where: { username } });
  if (existing) throw new Error("This staging admin username already exists; refusing to change it");

  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.admin.create({ data: { username, password: passwordHash } });
  console.log(`Created staging-only administrator: ${username}`);
  console.log("Unset STAGING_ADMIN_PASSWORD after this command. Do not reuse production credentials.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Unable to create staging admin");
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
