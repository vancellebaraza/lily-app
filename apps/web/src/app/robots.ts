import type { MetadataRoute } from "next";
import { isStaging } from "@/lib/siteEnv";

// Staging is a demo site: ask search engines to stay away. Production sends the normal, open file.
export default function robots(): MetadataRoute.Robots {
  if (isStaging) return { rules: { userAgent: "*", disallow: "/" } };
  return { rules: { userAgent: "*", allow: "/" } };
}
