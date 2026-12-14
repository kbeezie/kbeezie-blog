import type { MetadataRoute } from "next";
import { SITE } from "@/lib/config";

export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  const isBench = SITE.url.includes("bench");
  return {
    rules: {
      userAgent: "*",
      ...(isBench ? { disallow: "/" } : { allow: "/" }),
    },
    sitemap: `${SITE.url.replace(/\/$/, "")}/sitemap.xml`,
  };
}
