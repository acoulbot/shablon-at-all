import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
];

const IS_STAGING = ["1", "true"].includes((process.env.STAGING_MODE || "").toLowerCase());

if (IS_STAGING) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "";
  const databaseUrl = process.env.DATABASE_URL || "";
  let stagingHostname = "";
  try { stagingHostname = new URL(baseUrl).hostname; } catch { /* rejected below */ }
  if (!/(^|[.-])(stage|staging)([.-]|$)/i.test(stagingHostname)) {
    throw new Error("STAGING_MODE=1 requires NEXT_PUBLIC_BASE_URL on a dedicated staging hostname");
  }
  if (!databaseUrl.startsWith("file:") || !/stage/i.test(databaseUrl)) {
    throw new Error("STAGING_MODE=1 requires DATABASE_URL to point to a dedicated staging SQLite file");
  }
}

const nextConfig: NextConfig = {
  compress: true,
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/admin/workspace", destination: "http://127.0.0.1:3101/" },
        { source: "/admin/workspace/:path*", destination: "http://127.0.0.1:3101/:path*" },
      ],
    };
  },
  headers: async () => [
    {
      source: "/(.*)",
      headers: [
        ...securityHeaders,
        ...(IS_STAGING ? [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet" },
          { key: "Cache-Control", value: "no-store" },
        ] : []),
      ],
    },
    {
      source: "/api/uploads/:path*",
      headers: [
        { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
      ],
    },
    {
      source: "/:path*.png",
      headers: [
        { key: "Cache-Control", value: "public, max-age=2592000" },
      ],
    },
    {
      source: "/:path*.jpg",
      headers: [
        { key: "Cache-Control", value: "public, max-age=2592000" },
      ],
    },
    {
      source: "/:path*.webp",
      headers: [
        { key: "Cache-Control", value: "public, max-age=2592000" },
      ],
    },
    {
      source: "/:path*.svg",
      headers: [
        { key: "Cache-Control", value: "public, max-age=2592000" },
      ],
    },
  ],
};

export default nextConfig;
