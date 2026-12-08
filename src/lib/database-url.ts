import path from "node:path";

/**
 * Resolve the SQLite URL consistently for the Next.js runtime and Prisma CLI.
 * Relative file URLs are resolved from the store project working directory.
 * The current production default remains <cwd>/dev.db when DATABASE_URL is absent.
 */
export function resolveSqliteDatabaseUrl(
  configuredUrl: string | undefined = process.env.DATABASE_URL,
): string {
  const value = configuredUrl?.trim() || `file:${path.join(process.cwd(), "dev.db")}`;
  if (!value.startsWith("file:")) {
    throw new Error("CloudStuff currently uses SQLite; DATABASE_URL must start with file:");
  }

  const fileAndQuery = value.slice("file:".length);
  const queryIndex = fileAndQuery.indexOf("?");
  const configuredPath = queryIndex >= 0 ? fileAndQuery.slice(0, queryIndex) : fileAndQuery;
  const query = queryIndex >= 0 ? fileAndQuery.slice(queryIndex) : "";
  if (!configuredPath) throw new Error("DATABASE_URL does not contain a SQLite file path");

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(configuredPath);
  } catch {
    throw new Error("DATABASE_URL contains an invalid URL-encoded file path");
  }

  const absolutePath = path.isAbsolute(decodedPath)
    ? path.normalize(decodedPath)
    : path.resolve(process.cwd(), decodedPath);

  return `file:${absolutePath}${query}`;
}
