import type { MetadataRoute } from "next";

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || "https://cloudstuff.ru";

export default function robots(): MetadataRoute.Robots {
  const staging = ["1", "true"].includes((process.env.STAGING_MODE || "").toLowerCase());
  if (staging) {
    return { rules: [{ userAgent: "*", disallow: "/" }] };
  }

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/api/", "/checkout", "/account", "/cart", "/compare", "/wishlist", "/wholesale?*"],
      },
      {
        userAgent: "Yandex",
        allow: "/",
        disallow: ["/admin", "/api/", "/checkout", "/account", "/cart", "/compare", "/wishlist", "/wholesale?*"],
      },
    ],
    sitemap: `${BASE_URL}/sitemap.xml`,
  };
}
